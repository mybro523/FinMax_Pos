import { Injectable } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { REF_MODEL, Zapis } from './describe'

// ── История активности (1.8.26) ──
//
// Журнал всего, что делали в магазине. Пишется сам, из перехватчика: обычные разделы о
// нём ничего не знают. Два правила, на которых всё держится:
//   • удачная запись (POST/PATCH) — строка в журнал;
//   • удачное удаление документа — не новая строка, а СНЯТИЕ всех строк про этот документ.
// Поэтому в журнале только то, что сейчас есть на самом деле: удалили ошибочный расход —
// он исчез и из денег, и отсюда, следов не осталось (так просил владелец).
//
// Журнал — вспомогательный: его сбой не должен ронять саму продажу или приход. Поэтому
// запись идёт в стороне и свои ошибки проглатывает.

// Сколько строк отдаём за раз: журнал листают, а не грузят целиком
export const STRANICA = 100
export const MAX_STRANICA = 500

export type Otbor = {
  from?: string
  to?: string
  section?: string
  userId?: string
  q?: string
  before?: string
  limit?: number
}

@Injectable()
export class ActivityService {
  constructor(private prisma: PrismaService) {}

  // Записать действие. Ошибку журнала глотаем: из-за неё запрос падать не должен
  //
  // before (1.8.34) — как запись выглядела ДО действия. По ней владелец отменяет правку
  // справочника: возвращает прежние значения или саму удалённую запись. У документов его
  // нет: их удаляют через свой раздел, целиком, с пересчётом.
  // device (1.8.34) — касса, с которой пришла операция; пусто — сделано на сайте
  async log(z: Zapis, user: { id?: string | null; name?: string }, extra: { before?: unknown; device?: string | null; at?: Date } = {}) {
    try {
      await this.prisma.activityLog.create({
        data: {
          ...(extra.at ? { at: extra.at } : {}),
          userId: user?.id || null,
          userName: user?.name || '',
          kind: z.kind,
          section: z.section,
          docId: z.docId,
          title: z.title,
          amount: z.amount === null ? null : new Prisma.Decimal(z.amount),
          before: extra.before === undefined || extra.before === null ? Prisma.DbNull : (extra.before as Prisma.InputJsonValue),
          device: extra.device || null,
        },
      })
    } catch {
      /* журнал не важнее продажи */
    }
  }

  // ── Снимок «как было» (1.8.34) ──
  // Делается ДО правки справочника: иначе прежние значения уже потеряны и отменить
  // ошибочную правку будет нечем. У товара вместе с полями снимается и техкарта —
  // она лежит отдельными строками, а меняют её тем же окном, что и остальное.
  async snapshot(section: string, id: string | null): Promise<unknown> {
    const name = REF_MODEL[section]
    if (!name || !id) return null
    try {
      const model = (this.prisma as any)[name]
      if (!model?.findUnique) return null
      return await model.findUnique({ where: { id }, ...(section === 'product' ? { include: { recipe: true } } : {}) })
    } catch {
      return null
    }
  }

  // Строка журнала по номеру — для отмены действия (1.8.34)
  byId(id: string) {
    return this.prisma.activityLog.findUnique({ where: { id } })
  }

  // Убрать одну строку из журнала, не трогая данные. Нужна, когда отменить действие
  // нечем (запись сделана до 1.8.34) — владелец всё равно должен уметь убрать её
  async drop(id: string) {
    await this.prisma.activityLog.delete({ where: { id } })
    return { ok: true as const, id }
  }

  // Документ удалили — его следов в журнале быть не должно
  async dropDoc(docId: string) {
    try {
      await this.prisma.activityLog.deleteMany({ where: { docId } })
    } catch {
      /* см. log */
    }
  }

  // Страница журнала, свежие первыми. before — «отдать то, что старее этой строки»
  async list(o: Otbor) {
    const limit = Math.min(Math.max(Number(o.limit) || STRANICA, 1), MAX_STRANICA)
    const where: Prisma.ActivityLogWhereInput = {}
    const at: Prisma.DateTimeFilter = {}
    if (o.from) at.gte = new Date(o.from)
    if (o.to) at.lte = new Date(o.to)
    if (at.gte || at.lte) where.at = at
    if (o.section) where.section = o.section
    if (o.userId) where.userId = o.userId
    if (o.q) where.title = { contains: String(o.q).trim(), mode: 'insensitive' }
    // Листаем по времени и номеру: у записей одной миллисекунды порядок всё равно един
    if (o.before) {
      const edge = await this.prisma.activityLog.findUnique({ where: { id: o.before } })
      if (edge) where.OR = [{ at: { lt: edge.at } }, { at: edge.at, id: { lt: edge.id } }]
    }
    const rows = await this.prisma.activityLog.findMany({
      where,
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    })
    const more = rows.length > limit
    return { rows: rows.slice(0, limit), more }
  }
}
