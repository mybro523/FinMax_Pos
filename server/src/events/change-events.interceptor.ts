import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common'
import { from, Observable } from 'rxjs'
import { switchMap, tap } from 'rxjs/operators'
import { EventsGateway } from './events.gateway'
import { ActivityService } from '../activity/activity.service'
import { describe, idIzPuti, pathOf, razdelOf } from '../activity/describe'

// ── Кто кого задевает ──
// Одна операция меняет сразу несколько разделов: продажа — это и чек, и остаток
// на складе, и долг клиента. Поэтому здесь описано, какие списки устарели после
// какого запроса. Перехватчик один на всё приложение: добавится новый раздел —
// достаточно дописать строку сюда, а не искать все места записи.
const RULES: { test: RegExp; keys: string[] }[] = [
  { test: /^\/products/, keys: ['products'] },
  { test: /^\/sales/, keys: ['sales', 'products', 'customers'] },
  // Приход в долг меняет и долг поставщика
  // Приход на склад (1.8.0) меняет и склад
  { test: /^\/arrivals/, keys: ['arrivals', 'products', 'suppliers', 'skladBatches'] },
  // Склад (1.8.0): перенос кладёт товар в магазин, правка меняет склад
  { test: /^\/sklad/, keys: ['skladBatches', 'skladMoves', 'products'] },
  // Оплата поставщику из кассы меняет и ожидаемые наличные в смене
  { test: /^\/suppliers/, keys: ['suppliers', 'supplierPayments', 'shifts'] },
  { test: /^\/supplier-payments/, keys: ['supplierPayments', 'suppliers', 'shifts'] },
  // Возврат поставщику: склад, долг поставщика, деньги «в кассу» — в смене
  { test: /^\/supplier-returns/, keys: ['supplierReturns', 'products', 'suppliers', 'shifts'] },
  { test: /^\/shifts\/cash/, keys: ['cashMoves', 'shifts'] },
  { test: /^\/cash-moves/, keys: ['cashMoves', 'shifts'] },
  { test: /^\/pay-services/, keys: ['payServices'] },
  { test: /^\/returns/, keys: ['returns', 'products', 'sales', 'customers'] },
  { test: /^\/writeoffs/, keys: ['writeoffs', 'products'] },
  // Пересчёт остатков применяется целиком: меняются и остатки, и недостача
  { test: /^\/inventory/, keys: ['products', 'writeoffs'] },
  { test: /^\/customers/, keys: ['customers', 'payments'] },
  { test: /^\/deferred/, keys: ['deferred'] },
  // Переименование категории переносит товары, поэтому обновляем и их
  { test: /^\/categories/, keys: ['categories', 'products'] },
  // Тип товара тоже переносит товары при переименовании
  { test: /^\/product-types/, keys: ['productTypes', 'products'] },
  { test: /^\/shifts/, keys: ['shifts', 'sales'] },
  // Расход из кассы меняет и ожидаемые наличные в смене
  { test: /^\/expenses/, keys: ['expenses', 'shifts'] },
  { test: /^\/expense-categories/, keys: ['expenseCategories'] },
  // Доходы вне продаж: смену не трогают, меняется только их журнал
  { test: /^\/incomes/, keys: ['incomes'] },
  { test: /^\/income-categories/, keys: ['incomeCategories'] },
  // Сотрудники: завели кассира, сбросили пароль, заблокировали. Раньше второе
  // устройство узнавало об этом только после перезагрузки страницы.
  { test: /^\/users/, keys: ['users'] },
  // Владелец разобрал расхождение — список у него на других устройствах устарел
  { test: /^\/discrepancies/, keys: ['discrepancies'] },
  // Восстановление из копии переписывает всё
  {
    test: /^\/backup/,
    keys: [
      'products', 'sales', 'arrivals', 'customers', 'deferred', 'shifts', 'payments', 'returns', 'writeoffs', 'expenses', 'expenseCategories',
      'suppliers', 'supplierPayments', 'cashMoves', 'payServices', 'productTypes', 'incomes', 'incomeCategories', 'supplierReturns',
      'skladBatches', 'skladMoves',
    ],
  },
]

// Какие списки устарели после запроса. Чтение ничего не меняет — для него пусто.
export function collectionsFor(method: string, url: string): string[] {
  if (!method || method.toUpperCase() === 'GET') return []
  const path = String(url || '').split('?')[0].replace(/^\/api/, '')
  const rule = RULES.find((r) => r.test.test(path))
  return rule ? rule.keys : []
}

@Injectable()
export class ChangeEventsInterceptor implements NestInterceptor {
  constructor(private events: EventsGateway, private activity: ActivityService) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<any> {
    const req = ctx.switchToHttp().getRequest()
    const url = req?.originalUrl || req?.url
    const method = String(req?.method || '').toUpperCase()
    const keys = collectionsFor(method, url)
    // Записывает ли запрос хоть что-то: чтение ни разделы не устаревает, ни в журнал не идёт
    const pishet = method !== 'GET'
    if (!keys.length && !pishet) return next.handle()
    // Оповещаем и записываем только после успешной записи: если операция упала,
    // на других устройствах ничего не изменилось и в журнале ей не место
    //
    // ── Снимок «как было» (1.8.34) ──
    // Правка справочника (цена товара, имя поставщика) и его удаление — единственное, что
    // нельзя восстановить по самому запросу: прежние значения пропадут вместе с ответом.
    // Поэтому снимаем их ДО обработчика — по ним владелец потом отменит ошибочную правку.
    // Документы так не снимаем: их удаляют целиком, своим разделом, с пересчётом
    const snimok = this.nuzhenSnimok(method, url) ? from(this.snimok(url)) : null
    return snimok
      ? snimok.pipe(switchMap((before) => this.posle(next, req, method, url, keys, before)))
      : this.posle(next, req, method, url, keys, null)
  }

  // Нужен ли снимок: правка или удаление записи справочника
  private nuzhenSnimok(method: string, url: string): boolean {
    if (method !== 'PUT' && method !== 'PATCH' && method !== 'DELETE') return false
    const razdel = razdelOf(pathOf(url))
    return !!razdel && !razdel.doc
  }

  private async snimok(url: string): Promise<unknown> {
    const path = pathOf(url)
    const razdel = razdelOf(path)
    if (!razdel) return null
    return this.activity.snapshot(razdel.section, idIzPuti(path))
  }

  private posle(next: CallHandler, req: any, method: string, url: string, keys: string[], before: unknown): Observable<any> {
    // Записывает ли запрос хоть что-то: чтение ни разделы не устаревает, ни в журнал не идёт
    const pishet = method !== 'GET'
    return next.handle().pipe(
      tap((result) => {
        if (keys.length) {
          this.events.changed(...keys)
          // Владельцу сервиса — что в этом магазине шла работа. Если у него открыта
          // её карточка, счётчики обновятся сами; в списке видно, что клиент живой.
          const code = req?.user?.code
          if (code) this.events.toService('activity', { code })
        }
        if (!pishet) return
        // ── История активности (1.8.26) ──
        // Документ удалили — не пишем «удалено», а СНИМАЕМ все строки про него: владелец
        // просил, чтобы после удаления следов не осталось нигде. Всё остальное — строкой
        const z = describe(method, url, req?.body, result)
        if (!z) return
        if (method === 'DELETE' && z.doc && z.docId) void this.activity.dropDoc(z.docId)
        else void this.activity.log(z, { id: req?.user?.tenantUserId || null, name: req?.user?.name || '' }, { before })
      }),
    )
  }
}
