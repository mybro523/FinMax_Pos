// ── Выпуск продукции (1.8.33) ──
//
// Перенос серверного выпуска (server/src/production/production.service.ts). Торт испекли:
// сырьё по техкарте списалось со склада (или из магазина), а готовый товар встал на
// остаток магазина со своей себестоимостью — суммой снятых партий сырья.
//
// Выпускать можно только товар с техкаркой и признаком recipeMode = 'production'. У товара
// 'sale' своего остатка нет — он собирается в момент чека, и выпуск было бы некуда класть.
//
// Отказы — слово в слово как у сервера: касса без связи и сайт должны говорить одинаково.
import { recipeOf } from '../catalog.mjs'
import { bodyOf, checker, sumOk, unitsOk } from '../check.mjs'
import { bad, inTx, newId, notFound, q } from '../db.mjs'
import { docByClientId, enqueue, liveDoc, putDoc } from '../docs.mjs'
import { recordDocEdit } from '../edits.mjs'
import { D, fromCents, fromCentsD, toCents } from '../money.mjs'
import { isDrob, KG } from '../piece.mjs'
import { move, productById, skladUnitsOf, unitsOf } from '../stock.mjs'
import { uppOf } from '../units.mjs'

// ── Кто изготовил (1.8.47) ──
// Выпуск записывается на выбранного сотрудника, а не на того, кто оформил документ: торт
// пёк пекарь, приход провёл кассир, а бонус за штуку должен достаться пекарю. Имя, вписанное
// руками, остаётся подписью: начислить по ней бонус не за кем. Сотрудника могли удалить —
// тогда выпуск остаётся за тем, кто его провёл, как было до 1.8.47
function izgotovitel(db, ctx, madeById, madeName) {
  const vybran = String(madeById || '').trim()
  const row = vybran ? q(db, 'SELECT id, name, fullName FROM staff WHERE id = ?').get(vybran) : null
  if (row) return { userId: row.id, madeName: '', user: { id: row.id, name: row.fullName || row.name } }
  const imya = String(madeName || '').trim().slice(0, 120)
  return { userId: ctx.user.id, madeName: imya, user: { id: ctx.user.id, name: ctx.user.name } }
}

// Количество словами — как у сервера (sklad.service.ts, unitsText): «1,5 кг», «7 шт», «2 уп + 3 шт»
function kolvo(units, p) {
  if (isDrob(p?.unit)) return `${String(Math.round((units / KG) * 1000) / 1000).replace('.', ',')} кг`
  const upp = uppOf(p)
  if (upp <= 1) return `${units} шт`
  const packs = Math.floor(units / upp)
  const rest = units % upp
  return rest ? `${packs} уп + ${rest} шт` : `${packs} уп`
}

// Где искали сырьё и куда идти за недостающим — слово в слово как у сервера
// (production.service.ts). С 1.8.43 приход своего товара берёт сырьё из рабочего
// запаса, того самого раздела «Сырьё» в меню
export const GDE = (src) => (src === 'sklad' ? 'на складе сырья' : 'в «Сырье»')
export const KUDA_IDTI = 'Перенесите недостающее со склада сырья в «Сырьё».'

// Сколько годного сырья лежит там, откуда выпуск берёт
function skolkoEst(db, ing, src, now) {
  if (src === 'sklad') return skladUnitsOf(db, ing.id, { skipExpired: true, now })
  const u = unitsOf(db, ing.id, now)
  return Math.max(0, (u?.units || 0) - (u?.expired || 0))
}

export function createProduction(ctx, raw) {
  const { db } = ctx
  const dto = bodyOf(raw)
  const c = checker()
  const clientId = c.str(dto.clientId, 'clientId', { optional: true })
  const productId = c.str(dto.productId, 'productId')
  const units = c.int(dto.units, 'units', { min: 1 })
  const src = c.oneOf(dto.src, 'src', ['sklad', 'shop'], { optional: true }) || 'sklad'
  const expiryDate = c.str(dto.expiryDate, 'expiryDate', { optional: true })
  const note = c.str(dto.note, 'note', { optional: true })
  // Кто изготовил (1.8.47)
  const madeById = c.str(dto.madeById, 'madeById', { optional: true })
  const madeName = c.str(dto.madeByName ?? dto.madeName, 'madeByName', { optional: true, max: 120 })
  c.done()

  return inTx(db, () => {
    // Тот же запрос пришёл второй раз — второй раз не выпускаем
    if (clientId) {
      const already = docByClientId(db, 'production', clientId)
      if (already) return already.body
    }
    return vypustit(ctx, { opId: newId(), productId, units, src, expiryDate, note, clientId, madeById, madeName })
  })
}

