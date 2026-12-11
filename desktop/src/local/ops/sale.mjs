// ── Продажа ──
//
// Перенос серверной продажи (server/src/sales/sales.service.ts) в локальную базу.
// Считает и отказывает так же, как сервер: те же формулы, те же тексты. Разница
// в одном — чек записывается на диск этого компьютера и встаёт в очередь на
// отправку, поэтому интернет для продажи не нужен.
//
// Продажа разделена на два шага: planSale считает чек и ничего не пишет, commitSale
// записывает уже посчитанное. Между ними фискальный модуль (local/fiskal/sell.mjs)
// успевает пробить чек на устройстве ДО списания товара и денег: не прошла
// фискализация — продажа не записывается вовсе (решение владельца «нет чека — нет
// продажи»). Без фискального модуля оба шага идут подряд, как и прежде — checkout.
import { hasPerm } from '../accounts.mjs'
import { customerRow, customerView, debtMove, saleRecipeOf } from '../catalog.mjs'
import { bodyOf, checker, packOk, sumOk, unitsOk } from '../check.mjs'
import { bad, forbidden, inTx, newId, notFound } from '../db.mjs'
import { docByClientId, enqueue, myOpenShift, putDoc } from '../docs.mjs'
import { D, dmax, dmin, fromCents, fromCentsD, toCents } from '../money.mjs'
import { move, productById } from '../stock.mjs'
import { grossOf, ownPieceC } from '../piece.mjs'
import { uppOf, wholeNonNeg } from '../units.mjs'

// Продажа без открытой смены не проводится — текст слово в слово как у сервера
// (server/src/shifts/till.ts). Проверяет маршрут /sales (local/api.mjs): сама продажа
// остаётся чистой механикой, которую проверки гоняют и без смены
export const NO_SHIFT_SALE = 'Сначала откройте смену: без открытой смены продажа невозможна.'

// ── Доллар в чеке (1.8.37) ──
// Слово в слово как у сервера (server/src/sales/sales.service.ts): кассир видит один и
// тот же отказ, пробивает он чек со связью или без неё
export const NUZHEN_KURS = 'В чеке есть товар по доллару — укажите курс'
export const DOLG_TOLKO_SOMONI = 'Долларовую часть в долг не берут — за неё надо заплатить'

// Товар продаётся по доллару — если у карточки есть долларовая цена больше нуля.
// Ноль — это «цены нет»: иначе товар ушёл бы с кассы за 0 долларов (так же считает сервер)
export const vUsdTovar = (p) => p?.priceUsdC !== null && p?.priceUsdC !== undefined && p.priceUsdC > 0

// ── Можно ли продавать этим чеком ── (общее для обычной и фискальной продажи)
// Открытая смена обязательна; долг и скидка — отдельные права. Право «продавать» (pos.sell)
// проверяет маршрут, а фискальный путь — сам (он идёт мимо маршрута).
export function assertSaleAllowed(ctx) {
  if (!myOpenShift(ctx.db, ctx.deviceId)) throw bad(NO_SHIFT_SALE)
  if (ctx.body?.payment === 'debt' && !hasPerm(ctx.user, 'pos.debt')) throw forbidden('Нет права продавать в долг')
  const items = Array.isArray(ctx.body?.items) ? ctx.body.items : []
  if (items.some((i) => Number(i?.discount) > 0) && !hasPerm(ctx.user, 'pos.discount')) throw forbidden('Нет права давать скидку')
}

