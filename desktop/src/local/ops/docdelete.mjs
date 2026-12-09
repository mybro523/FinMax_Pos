// ── Удаление чека и возврата покупателю (1.8.26) ──
//
// Ошибочный чек владелец убирает из истории активности. Это НЕ возврат: следов не
// остаётся вовсе, поэтому откатывается всё, что продажа сделала.
//
// Здесь — путь магазина БЕЗ интернета: сервера нет, и правда лежит на этом компьютере.
// У магазина с сервером такой же откат делает он сам (server/src/sales/sales.service.ts),
// и запрос туда уходит как есть — местного обработчика ему не нужно.
//
// Что откатываем у чека:
//   • товар возвращается на полку. Какую именно партию продали, в чеке не записано,
//     поэтому он кладётся новой партией по себестоимости из чека — ровно так же, как это
//     делает возврат покупателя (другого способа нет, и он давно проверен);
//   • у составного товара своего остатка нет: продажа списала ингредиенты — их и возвращаем;
//   • продажа в долг подняла долг покупателя — снимаем обратно, но не ниже нуля;
//   • суммы смены складываются из чеков, поэтому Z-отчёт сходится сам.
//
// Чек, по которому уже оформляли возврат, не удаляем: возврат повис бы сам по себе.
import { customerRow, debtMove, saleRecipeOf } from '../catalog.mjs'
import { bad, inTx, newId, notFound } from '../db.mjs'
import { enqueue, liveDoc, returnsOfSale } from '../docs.mjs'
import { recordDocEdit } from '../edits.mjs'
import { toCents } from '../money.mjs'
import { move, productById } from '../stock.mjs'

// Время операции строкой — как у остальных правок документов
const at = (now) => new Date(now).toISOString()

// Сколько штук какого товара в строках документа и по какой себестоимости (за упаковку)
function unitsOfDoc(items) {
  const units = new Map()
  const costC = new Map()
  for (const it of items || []) {
    const pid = it?.productId
    if (!pid) continue
    const upp = Math.max(1, Number(it.unitsPerPack) || 1)
    // У чека — упаковки и штуки сверх них; у возврата строка уже в штуках
    const n = it.units !== undefined ? Number(it.units) || 0 : (Number(it.qty) || 0) * upp + (Number(it.pieces) || 0)
    if (n <= 0) continue
    units.set(pid, (units.get(pid) || 0) + n)
    if (!costC.has(pid)) costC.set(pid, toCents(it.cost ?? 0))
  }
  return { units, costC }
}

export function deleteSale(ctx, id) {
  const { db, now } = ctx
  return inTx(db, () => {
    const doc = liveDoc(db, 'sale', id)
    if (!doc) throw notFound('Чек не найден')
    const sale = doc.body
    if (returnsOfSale(db, id).length) {
      throw bad('По этому чеку оформлен возврат — сначала удалите возврат, иначе он останется сам по себе')
    }
    const opId = newId()
    const { units, costC } = unitsOfDoc(sale.items)

    // Составной товар списывал ингредиенты — их и возвращаем, а не его самого
    const vernut = new Map()
    const costOf = new Map()
    for (const [pid, n] of units) {
      const recipe = saleRecipeOf(db, pid)
      if (recipe && recipe.length) {
        for (const r of recipe) {
          const need = (Number(r.units) || 0) * n
          if (need <= 0) continue
          vernut.set(r.ingredientId, (vernut.get(r.ingredientId) || 0) + need)
        }
        continue
      }
      vernut.set(pid, (vernut.get(pid) || 0) + n)
      costOf.set(pid, costC.get(pid) ?? 0)
    }

    for (const [pid, n] of vernut) {
      const p = productById(db, pid)
      if (!p) continue
      // У ингредиента себестоимости в чеке нет — берём нынешнюю из карточки
      const c = costOf.has(pid) ? costOf.get(pid) : (p.costC ?? 0)
      move(db, { opId, productId: pid, kind: 'return', units: n, costC: c, expiryDate: null, arrivalId: null, note: 'Удаление чека' }, { now })
    }

    // Продажа в долг подняла долг покупателя — снимаем обратно, но не в минус
    if (sale.payment === 'debt' && sale.customerId) {
      const customer = customerRow(db, sale.customerId)
      if (customer) {
        const snyat = Math.min(toCents(sale.total), customer.debtC)
        if (snyat > 0) debtMove(db, { opId, customerId: sale.customerId, deltaC: -snyat, kind: 'sale-undo' }, now)
      }
    }

    recordDocEdit(db, { opId, kind: 'sale', body: sale, del: true, now })
    enqueue(db, { id: opId, type: 'sale.delete', accountId: ctx.user.accountId, payload: { id, at: at(now), ref: { kind: 'sale', id } }, now })
    return { ok: true, id }
  })
}

// ── Удаление возврата покупателю ──
// Откатывается то, что возврат сделал: товар снимается с полки обратно, возврат «в долг»
// возвращает долг на место. Позиции, которые при возврате не вернули в продажу, ушли
// отдельным списанием; связи «списание ← возврат» в базе нет, и угадывать её нельзя —
// такой возврат не удаляем, иначе списание осталось бы в убытках навсегда.
export function deleteReturn(ctx, id) {
  const { db, now } = ctx
  return inTx(db, () => {
    const doc = liveDoc(db, 'return', id)
    if (!doc) throw notFound('Возврат не найден')
    const ret = doc.body
    const items = ret.items || []
    if (items.some((i) => i && i.restock === false)) {
      throw bad('В этом возврате есть позиции, списанные без возврата в продажу: удалить его нельзя — списание осталось бы в учёте')
    }
    const opId = newId()
    const { units } = unitsOfDoc(items)

    // Снимаем обратно то, что возврат положил на полку. Терпимо: товар могли уже продать
    for (const [pid, n] of units) {
      if (!productById(db, pid)) continue
      move(db, { opId, productId: pid, kind: 'sale', units: -n, tolerant: true }, { now })
    }

    // Возврат «в долг» списывал долг покупателя — возвращаем его на место
    if (ret.refund === 'debt' && ret.customerId) {
      if (customerRow(db, ret.customerId)) {
        debtMove(db, { opId, customerId: ret.customerId, deltaC: toCents(ret.total), kind: 'return-undo' }, now)
      }
    }

    recordDocEdit(db, { opId, kind: 'return', body: ret, del: true, now })
    enqueue(db, { id: opId, type: 'return.delete', accountId: ctx.user.accountId, payload: { id, at: at(now), ref: { kind: 'return', id } }, now })
    return { ok: true, id }
  })
}