// ── Выпуск: сырьё по техкарте уходит, готовое встаёт на полку ──
// Общая часть: с 1.8.36 выпуск делает приход товара, который делают сами
// (ops/arrival.mjs) — отдельной накладной у выпуска больше нет. Вызывается внутри
// уже открытой транзакции: приход и выпуск должны лечь разом или никак
export function vypustit(ctx, { opId, productId, units, src = 'sklad', expiryDate = null, note = '', clientId = null, madeById = '', madeName = '' }) {
  const { db, now } = ctx
  {
    unitsOk(units)
    const product = productById(db, productId)
    if (!product) throw notFound('Товар не найден')
    const recipe = recipeOf(db, productId)
    if (!recipe.length) throw bad(`У «${product.name}» нет техкарты — заполните её в карточке товара`)
    if (product.recipeMode !== 'production') {
      throw bad(
        `«${product.name}» собирается при продаже — выпускать его не нужно. Чтобы делать заранее, переключите техкарту на «делается выпуском»`,
      )
    }

    // ── Хватит ли сырья ──
    // Отказываем ДО того, как хоть что-то списали, и говорим, чего не хватает
    const malo = []
    let mozhno = Infinity
    for (const r of recipe) {
      const ing = productById(db, r.ingredientId)
      if (!ing) throw bad('Ингредиент техкарты не найден — проверьте состав товара')
      const need = r.units * units
      unitsOk(need)
      const have = skolkoEst(db, ing, src, now)
      mozhno = Math.min(mozhno, Math.floor(have / r.units))
      if (have < need) malo.push(`${ing.name}: нужно ${kolvo(need, ing)}, есть ${kolvo(have, ing)}`)
    }
    if (malo.length) {
      const hvatit = Number.isFinite(mozhno) ? Math.max(0, mozhno) : 0
      throw bad(
        `Не хватает сырья ${GDE(src)} на ${kolvo(units, product)}.\n${malo.join('\n')}\nХватит на ${kolvo(hvatit, product)}` +
          (src === 'shop' ? `\n${KUDA_IDTI}` : ''),
      )
    }

    // ── Списываем сырьё и считаем, во что обошлась партия ──
    const lines = []
    let sebes = D(0)
    for (const r of recipe) {
      const ing = productById(db, r.ingredientId)
      const need = r.units * units
      const upp = uppOf(ing)
      // Со склада — складским движением, из магазина — обычным; в обоих случаях
      // просроченные партии не трогаем: печь из просрочки нельзя
      const kind = src === 'sklad' ? 'sklad-out' : 'prod-out'
      const { taken } = move(db, { opId, productId: ing.id, kind, units: -need, skipExpired: 1 }, { now })
      for (const t of taken) {
        sebes = sebes.plus(fromCentsD(t.costC).times(t.units).dividedBy(upp))
        lines.push({ productId: ing.id, name: ing.name, units: t.units, cost: fromCents(t.costC) })
      }
    }
    sumOk(sebes)

    // ── Готовое — на полку ──
    // Цена партии хранится ЗА УПАКОВКУ, как у прихода. Средняя закупочная товара
    // сдвигается от остатка ДО выпуска — это делает само движение (wPacks/wValue)
    const uppOut = uppOf(product)
    const packCost = sebes.dividedBy(units).times(uppOut)
    move(
      db,
      {
        opId,
        productId: product.id,
        kind: 'prod-in',
        units,
        costC: toCents(packCost),
        expiryDate: expiryDate || null,
        note: 'Выпуск продукции',
        wPacks: Number(D(units).dividedBy(uppOut)),
        wValue: String(sebes),
      },
      { now },
    )

    const id = newId()
    const izg = izgotovitel(db, ctx, madeById, madeName)
    const body = {
      id,
      // Ключ повтора: копия сервера (с тем же ключом) потом заменит документ кассы
      clientId: clientId || id,
      date: new Date(now).toISOString(),
      userId: izg.userId,
      madeName: izg.madeName,
      productId: product.id,
      name: product.name,
      units,
      src,
      cost: fromCents(toCents(sebes)),
      note: note || '',
      expiryDate: expiryDate || null,
      items: lines,
      user: izg.user,
    }
    putDoc(db, 'production', body, { sync: 'pending', deviceId: ctx.deviceId })
    enqueue(db, {
      id: opId,
      type: 'production',
      accountId: ctx.user.accountId,
      // Серверу — ЗАДАНИЕ (что и сколько выпустить), а не готовые строки списания:
      // по каким партиям это разойдётся и почём, он решает сам — как у списания
      payload: {
        id,
        clientId: body.clientId,
        productId: product.id,
        units,
        src,
        expiryDate: body.expiryDate,
        note: body.note,
        date: body.date,
        // Кто изготовил (1.8.47): сервер запишет выпуск на него же, а не на того, чей токен
        madeById: izg.madeName ? '' : izg.userId,
        madeName: izg.madeName,
        deviceId: ctx.deviceId,
      },
      now,
    })
    return body
  }
}

// ── Отмена выпуска ──
// Документ убирается начисто, как ошибочный чек (1.8.26): готовое снимается с полки,
// сырьё возвращается туда, откуда его брали, — теми же партиями, с их ценой.
// Готового уже нет (успели продать) — отказываем: остаток ушёл бы в минус
export function deleteProduction(ctx, id) {
  const { db, now } = ctx
  return inTx(db, () => {
    const doc = liveDoc(db, 'production', id)
    if (!doc) throw notFound('Выпуск не найден')
    const vypusk = doc.body
    const product = productById(db, vypusk.productId)
    if (product) {
      const have = unitsOf(db, product.id, now)?.units || 0
      if (have < vypusk.units) {
        throw bad(
          `Выпущенного уже нет на полке: было ${kolvo(vypusk.units, product)}, осталось ${kolvo(have, product)}. Отменить выпуск нельзя — спишите или оформите возврат`,
        )
      }
    }
    const opId = newId()
    if (product) move(db, { opId, productId: product.id, kind: 'prod-in', units: -vypusk.units }, { now })
    // Сырьё — обратно теми же партиями, туда же, откуда брали
    for (const l of vypusk.items || []) {
      if (!l?.productId || !(l.units > 0) || !productById(db, l.productId)) continue
      const kind = vypusk.src === 'sklad' ? 'sklad-in' : 'prod-out'
      move(db, { opId, productId: l.productId, kind, units: l.units, costC: toCents(l.cost), note: 'Отмена выпуска' }, { now })
    }

    recordDocEdit(db, { opId, kind: 'production', body: vypusk, del: true, now })
    enqueue(db, { id: opId, type: 'production.delete', accountId: ctx.user.accountId, payload: { id, ref: { kind: 'production', id } }, now })
    return { ok: true, id }
  })
}
