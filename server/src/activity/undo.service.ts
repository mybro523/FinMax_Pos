import { BadRequestException, Injectable, NotFoundException, Type } from '@nestjs/common'
import { ModuleRef } from '@nestjs/core'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { TX } from '../common/tx'
import { ActivityService } from './activity.service'
import { DocsService } from './docs.service'
import { DOC_SECTIONS, REF_MODEL, SECTION_LABEL } from './describe'
import { ProductsService } from '../products/products.service'
import { CategoriesService } from '../categories/categories.service'
import { ProductTypesService } from '../producttypes/product-types.service'
import { PayServicesService } from '../payservices/pay-services.module'
import { ExpensesService } from '../expenses/expenses.service'
import { IncomesService } from '../incomes/incomes.service'
import { SuppliersService } from '../suppliers/suppliers.service'
import { CustomersService } from '../customers/customers.service'
import { DeferredService } from '../deferred/deferred.service'
import { UsersService } from '../users/users.service'
import { RolesService } from '../roles/roles.service'

// ── Отмена действия из истории активности (1.8.34) ──
//
// Владелец нашёл в журнале ошибку и нажал «Удалить». Что это значит, зависит от записи:
//
//   • документ (чек, приход, расход, смена) — удаляется своим разделом, с пересчётом
//     остатков, кассы и долгов (docs.service.ts);
//   • справочник заведён («Товар «X» — заведено») — заведённое удаляется;
//   • справочник изменён («Товар «X» — изменено») — возвращаются прежние значения;
//   • справочник удалён («Товар «X» — удалено») — запись восстанавливается.
//
// Прежние значения берутся из снимка «как было», который журнал делает в момент правки
// (ActivityLog.before, перехватчик). У записей старше 1.8.34 снимка нет — отменять нечем,
// и такую строку владелец может только убрать из журнала (отдельная кнопка).

// Связи, а не собственные поля записи: они не восстанавливаются простым присваиванием
const SVYAZI = new Set(['recipe', 'items', 'batches', 'user', 'customer', 'supplier', 'product', '_count'])

// Снимок «как было» → поля, которые можно записать обратно. Списки и вложенные записи
// пропускаем: это связи (позиции, состав), а не значения самой записи
function polya(before: any): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (!before || typeof before !== 'object') return out
  for (const [k, v] of Object.entries(before)) {
    if (k === 'id' || SVYAZI.has(k)) continue
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) continue
    if (Array.isArray(v) && v.some((x) => x && typeof x === 'object')) continue
    out[k] = v
  }
  return out
}

@Injectable()
export class UndoService {
  constructor(
    private prisma: PrismaService,
    private activity: ActivityService,
    private docs: DocsService,
    private moduleRef: ModuleRef,
  ) {}

  private svc<T>(type: Type<T>): T {
    return this.moduleRef.get(type, { strict: false })
  }

  private model(section: string): any {
    const name = REF_MODEL[section]
    return name ? (this.prisma as any)[name] : null
  }

  // ── Отменить то, что записано строкой журнала ──
  async undo(logId: string, actor: { accountId?: string; pharmacyId?: string }) {
    const row = await this.activity.byId(logId)
    if (!row) throw new NotFoundException('Запись не найдена')

    if (DOC_SECTIONS.has(row.section)) {
      if (!row.docId) throw new BadRequestException('У этой записи нет документа — отменять нечего. Строку можно убрать из журнала.')
      await this.docs.deleteDoc(row.section, row.docId)
      return { ok: true as const, id: logId, what: 'doc' as const }
    }

    await this.undoRef(row, actor)
    // Отменили правку — строка о ней в журнале больше не нужна: следов не остаётся
    await this.prisma.activityLog.deleteMany({ where: { id: logId } })
    return { ok: true as const, id: logId, what: 'ref' as const }
  }

  // Убрать строку, ничего не меняя в данных. Для записей, которые отменить нечем
  async dropRow(logId: string) {
    const row = await this.activity.byId(logId)
    if (!row) throw new NotFoundException('Запись не найдена')
    return this.activity.drop(logId)
  }