// ── Шаг 1: посчитать чек, ничего не записывая ──
// Бросает те же отказы, что и продажа целиком. Возвращает план для записи и отдельно
// «фискальную» выжимку (итог и строки в дирамах) для local/fiskal/map.mjs. Повтор уже
// записанного чека (clientId найден) — { already: тело }, чтобы не бить дважды.
export function planSale(ctx, raw) {
  const { db } = ctx
  const dto = bodyOf(raw)
  const c = checker()
  const items = c.list(dto.items, 'items').map((it, n) => ({
    productId: c.str(it?.productId, `items.${n}.productId`),
    qty: c.int(it?.qty, `items.${n}.qty`),
    pieces: c.int(it?.pieces, `items.${n}.pieces`, { optional: true }),
    discount: c.num(it?.discount, `items.${n}.discount`, { optional: true }),
  }))
  const payment = c.oneOf(dto.payment, 'payment', ['cash', 'card', 'debt', 'transfer'])
  // ── Доллар в чеке (1.8.37) ──
  // Курс, по которому идут долларовые товары, и чем за них заплатили. В долг долларовую
  // часть не берут: долги ведутся в сомони
  const rateRaw = c.num(dto.rate, 'rate', { optional: true })
  const paymentUsd = c.oneOf(dto.paymentUsd, 'paymentUsd', ['cash', 'card', 'transfer'], { optional: true })
  const payViaRaw = c.str(dto.payVia, 'payVia', { optional: true })
  const customerId = c.str(dto.customerId, 'customerId', { optional: true })
  const clientId = c.str(dto.clientId, 'clientId', { optional: true })
  c.done()

  if (payment === 'debt' && !customerId) throw bad('Для продажи в долг укажите клиента')
  // Перевод без сервиса не сверить с выпиской — тот же отказ, что у сервера
  const payVia = payment === 'transfer' ? (payViaRaw || '').trim().slice(0, 40) : ''
  if (payment === 'transfer' && !payVia) throw bad('Укажите сервис перевода')

  // Окно могло повторить запрос, хотя чек уже записан. Отдаём записанный, чтобы
  // не списать товар и деньги дважды (и не пробить фискальный чек повторно)
  if (clientId) {
    const already = docByClientId(db, 'sale', clientId)
    if (already) return { already: already.body }
  }

  // qty — упаковки, pieces — штуки из вскрытой упаковки
  const lines = items.map((it) => ({
    productId: it.productId,
    qty: wholeNonNeg(it.qty),
    pieces: wholeNonNeg(it.pieces),
    discount: it.discount || 0,
  }))
  for (const l of lines) {
    if (l.qty + l.pieces <= 0) throw bad('Укажите количество (упаковки или штуки)')
  }

  const byId = new Map()
  for (const l of lines) {
    if (!byId.has(l.productId)) byId.set(l.productId, productById(db, l.productId))
    if (!byId.get(l.productId)) throw bad('Товар не найден')
  }

  // Состав (1.8.5): у составного товара списываются ингредиенты. Загружаем состав и сами
  // товары-ингредиенты — их закупочная цена нужна для себестоимости чека
  const recipes = new Map()
  for (const pid of new Set(lines.map((l) => l.productId))) {
    const r = saleRecipeOf(db, pid)
    if (r.length) recipes.set(pid, r)
  }
  for (const r of recipes.values()) {
    for (const line of r) if (!byId.has(line.ingredientId)) byId.set(line.ingredientId, productById(db, line.ingredientId))
  }

  // Сколько ШТУК уходит по каждому товару (упаковки переводим в штуки)
  const unitsById = new Map()
  for (const l of lines) {
    const p = byId.get(l.productId)
    const upp = uppOf(p)
    packOk(upp, p.name)
    unitsOk(l.qty * upp + l.pieces)
    unitsById.set(l.productId, (unitsById.get(l.productId) || 0) + l.qty * upp + l.pieces)
  }

  const saleId = newId()
  const opId = newId()

  // Себестоимость одной штуки составного товара — сумма стоимости его ингредиентов
  const compUnitCost = (recipe) =>
    recipe.reduce((s, r) => {
      const ing = byId.get(r.ingredientId)
      return ing ? s.plus(fromCentsD(ing.costC).dividedBy(uppOf(ing)).times(r.units)) : s
    }, D(0))

  let total = D(0)
  let cost = D(0)
  // Долларовые строки — своим итогом, в долларах. Себестоимость у них в сомони (товар
  // куплен за сомони), в доллары переводим по курсу чека — как считает сервер
  let totalUsd = D(0)
  let costUsd = D(0)
  const rate = D(rateRaw || 0)
  const estUsd = lines.some((l) => vUsdTovar(byId.get(l.productId)))
  if (estUsd && !rate.gt(0)) throw bad(NUZHEN_KURS)
  // Фискальные строки: имя, упаковки, штуки и ЧИСТАЯ сумма строки в дирамах (брутто минус
  // скидка). Сумму чека map.mjs берёт из total и подгоняет под неё суммы строк до дирама.
  const fiscalLines = []
  const saleItems = lines.map((l) => {
    const p = byId.get(l.productId)
    const upp = uppOf(p)
    const units = l.qty * upp + l.pieces
    const ownC = ownPieceC(p)
    // Товар по доллару (1.8.37): цена и скидка у него в долларах, своей цены штуки нет
    const vUsd = vUsdTovar(p)
    const gross = vUsd
      ? grossOf({ qty: l.qty, pieces: l.pieces, price: fromCents(p.priceUsdC), piecePrice: null, unitsPerPack: upp, unit: p.unit })
      : grossOf({ qty: l.qty, pieces: l.pieces, price: fromCents(p.priceC), piecePrice: ownC === null ? null : fromCents(ownC), unitsPerPack: upp, unit: p.unit })
    const discount = dmin(dmax(0, D(l.discount)), gross)
    const net = gross.minus(discount)
    // У составного товара (1.8.5) себестоимость — из состава, иначе из карточки
    const recipe = recipes.get(p.id)
    const unitCostD = recipe ? compUnitCost(recipe) : fromCentsD(p.costC).dividedBy(upp)
    if (vUsd) {
      totalUsd = totalUsd.plus(net)
      costUsd = costUsd.plus(unitCostD.times(units).dividedBy(rate))
    } else {
      total = total.plus(net)
      cost = cost.plus(unitCostD.times(units))
    }
    // Фискальный чек печатается в сомони: долларовая строка идёт в него по курсу чека
    fiscalLines.push({ name: p.name, qty: l.qty, pieces: l.pieces, sumC: toCents(vUsd ? net.times(rate) : net) })
    return {
      id: newId(),
      saleId,
      productId: p.id,
      name: p.name,
      qty: l.qty,
      pieces: l.pieces,
      unitsPerPack: upp,
      unit: p.unit || '',
      // Цена долларовой строки — в долларах, как и её скидка (1.8.37)
      currency: vUsd ? 'usd' : '',
      price: fromCents(vUsd ? p.priceUsdC : p.priceC),
      // Цена штуки, по которой продали, — снимком (пусто — своей не было)
      piecePrice: vUsd || ownC === null ? null : fromCents(ownC),
      // Себестоимость за упаковку снимком: у составного — из ингредиентов
      cost: recipe ? fromCents(toCents(unitCostD.times(upp))) : fromCents(p.costC),
      discount: fromCents(toCents(discount)),
    }
  })

  sumOk(total, cost)
  sumOk(totalUsd, costUsd)
  // Весь чек в долларах, а платят в долг — записывать в долг нечего: долги в сомони
  if (payment === 'debt' && totalUsd.gt(0) && !total.gt(0)) throw bad(DOLG_TOLKO_SOMONI)

  // У составного товара своего остатка нет — списываются его ингредиенты (накопили нужды)
  const ingredientNeeds = new Map()
  for (const [productId, units] of unitsById) {
    const recipe = recipes.get(productId)
    if (recipe) {
      for (const r of recipe) ingredientNeeds.set(r.ingredientId, (ingredientNeeds.get(r.ingredientId) || 0) + r.units * units)
    }
  }

  return {
    saleId,
    opId,
    payment,
    payVia,
    customerId,
    clientId: clientId ?? null,
    saleItems,
    total,
    cost,
    totalUsd,
    costUsd,
    rate,
    paymentUsd: paymentUsd || '',
    unitsById,
    recipes,
    ingredientNeeds,
    // Выжимка для фискального чека (local/fiskal/map.mjs, saleReceipt)
    fiscal: { totalC: toCents(total.plus(totalUsd.times(rate))), payment, lines: fiscalLines },
  }
}

