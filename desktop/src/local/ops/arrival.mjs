// ── Приход товара ──
//
// Перенос серверного прихода (server/src/arrivals/arrivals.service.ts, только
// оформление: правка и удаление прихода остаются за сервером). Каждая строка —
// партия со своим сроком годности; закупочная цена товара после прихода становится
// средневзвешенной между тем, что лежало, и тем, что привезли.
import { recipeOf } from '../catalog.mjs'
import { cleanModulesOff } from '../moduli.mjs'
import { bodyOf, checker, expiryOk, MAX_MONEY, MAX_RATE, MAX_UPP, sumOk, unitsOk } from '../check.mjs'
import { bad, inTx, newId } from '../db.mjs'
import { enqueue, putDoc } from '../docs.mjs'
import { recordEdit } from '../edits.mjs'
import { D, fromCents, toCents } from '../money.mjs'
import { costCInPack, lineUpp, opensPack, packFor, pieceCentsIn } from '../piece.mjs'
import { myOpenShift } from '../docs.mjs'
import { move, productById } from '../stock.mjs'
import { supplierRow } from '../suppliers.mjs'
import { vypustit } from './production.mjs'
import { isoOrNull } from '../time.mjs'
import { uppOf } from '../units.mjs'

export function createArrival(ctx, raw) {
  const { db, now } = ctx
  const dto = bodyOf(raw)
  const c = checker()
  const supplier = c.str(dto.supplier, 'supplier', { optional: true })
  // Поставщик из справочника и неоплаченная часть — долг перед ним
  const supplierId = c.str(dto.supplierId, 'supplierId', { optional: true })
  const debtAsked = c.num(dto.debt, 'debt', { optional: true, max: MAX_MONEY })
  // Чем заплатили и сколько из этого — деньгами из ящика кассы
  const payMethod = c.oneOf(dto.payMethod ?? '', 'payMethod', ['', 'cash', 'own', 'card', 'debt'])
  const paidCashAsked = c.num(dto.paidCash, 'paidCash', { optional: true, max: MAX_MONEY })
  // Куда пришёл товар (1.8.0): в магазин (на полку) или на склад магазина
  const place = c.oneOf(dto.place ?? 'shop', 'place', ['shop', 'sklad'])
  // ── Валюта накладной (1.8.26) ──
  // Цены вводили в долларах: сюда они приходят уже пересчитанными в сомони, а валюта с
  // курсом остаётся пометкой на документе. Без доллара курс не храним
  // Кто изготовил свои изделия (1.8.47): сотрудник из списка или имя руками. Относится
  // только к строкам с техкартой — их приход и есть выпуск
  const madeById = c.str(dto.madeById, 'madeById', { optional: true })
  const madeByName = c.str(dto.madeByName, 'madeByName', { optional: true, max: 120 })
  const currency = c.oneOf(dto.currency ?? '', 'currency', ['', 'tjs', 'usd']) === 'usd' ? 'usd' : ''
  const rateAsked = c.num(dto.rate, 'rate', { optional: true, max: 100000 })
  const rate = currency === 'usd' && rateAsked > 0 ? rateAsked : null
  const items = c.list(dto.items, 'items').map((it, n) => ({
    productId: c.str(it?.productId, `items.${n}.productId`),
    // Целые упаковки (у весового товара без мешка — килограммы); ноль допустим при pieces > 0
    qty: c.int(it?.qty, `items.${n}.qty`, { min: 0 }),
    // Штуки (граммы) сверх целых упаковок
    pieces: it?.pieces === undefined || it?.pieces === null ? 0 : c.int(it.pieces, `items.${n}.pieces`, { min: 0, max: MAX_UPP }),
    // Закупочная цена — уже со скидкой поставщика; сама скидка, % — для истории
    cost: c.num(it?.cost, `items.${n}.cost`),
    discount: it?.discount === undefined || it?.discount === null ? 0 : c.num(it.discount, `items.${n}.discount`, { max: 100 }),
    expiryDate: c.str(it?.expiryDate, `items.${n}.expiryDate`, { optional: true }),
    // Новая цена продажи, назначенная наценкой в приходе. Нет — цена прежняя
    price: it?.price === undefined || it?.price === null ? null : c.num(it.price, `items.${n}.price`, { max: MAX_MONEY }),
    // Своя цена штуки (1.5.11; у весового — за 1 кг, 1.5.12): нет поля — не трогать; пусто —
    // убрать; число — поставить
    piecePrice: it?.piecePrice === undefined ? undefined : it.piecePrice === null || it.piecePrice === '' ? null : c.num(it.piecePrice, `items.${n}.piecePrice`, { max: MAX_MONEY }),
    // Сколько штук (граммов) в упаковке строки — так окно считало qty и pieces (1.5.12)
    unitsPerPack: it?.unitsPerPack === undefined || it?.unitsPerPack === null ? undefined : c.int(it.unitsPerPack, `items.${n}.unitsPerPack`, { min: 1, max: MAX_UPP }),
    // Упаковку товара поменяли прямо в приходе: карточка получит unitsPerPack строки
    packChanged: it?.packChanged === true,
    // Прежние цены были за прежнюю упаковку (185 за кг) — перевести на новую (как у сервера)
    packScale: it?.packScale === true,
    // ── Валюта строки (1.8.37) ──
    // Строку ввели в долларах: cost и price тут всё равно в сомони (окно пересчитало их по
    // курсу), а priceUsd — розничная цена в долларах. Число — товар становится долларовым;
    // пусто — перестаёт им быть. Валюты нет — строка в сомони, как все прежние
    currency: it?.currency === 'usd' ? 'usd' : '',
    rate: it?.rate === undefined || it?.rate === null || it?.rate === '' ? null : c.num(it.rate, `items.${n}.rate`, { max: MAX_RATE }),
    priceUsd: it?.priceUsd === undefined || it?.priceUsd === null || it?.priceUsd === '' ? null : c.num(it.priceUsd, `items.${n}.priceUsd`, { max: MAX_MONEY }),
  }))
  c.done()

  return inTx(db, () => {
    const byId = new Map()
    for (const it of items) {
      if (!byId.has(it.productId)) byId.set(it.productId, productById(db, it.productId))
      if (!byId.get(it.productId)) throw bad('Товар не найден')
    }
    const opId = newId()
    // Идёнтификатор прихода нужен раньше самого документа: им подписаны выпуски (1.8.36)
    const arrivalId = newId()

    // ── Товар, который делают сами (1.8.36) ──
    // У торта есть техкарта и признак «делается заранее»: его приход и есть выпуск —
    // сырьё уйдёт из «Сырья» (1.8.43 — рабочий запас, а не склад), себестоимость
    // посчитается по снятым партиям, а в сумму накладной и в долг поставщику такая
    // строка не идёт: за свой торт платить некому
    // Модуль «Сырьё и состав» выключен (1.8.44) — техкарты для прихода нет: торт
    // приходует как обычный покупной товар, как это и показывает окно
    const rawOn = !cleanModulesOff(ctx.user?.modulesOff).includes('raw')
    const svoi = new Set()
    for (const it of items) {
      const p = byId.get(it.productId)
      if (rawOn && p?.recipeMode === 'production' && recipeOf(db, it.productId).length) svoi.add(it.productId)
    }
    if (svoi.size && place === 'sklad') {
      throw bad('Товар из своего сырья приходит только в магазин — сырьё берётся из «Сырья», а готовое встаёт на полку')
    }

    // ── Упаковку поменяли прямо в приходе (1.5.12) ──
    // Как у сервера (applyPackChanges): карточка получает её раньше всего остального —
    // средняя закупочная считается уже по новой упаковке. Остаток не меняется: он в штуках
    // (граммах), карточка лишь заново делит его на упаковки. Цены за упаковку — те же
    // числа. Правкой карточки под номером этой операции: свежие данные сервера её не
    // затрут, пока он не примет приход, а отказ сервера вернёт прежнюю упаковку
    // Прежние цены были за прежнюю упаковку (packScale) — переводятся на новую: закупочная и цена
    // продажи × новая / прежняя упаковка. Цены партий переведёт сервер (здесь средняя закупочная
    // считается от карточки)
    const packWant = new Map()
    for (const it of items) if (it.packChanged && it.unitsPerPack) packWant.set(it.productId, { upp: it.unitsPerPack, scale: it.packScale })
    const packMoved = new Set()
    const packScaled = new Map()
    for (const [pid, w] of packWant) {
      const p = byId.get(pid)
      const was = uppOf(p)
      const upp = packFor(p.unit, w.upp)
      if (upp === was) continue
      const set = { unitsPerPack: upp }
      const before = { unitsPerPack: p.unitsPerPack }
      if (w.scale) {
        const k = (c) => (c === null || c === undefined ? c : Math.round((c * upp) / was))
        Object.assign(set, { priceC: k(p.priceC), costC: k(p.costC), sCostC: k(p.sCostC) })
        Object.assign(before, { priceC: p.priceC, costC: p.costC, sCostC: p.sCostC })
        packScaled.set(pid, upp / was)
      }
      recordEdit(db, { opId, tbl: 'products', rowId: pid, action: 'put', data: { set, was: before }, now })
      byId.set(pid, productById(db, pid))
      packMoved.add(pid)
    }

    const lines = items.map((it) => {
      const p = byId.get(it.productId)
      // Упаковка строки — как её считало окно (у прежнего весовой товар — килограммами)
      const upp = lineUpp(it, p)
      const units = it.qty * upp + it.pieces
      if (units <= 0) throw bad(`Укажите количество: ${p.name}`)
      // Тот же отказ и теми же словами, что у сервера: позже его прислал бы он —
      // когда товар уже стоит на полке
      unitsOk(units, 'В приходе слишком большое количество')
      // Скидка — до сотых процента, как её хранит сервер
      const discount = Math.round((it.discount || 0) * 100) / 100
      return { productId: p.id, name: p.name, qty: it.qty, pieces: it.pieces, upp, units, cost: D(it.cost), discount }
    })

    // Срок годности партии не обязателен: впишут — партия под контролем сроков,
    // оставят пустым — партия без срока (хлеб, шампунь и прочее без даты)
    const expiry = items.map((it) => {
      if (!it.expiryDate) return null
      const iso = isoOrNull(it.expiryDate)
      if (!iso) throw bad('Некорректные данные запроса')
      expiryOk(iso)
      return iso
    })

    // ── Свой товар: сырьё со склада, себестоимость по снятым партиям (1.8.36) ──
    // Не хватило сырья — приход не проводится вовсе (vypustit откажет до первого списания),
    // и слова отказа те же, что у сервера. Серверу выпуск уйдёт своей операцией — с тем же
    // ключом повтора, чтобы удаление прихода на сайте вернуло сырьё
    lines.forEach((l, n) => {
      if (!svoi.has(l.productId)) return
      const v = vypustit(ctx, {
        opId: newId(),
        productId: l.productId,
        units: l.units,
        // Рабочий запас сырья — раздел «Сырьё», а не склад (1.8.43, как на сервере)
        src: 'shop',
        expiryDate: expiry[n],
        clientId: `${arrivalId}:v${n}`,
        // Кто изготовил (1.8.47): бонус за штуку пойдёт ему, а не тому, кто провёл приход
        madeById,
        madeName: madeByName,
      })
      // Строка прихода запоминает, во что торт обошёлся: по ней считаются отчёты
      lines[n] = { ...l, cost: D(v.cost).div(l.units).times(l.upp) }
    })

    // Один товар может стоять в приходе несколькими строками. Среднюю цену считаем
    // по товару целиком: сколько штук пришло и на какую сумму. Свой товар сюда не идёт:
    // среднюю закупочную ему сдвинул выпуск, а денег поставщику за него нет
    const agg = new Map()
    let total = D(0)
    for (const l of lines) {
      if (svoi.has(l.productId)) continue
      // Цена — за упаковку строки (за мешок, за килограмм): граммы оплачиваются долей
      const dolya = D(l.units).div(l.upp)
      const a = agg.get(l.productId) || { units: 0, value: D(0) }
      a.units += l.units
      a.value = a.value.plus(l.cost.times(dolya))
      agg.set(l.productId, a)
      total = total.plus(l.cost.times(dolya))
    }
    sumOk(total)

    // Поставщика знает справочник, присланный сервером. Нового без связи не завести —
    // его заводит сервер; приход в долг тогда ждёт интернета
    let sup = null
    if (supplierId) {
      sup = supplierRow(db, supplierId)
      if (!sup) throw bad('Поставщик не найден')
    }
    const asked = D(debtAsked || 0)
    const debtD = !sup ? D(0) : asked.gt(total) ? total : asked
    const debt = fromCents(toCents(debtD))

    // «Из кассы»: деньги уходят из ящика ОТКРЫТОЙ смены этой кассы. Пока приход
    // не отправлен, закрытие смены само добавит эту сумму к «оплачено поставщикам»
    // (см. ops/shift.mjs); сервер при приёме запишет ту же оплату поставщику
    const paidCash = fromCents(toCents(D(paidCashAsked || 0)))
    let paidShiftId = null
    if (paidCash > 0) {
      if (!sup) throw bad('Для оплаты из кассы выберите поставщика из справочника')
      if (D(paidCash).gt(total.minus(debtD).plus(D('0.01')))) throw bad('Из кассы оплачено больше, чем стоит приход без долга')
      const shift = myOpenShift(db, ctx.deviceId)
      if (!shift) throw bad('Нет открытой смены — из кассы взять нечего.')
      paidShiftId = shift.id
    }

    const weighed = new Set()

    lines.forEach((l, n) => {
      // Свой товар на полку уже положил выпуск — второй раз партию не создаём
      if (svoi.has(l.productId)) return
      const p = byId.get(l.productId)
      // ── Приход на склад (1.8.0) ── Каждая строка — партия склада со своими ценой и сроком.
      // Средняя закупочная товара не меняется и на полку ничего не ложится: товар попадёт в
      // магазин переносом со склада (ops/sklad.mjs) — тогда и сдвинет закупочную
      if (place === 'sklad') {
        move(db, { opId, productId: l.productId, kind: 'sklad-in', units: l.units, costC: costCInPack(toCents(l.cost), l.upp, uppOf(p)), expiryDate: expiry[n], arrivalId }, { now })
        return
      }
      // Пересчёт средней цены — один раз на товар, перед первой его партией:
      // цена считается от остатка ДО прихода
      const first = !weighed.has(l.productId)
      weighed.add(l.productId)
      const a = agg.get(l.productId)
      move(
        db,
        {
          opId,
          productId: l.productId,
          kind: 'arrival',
          units: l.units,
          // Партия помнит цену за упаковку ТОВАРА: строка, посчитанная в другой упаковке
          // (прежнее окно — килограммами при мешке), переводится
          costC: costCInPack(toCents(l.cost), l.upp, uppOf(p)),
          expiryDate: expiry[n],
          arrivalId,
          // Дробные «упаковки» (12,35 кг) — это нормально: средняя цена считается в штуках
          wPacks: first ? Number(D(a.units).div(uppOf(p))) : null,
          wValue: first ? a.value.toString() : null,
        },
        { now },
      )
    })

    const body = {
      id: arrivalId,
      date: new Date(now).toISOString(),
      place,
      supplier: sup?.name || supplier || '—',
      supplierId: sup?.id ?? null,
      debt,
      payMethod,
      // Валюта накладной — пометкой: суммы документа уже в сомони
      currency,
      rate,
      paidCash,
      shiftId: paidShiftId,
      userId: ctx.user.id,
      user: { id: ctx.user.id, name: ctx.user.name },
      total: fromCents(toCents(total)),
      items: lines.map((l) => ({
        id: newId(),
        arrivalId,
        productId: l.productId,
        name: l.name,
        qty: l.qty,
        pieces: l.pieces,
        // Упаковка строки — снимком, как у сервера (1.5.12)
        unitsPerPack: l.upp,
        cost: fromCents(toCents(l.cost)),
        discount: l.discount,
      })),
    }
    // Новая цена продажи и своя цена штуки (у весового — килограмма) — сразу в карточке:
    // касса продаёт по ним, не дожидаясь связи. Один товар может стоять в приходе дважды —
    // решает последняя строка. Своя цена бывает только у товара, упаковку которого
    // вскрывают: убрали мешок — уходит и цена за 1 кг (как у сервера, applyOwnPiece)
    const newPrice = new Map()
    items.forEach((it) => { if (it.price !== null && it.price !== undefined) newPrice.set(it.productId, toCents(D(it.price))) })
    const newPiece = new Map()
    items.forEach((it) => { if (it.piecePrice !== undefined) newPiece.set(it.productId, pieceCentsIn(it.piecePrice)) })
    // Цена в долларах (1.8.37): цену продажи назначили в долларах — товар продаётся по
    // доллару; назначили в сомони — перестаёт. Цену не трогали — всё остаётся как было
    const newPriceUsd = new Map()
    items.forEach((it, n) => {
      if (it.price === null || it.price === undefined) return
      const upp = lines[n].upp
      const usd = it.currency === 'usd' && it.priceUsd !== null && D(it.priceUsd).gt(0)
      newPriceUsd.set(it.productId, usd ? costCInPack(toCents(D(it.priceUsd)), upp, uppOf(byId.get(it.productId))) : null)
    })
    // И свой товар тоже: в среднюю закупочную он не идёт, а цену продажи в приходе ему назначают так же
    for (const pid of new Set([...agg.keys(), ...svoi])) {
      const p = byId.get(pid)
      const set = {}
      const was = {}
      if (newPrice.has(pid) && newPrice.get(pid) !== p.priceC) {
        set.priceC = newPrice.get(pid)
        was.priceC = p.priceC
      }
      if (newPriceUsd.has(pid) && newPriceUsd.get(pid) !== (p.priceUsdC ?? null)) {
        set.priceUsdC = newPriceUsd.get(pid)
        was.priceUsdC = p.priceUsdC ?? null
      }
      let piece = newPiece.has(pid) ? newPiece.get(pid) : p.pieceC ?? null
      if (piece !== null && !opensPack(p)) piece = null
      if (piece !== (p.pieceC ?? null)) {
        set.pieceC = piece
        was.pieceC = p.pieceC ?? null
      }
      if (Object.keys(set).length) recordEdit(db, { opId, tbl: 'products', rowId: pid, action: 'put', data: { set, was }, now })
    }

    putDoc(db, 'arrival', body, { sync: 'pending', deviceId: ctx.deviceId })
    enqueue(db, {
      id: opId,
      type: 'arrival',
      accountId: ctx.user.accountId,
      payload: {
        // Закупочную цену в документе храним до дирама, а сумма прихода посчитана по
        // цене, как её ввели: 33,333 × 3 = 100.00, а не 99.99. Сервер пересчитывает
        // сумму сам и сверяет с нашей — поэтому цену он получает неокруглённой
        arrival: {
          ...body,
          items: body.items.map((it, n) => ({
            ...it,
            cost: lines[n].cost.toNumber(),
            ...(items[n].price !== null && items[n].price !== undefined ? { price: items[n].price } : {}),
            ...(items[n].piecePrice !== undefined ? { piecePrice: items[n].piecePrice } : {}),
            // Валюта строки (1.8.37): по ней сервер ставит товару цену в долларах
            ...(items[n].currency === 'usd' ? { currency: 'usd', rate: items[n].rate, priceUsd: items[n].priceUsd } : {}),
            ...(items[n].packChanged && packMoved.has(items[n].productId) ? { packChanged: true, ...(packScaled.has(items[n].productId) ? { packScale: true } : {}) } : {}),
            // Пометка «это свой товар»: сырьё мы уже списали сами и шлём выпуск отдельной операцией —
            // серверу надо знать, что по этой строке он сам ничего не кладёт и не считает
            ...(svoi.has(items[n].productId) ? { svoy: true } : {}),
          })),
        },
        // Срок годности в самом документе не хранится — он у партии. Серверу его
        // надо передать отдельно, построчно
        expiry,
        deviceId: ctx.deviceId,
      },
      now,
    })
    return body
  })
}