  // ── Правка справочника ──
  private async undoRef(row: { section: string; kind: string; docId: string | null; before: Prisma.JsonValue | null; title: string }, actor: { accountId?: string; pharmacyId?: string }) {
    const label = SECTION_LABEL[row.section] || 'Запись'
    const glagol = String(row.kind).split('.').pop()
    const id = row.docId
    if (!id) throw new BadRequestException(`${label}: в записи не сохранён номер — отменить нечем. Строку можно убрать из журнала.`)

    if (glagol === 'create') return this.udalitZavedennoe(row.section, id, actor)
    if (!row.before) {
      throw new BadRequestException(
        `${label}: прежние значения этой записи не сохранены — вернуть их нечем. Строку можно убрать из журнала.`,
      )
    }
    const model = this.model(row.section)
    if (!model) throw new BadRequestException(`${label}: такие записи возвращать пока нельзя. Строку можно убрать из журнала.`)
    const data = polya(row.before)

    if (glagol === 'delete') {
      // Запись удаляли — восстанавливаем её вместе с номером: на него ссылаются документы
      const est = await model.findUnique({ where: { id } })
      if (est) throw new BadRequestException(`${label}: запись уже на месте — отменять нечего`)
      await model.create({ data: { ...data, id } })
      await this.vernutSostav(row.section, id, row.before)
      return
    }

    // Правка: возвращаем значения, какими они были до неё
    const est = await model.findUnique({ where: { id } })
    if (!est) throw new BadRequestException(`${label}: записи больше нет — возвращать нечего`)
    await model.update({ where: { id }, data })
    await this.vernutSostav(row.section, id, row.before)
  }

  // Техкарта товара (1.8.5) — не поле, а отдельные строки: возвращаем их тем же списком
  private async vernutSostav(section: string, id: string, before: any) {
    if (section !== 'product' || !before || !Array.isArray(before.recipe)) return
    const rows = (before.recipe as any[])
      .map((r) => ({ ingredientId: String(r?.ingredientId || ''), units: Number(r?.units) || 0 }))
      .filter((r) => r.ingredientId && r.units > 0)
    await this.prisma.$transaction(async (tx) => {
      await tx.recipeItem.deleteMany({ where: { productId: id } })
      if (rows.length) await tx.recipeItem.createMany({ data: rows.map((r) => ({ productId: id, ...r })) })
    }, TX)
  }

  // Заведение отменяют удалением заведённого — через тот же раздел, что и обычно:
  // там написаны все проверки (у поставщика нет долга, товар нигде не участвует)
  private async udalitZavedennoe(section: string, id: string, actor: { accountId?: string; pharmacyId?: string }) {
    try {
      switch (section) {
        case 'product':
          return await this.svc(ProductsService).remove(id)
        case 'category':
          return await this.svc(CategoriesService).remove(id)
        case 'producttype':
          return await this.svc(ProductTypesService).remove(id)
        case 'payservice':
          return await this.svc(PayServicesService).remove(id)
        case 'expensecategory':
          return await this.svc(ExpensesService).removeCategory(id)
        case 'incomecategory':
          return await this.svc(IncomesService).removeCategory(id)
        case 'supplier':
          return await this.svc(SuppliersService).remove(id)
        case 'customer':
          return await this.svc(CustomersService).remove(id)
        case 'deferred':
          return await this.svc(DeferredService).remove(id)
        case 'user':
          if (!actor.accountId || !actor.pharmacyId) throw new BadRequestException('Сотрудника можно убрать только из своего магазина')
          return await this.svc(UsersService).remove(id, actor.accountId, actor.pharmacyId)
        case 'role':
          if (!actor.pharmacyId) throw new BadRequestException('Роль можно убрать только в своём магазине')
          return await this.svc(RolesService).remove(actor.pharmacyId, id)
        default:
          throw new BadRequestException('Такое заведение отменять пока нельзя. Строку можно убрать из журнала.')
      }
    } catch (e: any) {
      // Запись уже участвует в документах — удалить её значит порвать историю
      if (e instanceof Prisma.PrismaClientKnownRequestError && (e.code === 'P2003' || e.code === 'P2014')) {
        throw new BadRequestException(
          `${SECTION_LABEL[section] || 'Запись'}: на неё уже ссылаются документы — отменить заведение нельзя. Строку можно убрать из журнала.`,
        )
      }
      throw e
    }
  }
}