// ── Шаг 2: записать посчитанный чек ──
// Одной транзакцией: списание товара (по партиям, годная с ближайшим сроком первой),
// долг, привязка к открытой смене, запись и очередь на отправку. Не хватило товара —
// отказ, и вся продажа откатывается целиком.
export function commitSale(ctx, plan) {
  const { db, now } = ctx
  return inTx(db, () => {
    // Повтор мог записаться между планом и фиксацией (например, пока шла фискализация)
    if (plan.clientId) {
      const already = docByClientId(db, 'sale', plan.clientId)
      if (already) return already.body
    }
    const { saleId, opId } = plan

    // Списываем по партиям: не составные — своим остатком, составные — ингредиентами
    for (const [productId, units] of plan.unitsById) {
      if (plan.recipes.get(productId)) continue
      move(db, { opId, productId, kind: 'sale', units: -units, skipExpired: true }, { now })
    }
    for (const [ingId, need] of plan.ingredientNeeds) {
      move(db, { opId, productId: ingId, kind: 'sale', units: -need, skipExpired: true }, { now })
    }

    let customer = null
    if (plan.payment === 'debt' && plan.customerId) {
      if (!customerRow(db, plan.customerId)) throw notFound('Клиент не найден')
      debtMove(db, { opId, customerId: plan.customerId, deltaC: toCents(plan.total), kind: 'sale' }, now)
      customer = customerView(customerRow(db, plan.customerId))
    }

    // Чек привязывается к открытой смене этой кассы (для Z-отчёта)
    const shift = myOpenShift(db, ctx.deviceId)

    const body = {
      id: saleId,
      clientId: plan.clientId,
      date: new Date(now).toISOString(),
      total: fromCents(toCents(plan.total)),
      cost: fromCents(toCents(plan.cost)),
      profit: fromCents(toCents(plan.total.minus(plan.cost))),
      // Долларовая часть чека — своими суммами, в долларах (1.8.37)
      totalUsd: fromCents(toCents(plan.totalUsd)),
      costUsd: fromCents(toCents(plan.costUsd)),
      profitUsd: fromCents(toCents(plan.totalUsd.minus(plan.costUsd))),
      rate: plan.totalUsd.gt(0) ? Number(plan.rate) : null,
      paymentUsd: plan.totalUsd.gt(0) ? plan.paymentUsd || 'cash' : null,
      payment: plan.payment,
      payVia: plan.payVia || null,
      customerId: plan.payment === 'debt' ? plan.customerId : null,
      shiftId: shift?.id ?? null,
      userId: ctx.user.id,
      items: plan.saleItems,
      customer,
      user: { id: ctx.user.id, name: ctx.user.name },
    }
    putDoc(db, 'sale', body, { sync: 'pending', deviceId: ctx.deviceId })
    enqueue(db, { id: opId, type: 'sale', accountId: ctx.user.accountId, payload: { sale: body, deviceId: ctx.deviceId }, now })
    return body
  })
}

// Обычная продажа (без фискализации): посчитать и сразу записать — как было до разделения.
export function checkout(ctx, raw) {
  const plan = planSale(ctx, raw)
  if (plan.already) return plan.already
  return commitSale(ctx, plan)
}
