// ── Операции магазина поверх API: продажа, приход, долги ──
// Оптимистично применяем изменения в кэше сразу (мгновенный отклик), запрос уходит
// следом. Продажа НЕ ждёт сервер: чек печатается по локальной записи, покупатель не
// стоит у кассы. Запрос уходит в фоне с повторами; если он всё-таки не прошёл —
// откатываем кэш и громко сообщаем кассиру.
// Расширения в путях указаны намеренно: с ними файл загружается не только
// сборщиком, но и напрямую — этим пользуются тесты слоя данных.
import { api } from './api.js'
import { db, setCollection, refresh, uid, beginMutate, endMutate, realId } from './store.js'
import { normalizeScan, canonBarcode } from '../lib/scan.js'
import { serverNow } from '../lib/time.js'
import { uppOf, unitCost, sellableUnits, expiredUnits, stockUnits, splitUnits, lineGross, ownPiecePrice, isVesovoy, kgText, edinica, isDivisible, KG } from '../lib/units.js'
import { isSaleComposite } from '../lib/recipe.js'
import { strokaVUsd, kursNum, NUZHEN_KURS } from '../lib/valyuta.js'
import { buildOfflineSale, enqueueSale, isNetworkFailure, markOffline, offlineEnabled, offlineNow, saleView } from '../lib/offlineSales.js'

// Короткие перебои связи (Wi-Fi моргнул) не должны беспокоить кассира: тихо пробуем ещё раз.
// Повторяем только сетевые сбои — отказ сервера («нет на складе») повторять бессмысленно.
const RETRY_DELAYS = [700, 2000]
const isNetworkError = (e) => !e?.status || e.status >= 500 || e.status === 408

async function postWithRetry(path, body) {
  let lastErr
  for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt++) {
    try {
      return await api.post(path, body)
    } catch (e) {
      lastErr = e
      if (!isNetworkError(e) || attempt === RETRY_DELAYS.length) break
      await new Promise((r) => setTimeout(r, RETRY_DELAYS[attempt]))
    }
  }
  throw lastErr
}

// Найти товар по штрихкоду ИЛИ DataMatrix в загруженном кэше (синхронно, для кассы).
// DataMatrix-код содержит GTIN товара — приводим обе стороны к каноническому виду.
export function findByBarcode(code) {
  const raw = String(code ?? '').trim()
  if (!raw) return null
  const products = db.get('products')
  // 1) точное совпадение по введённой строке (обычный штрихкод — без изменений)
  const exact = products.find((p) => p.barcode === raw)
  if (exact) return exact
  // 2) совпадение по каноническому коду (DataMatrix GTIN ↔ штрихкод EAN-13)
  const norm = canonBarcode(normalizeScan(raw))
  return products.find((p) => canonBarcode(p.barcode) === norm) || null
}

// Продажа без открытой смены не проводится — текст слово в слово как у сервера
// (server/src/shifts/till.ts): без связи сайт проверяет это сам
export const NO_SHIFT_SALE = 'Сначала откройте смену: без открытой смены продажа невозможна.'

// Деньги — до дирама: 0,1 + 0,2 в двоичной арифметике не равно 0,3
const kop = (v) => Math.round((Number(v) || 0) * 100) / 100

// Провести продажу. items: [{productId, name, qty(упаковки), pieces(штуки), price, cost, unitsPerPack, discount}]
// Возвращает { sale, synced }: sale — чек для немедленной печати (считается локально,
// цифры те же, что на сервере), synced — промис фоновой записи (для показа ошибки).
// Бросает исключение сразу только при явных ошибках ввода (пустая корзина, нет остатка).
//
// ── Доллар в цене товара (1.8.37) ──
// У строки с currency: 'usd' цена и скидка — в ДОЛЛАРАХ: такие строки считаются своим
// итогом (totalUsd) и платятся отдельно (paymentUsd). rate — курс чека: по нему
// долларовая себестоимость (товар-то куплен за сомони) переводится в доллары, как на
// сервере. В долг идёт только сомониевая часть — долларовую покупатель платит сразу

export function checkout({ items, payment, payVia, customer, rate = 0, paymentUsd = '' }) {
  if (!items.length) throw new Error('Корзина пуста')

  // ── Товар мог сменить номер, пока лежал в корзине ──
  // Новый товар показывается сразу, ещё до ответа сервера, под временным номером.
  // Кассир успевает завести его и тут же положить в корзину — а к моменту оплаты
  // номер уже настоящий. Без перевода касса отвечала бы «Товар не найден» на товар,
  // который прямо перед глазами. То же и с клиентом, заведённым минуту назад.
  items = items.map((i) => ({ ...i, productId: realId(i.productId) }))
  if (customer?.id) customer = { ...customer, id: realId(customer.id) }

  const products = db.get('products')

  // Сколько ШТУК каждого товара реально уходит со склада. У составного товара (1.8.5)
  // своего остатка нет — вместо него списываются ингредиенты по составу (столько на одну
  // штуку × сколько штук продаём). Обычный товар списывает сам себя. По этой же карте
  // идёт и проверка остатка, и само списание — чтобы торт не упирался в свой нулевой
  // остаток, а честно расходовал муку, яйца и молоко.
  const needByProduct = {}
  for (const it of items) {
    const p = products.find((x) => x.id === it.productId)
    if (!p) throw new Error('Товар не найден: ' + it.name)
    const units = (Number(it.qty) || 0) * uppOf(it) + (Number(it.pieces) || 0)
    if (units <= 0) throw new Error(`Укажите количество: ${it.name}`)
    if (isSaleComposite(p)) {
      for (const line of p.recipe) {
        const per = Math.max(0, Math.trunc(Number(line.units) || 0))
        if (per > 0) needByProduct[line.ingredientId] = (needByProduct[line.ingredientId] || 0) + per * units
      }
    } else {
      needByProduct[p.id] = (needByProduct[p.id] || 0) + units
    }
  }

  // Проверка остатков В ШТУКАХ, и только ГОДНЫХ: просроченные партии лежат на складе,
  // но продаже недоступны — сервер их не отдаст. Ловим это здесь, до печати чека,
  // иначе покупатель уже ушёл бы с чеком, а продажа не записалась. У составного товара
  // проверяем остаток его ингредиентов — «не хватает молока» вернее, чем «нет торта».
  for (const pid of Object.keys(needByProduct)) {
    const p = products.find((x) => x.id === pid)
    if (!p) throw new Error('Товар не найден')
    const need = needByProduct[pid]
    const avail = sellableUnits(p)
    if (need > avail) {
      const bad = expiredUnits(p)
      // Весовому — в его единице: граммы «штуками» кассир не прочтёт
      const skolko = (n) => (isVesovoy(p) ? `${kgText(n)} ${edinica(p)}` : `${n} шт`)
      throw new Error(
        bad > 0
          ? `«${p.name}»: годных ${skolko(avail)}, просрочено ${skolko(bad)}. Просроченное продавать нельзя — уберите с полки и спишите.`
          : `Недостаточно «${p.name}» на складе (есть ${skolko(avail)})`,
      )
    }
  }

  const saleItems = items.map((i) => {
    const upp = uppOf(i)
    const vUsd = strokaVUsd(i)
    // У долларовой строки своей цены штуки не бывает: штука — доллар за упаковку / штук
    const line = { qty: Number(i.qty) || 0, pieces: Number(i.pieces) || 0, unitsPerPack: upp, unit: i.unit || '', price: i.price, piecePrice: vUsd ? null : i.piecePrice ?? null }
    // Упаковки — по цене упаковки, штуки — по своей цене штуки, если задана (как сервер)
    const gross = lineGross(line)
    const discount = Math.min(Math.max(0, Number(i.discount) || 0), gross)
    return { productId: i.productId, name: i.name, currency: vUsd ? 'usd' : '', ...line, piecePrice: ownPiecePrice(line), cost: i.cost, discount }
  })
  // Курс нужен, только если в чеке есть долларовая строка
  const kurs = kursNum(rate)
  if (saleItems.some(strokaVUsd) && !kurs) throw new Error(NUZHEN_KURS)
  const vSvoem = (f) => saleItems.reduce((s, i) => s + (strokaVUsd(i) ? 0 : f(i)), 0)
  const vUsdah = (f) => saleItems.reduce((s, i) => s + (strokaVUsd(i) ? f(i) : 0), 0)
  const netOf = (i) => lineGross(i) - i.discount
  const costOf = (i) => ((i.cost || 0) / i.unitsPerPack) * (i.qty * i.unitsPerPack + i.pieces)
  const total = vSvoem(netOf)
  const totalUsd = kop(vUsdah(netOf))
  const cost = vSvoem(costOf)
  // Себестоимость долларовых строк — в сомони (товар куплен за сомони): в доллары
  // переводим по курсу чека, чтобы долларовая прибыль считалась в долларах
  const costUsd = kurs > 0 ? kop(vUsdah(costOf) / kurs) : 0

  const prevP = db.get('products')
  const prevS = db.get('sales')
  const prevC = db.get('customers')

  // Привязываем к открытой смене сразу: тогда счётчики смены и предварительный
  // Z-отчёт учитывают продажу немедленно, не дожидаясь ответа сервера
  const openShiftId = (db.get('shifts').find((s) => !s.closedAt) || {}).id ?? null

  const tempSale = {
    id: 'tmp_' + uid(),
    date: serverNow().toISOString(),
    items: saleItems,
    total,
    cost,
    profit: total - cost,
    // Долларовая часть чека (1.8.37) — своими итогами, в долларах
    totalUsd,
    costUsd,
    profitUsd: kop(totalUsd - costUsd),
    rate: totalUsd > 0 ? kurs : null,
    paymentUsd: totalUsd > 0 ? paymentUsd || 'cash' : null,
    payment,
    // Через какой сервис пришёл перевод — только у оплаты переводом
    payVia: payment === 'transfer' ? payVia || null : null,
    shiftId: openShiftId,
    customer: payment === 'debt' && customer ? { id: customer.id, name: customer.name } : null,
  }

  // needByProduct уже посчитан выше (с разложением составного на ингредиенты) —
  // по нему и списываем склад.

  // Оптимистично: списываем остатки (пачки + вскрытая), добавляем продажу, наращиваем долг
  setCollection('products', prevP.map((p) => {
    const need = needByProduct[p.id]
    if (!need) return p
    return { ...p, ...splitUnits(stockUnits(p) - need, p) }
  }))
  setCollection('sales', [tempSale, ...prevS])
  // В долг уходит только сомониевая часть: долларовую покупатель платит сразу (1.8.37)
  if (payment === 'debt' && customer) {
    setCollection('customers', prevC.map((c) => (c.id === customer.id ? { ...c, debt: (c.debt || 0) + total } : c)))
  }

  beginMutate(['products', 'sales', 'customers'])

  // ── Без связи (сайт, 14.11.2026) ──
  // Чек не ушёл из-за связи — он не теряется и не возвращается в корзину, а встаёт
  // в очередь в браузере (lib/offlineSales.js) и уйдёт сам, когда связь вернётся.
  // clientId — тот же, что у попытки записать его сразу: если та всё-таки дошла, а
  // ответ потерялся, сервер второй чек не заведёт. Остатки, продажа и долг на экране
  // остаются, как после обычной продажи (их держит наложение очереди)
  const vOchered = async () => {
    if (!openShiftId) throw Object.assign(new Error(NO_SHIFT_SALE), { status: 400 })
    const sale = buildOfflineSale({
      lines: saleItems,
      payment,
      rate: kurs,
      paymentUsd,
      payVia,
      customerId: payment === 'debt' && customer ? customer.id : null,
      shiftId: openShiftId,
      date: tempSale.date,
      clientId: tempSale.id,
    })
    const rec = await enqueueSale(sale, { customerName: payment === 'debt' && customer ? customer.name : '' })
    return saleView(rec)
  }
  // Связь уже известна как потерянная — не ждём повторов, сразу в очередь
  const srazu = offlineEnabled() && offlineNow()

  // Запрос уходит в фоне — чек уже можно печатать. Промис возвращаем отдельно,
  // чтобы касса показала предупреждение, если продажа всё-таки не записалась.
  const synced = (
    srazu
      ? vOchered()
      : postWithRetry('/sales', {
          items: saleItems.map((i) => ({ productId: i.productId, qty: i.qty, pieces: i.pieces, discount: i.discount })),
          payment,
          // Курс чека и оплата долларовой части (1.8.37): цены сервер берёт свои — наши
          // в запрос не идут, поэтому и валюту строки он определяет сам, по карточке
          ...(totalUsd > 0 ? { rate: kurs, paymentUsd: paymentUsd || 'cash' } : {}),
          payVia: payment === 'transfer' ? payVia : undefined,
          customerId: payment === 'debt' && customer ? customer.id : undefined,
          // Ключ один и тот же у всех повторов: сервер не создаст второй чек,
          // если первый запрос всё-таки дошёл, а ответ потерялся
          clientId: tempSale.id,
        }).then(
          (sale) => {
            // Заменяем временную запись серверной (канонические цены/итоги)
            setCollection('sales', db.get('sales').map((s) => (s.id === tempSale.id ? sale : s)))
            // Точные остатки/долги/историю продаж подтягиваем с сервера в фоне
            refresh('products', 'customers', 'sales')
            return sale
          },
          (e) => {
            // Отказ сервера по существу (нет товара, нет прав) — как раньше: продажа не
            // записана. Обрыв связи — чек в очередь
            if (!offlineEnabled() || !isNetworkFailure(e)) throw e
            markOffline()
            return vOchered()
          },
        )
  )
    .catch((e) => {
      // Не записалось: возвращаем остатки, долг и список продаж как было
      setCollection('products', prevP)
      setCollection('sales', prevS)
      setCollection('customers', prevC)
      throw e
    })
    .finally(() => endMutate(['products', 'sales', 'customers']))

  return { sale: tempSale, synced }
}

// Провести приход. items: [{productId, name, qty, cost, expiryDate}] — мгновенно, сверка с сервером.
// Срок годности необязателен; если указан — он задаёт
// партию, из которой продажа спишет товар первым. Без него партия просто без срока.
// supplierId и debt — поставщик из справочника и неоплаченная часть (долг перед ним).
// place (1.8.0): 'sklad' — приход на склад: товар ложится на склад, а не в магазин,
// средняя закупочная товара не меняется (сервер заводит партии склада)
// madeById / madeByName (1.8.47) — кто изготовил свои изделия в этой накладной:
// сотрудник из списка или вписанное имя. Выпуск запишется на него, ему же пойдёт бонус
export function receiveArrival({ supplier, supplierId, debt, payMethod, paidCash, shiftId, items, place, currency, rate, madeById, madeByName }) {
  const naSklad = place === 'sklad'
  // Товар мог быть заведён только что и ещё не получить настоящий номер — см. realId
  items = items.map((i) => (i.productId ? { ...i, productId: realId(i.productId) } : i))
  if (!items.length) throw new Error('Добавьте хотя бы один товар')

  const prevP = db.get('products')
  const uppById = new Map(prevP.map((p) => [p.id, uppOf(p)]))
  const arrItems = items.map((i) => ({
    productId: i.productId, name: i.name, qty: Number(i.qty), pieces: Math.max(0, Number(i.pieces) || 0),
    // Упаковка строки — так считали qty и pieces (1.5.12): мешок 50 кг — 50 000 граммов.
    // Сервер прочтёт строку по ней, даже если упаковку товара за это время сменили
    unitsPerPack: Math.max(1, Number(i.unitsPerPack) || uppById.get(i.productId) || 1),
    // Упаковку поменяли прямо в этом приходе — карточка получит её; прежние цены были за
    // прежнюю упаковку — их переведут на новую
    ...(i.packChanged ? { packChanged: true, ...(i.packScale ? { packScale: true } : {}) } : {}),
    // Закупочная цена — уже со скидкой поставщика; сам процент — для истории прихода
    cost: Number(i.cost),
    discount: Math.min(100, Math.max(0, Number(i.discount) || 0)),
    expiryDate: i.expiryDate || '',
    // Новая цена продажи, назначенная в приходе (наценкой). Нет — цена прежняя
    ...(Number(i.price) > 0 ? { price: Math.round(Number(i.price) * 100) / 100 } : {}),
    // Своя цена за 1 шт (1.5.11): прислана — ставим (null — своей больше нет); нет поля — не трогаем
    ...(i.piecePrice !== undefined ? { piecePrice: Number(i.piecePrice) > 0 ? Math.round(Number(i.piecePrice) * 100) / 100 : null } : {}),
    // ── Валюта строки (1.8.37) ──
    // Строку вводили по доллару: cost и price выше уже в сомони по курсу, а priceUsd —
    // цена продажи в долларах. Она делает товар долларовым: касса продаёт его по доллару
    ...(i.currency === 'usd'
      ? { currency: 'usd', rate: Number(i.rate) || 0, priceUsd: Number(i.priceUsd) > 0 ? Math.round(Number(i.priceUsd) * 100) / 100 : 0 }
      : {}),
  }))
  // Цена за упаковку строки (за мешок, за килограмм): штуки сверх целых упаковок (граммы
  // весового) оплачиваются долей — как считает сервер
  const total = arrItems.reduce((s, i) => s + i.cost * (i.qty + i.pieces / i.unitsPerPack), 0)

  const prevA = db.get('arrivals')

  const tempArrival = {
    id: 'tmp_' + uid(),
    date: serverNow().toISOString(),
    supplier: supplier || '—',
    supplierId: supplierId || null,
    debt: supplierId ? Math.max(0, Number(debt) || 0) : 0,
    payMethod: payMethod || '',
    total,
    items: arrItems,
    ...(naSklad ? { place: 'sklad' } : {}),
    // Валюта накладной — чтобы пометка была видна сразу, не дожидаясь ответа сервера
    ...(currency === 'usd' && Number(rate) > 0 ? { currency: 'usd', rate: Number(rate) } : {}),
  }

  // На склад — остаток магазина не меняется: партии склада придут с сервера следом
  if (!naSklad) setCollection('products', prevP.map((p) => {
    const it = arrItems.find((i) => i.productId === p.id)
    if (!it) return p
    // Упаковку поменяли в приходе (1.5.12) — карточка сразу с ней; у дробного не меньше
    // одной единицы (1000 граммов), как у сервера
    const changed = arrItems.filter((i) => i.productId === p.id && i.packChanged).pop()
    const upp = changed ? (isVesovoy(p) ? Math.max(KG, changed.unitsPerPack) : changed.unitsPerPack) : uppOf(p)
    // Прежние цены были за прежнюю упаковку — сразу переведённые (сервер сделает так же)
    const k = changed?.packScale ? upp / uppOf(p) : 1
    const card = { ...p, unitsPerPack: upp, ...(k !== 1 ? { cost: Math.round(Number(p.cost) * k * 100) / 100, price: Math.round(Number(p.price) * k * 100) / 100 } : {}) }
    // Граммы сверх целых килограммов складываются со вскрытым остатком и
    // перекладываются в целые — иначе «350 + 800 г» показывались бы как 1150 г
    const vsego = stockUnits(p) + arrItems.filter((i) => i.productId === p.id).reduce((s, i) => s + i.qty * i.unitsPerPack + i.pieces, 0)
    // Цена в долларах (1.8.37): назначили в долларах — товар сразу долларовый (касса
    // продаёт по доллару), назначили в сомони — перестаёт. Цену не трогали — как было.
    // Цена строки — за её упаковку, карточке она ставится за упаковку товара
    const posledn = arrItems.filter((i) => i.productId === p.id && i.price).pop()
    const usdC = !posledn ? {} : { priceUsd: posledn.currency === 'usd' && posledn.priceUsd > 0 ? Math.round((posledn.priceUsd / posledn.unitsPerPack) * upp * 100) / 100 : null }
    const next = { ...card, ...splitUnits(vsego, card), ...(it.price ? { price: it.price } : {}), ...usdC, ...('piecePrice' in it ? { piecePrice: it.piecePrice } : {}) }
    // Своя цена — только у товара, упаковку которого вскрывают: убрали мешок — уходит и она
    return isDivisible(next) ? next : { ...next, piecePrice: null }
  }))
  setCollection('arrivals', [tempArrival, ...prevA])

  beginMutate(['products', 'arrivals'])
  return api
    .post('/arrivals', {
      supplier,
      ...(naSklad ? { place: 'sklad' } : {}),
      ...(supplierId ? { supplierId, debt: Math.max(0, Number(debt) || 0) } : {}),
      ...(payMethod ? { payMethod } : {}),
      // Валюта накладной (1.8.26) — пометкой: суммы в items уже пересчитаны в сомони
      ...(currency === 'usd' && Number(rate) > 0 ? { currency: 'usd', rate: Number(rate) } : {}),
      // Оплаченная из ящика часть: сервер запишет оплату поставщику из этой смены
      ...(Number(paidCash) > 0 ? { paidCash: Number(paidCash), ...(shiftId ? { shiftId } : {}) } : {}),
      // Изготовитель своих изделий (1.8.47)
      ...(madeById ? { madeById } : {}),
      ...(String(madeByName || '').trim() ? { madeByName: String(madeByName).trim().slice(0, 120) } : {}),
      items: arrItems.map((i) => ({
        productId: i.productId,
        qty: i.qty,
        ...(i.pieces > 0 ? { pieces: i.pieces } : {}),
        unitsPerPack: i.unitsPerPack,
        ...(i.packChanged ? { packChanged: true, ...(i.packScale ? { packScale: true } : {}) } : {}),
        cost: i.cost,
        ...(i.discount > 0 ? { discount: i.discount } : {}),
        // Пустую строку не шлём: у категорий без срока сервер ждёт именно её отсутствия
        ...(i.expiryDate ? { expiryDate: i.expiryDate } : {}),
        ...(i.price ? { price: i.price } : {}),
        ...('piecePrice' in i ? { piecePrice: i.piecePrice } : {}),
        // Валюта строки (1.8.37): по priceUsd сервер делает товар долларовым
        ...(i.currency === 'usd' ? { currency: 'usd', ...(i.rate > 0 ? { rate: i.rate } : {}), priceUsd: i.priceUsd } : {}),
      })),
    })
    .then((arrival) => {
      setCollection('arrivals', db.get('arrivals').map((a) => (a.id === tempArrival.id ? arrival : a)))
      // Себестоимость пересчитана средневзвешенно на сервере — подтянем точные значения.
      // Приход в долг изменил долг поставщика, оплата из кассы — деньги смены
      refresh('products', 'suppliers', ...(naSklad ? ['skladBatches'] : []), ...(Number(paidCash) > 0 ? ['shifts', 'supplierPayments'] : []))
    })
    .catch((e) => {
      setCollection('products', prevP)
      setCollection('arrivals', prevA)
      throw new Error('Приход не сохранён: ' + e.message)
    })
    .finally(() => endMutate(['products', 'arrivals']))
}

// ── Правка и удаление прихода ──
//
// Здесь мы намеренно НЕ угадываем новый остаток на месте, как делает продажа.
// Приход двигает не только количество: он пересчитывает средневзвешенную
// закупочную цену, а её на устройстве не вывести — она считается по партиям,
// которых у нас нет. Поэтому склад забираем с сервера готовым. Операция редкая
// и хозяйская, доля секунды тут не решает, а вот разъехавшаяся цена решает.

// Один приход с подробностями: сколько от каждой строки уже продано
// и ниже чего нельзя опускать количество
export const getArrival = (id) => api.get(`/arrivals/${realId(id)}`)

export function updateArrival(id, { supplier, supplierId, debt, items }) {
  const prevA = db.get('arrivals')
  beginMutate(['products', 'arrivals'])
  return api
    // Пустой supplierId — убрать поставщика; не прислан — оставить как было
    .patch(`/arrivals/${realId(id)}`, { supplier, ...(supplierId !== undefined ? { supplierId, debt: Math.max(0, Number(debt) || 0) } : {}), items })
    .then((arrival) => {
      setCollection('arrivals', db.get('arrivals').map((a) => (a.id === arrival.id ? arrival : a)))
      refresh('products', 'suppliers')
      return arrival
    })
    .catch((e) => {
      setCollection('arrivals', prevA)
      throw e
    })
    .finally(() => endMutate(['products', 'arrivals']))
}

export function deleteArrival(id) {
  const real = realId(id)
  const prevA = db.get('arrivals')
  // Строку убираем сразу: её исчезновение — это ровно то, что человек нажал,
  // и угадывать тут нечего
  setCollection('arrivals', prevA.filter((a) => a.id !== id))
  beginMutate(['products', 'arrivals'])
  return api
    .del(`/arrivals/${real}`)
    .then(() => refresh('products', 'suppliers', 'skladBatches'))
    .catch((e) => {
      setCollection('arrivals', prevA)
      throw e
    })
    .finally(() => endMutate(['products', 'arrivals']))
}

// ── Склад (1.8.0) ──
// Перенос со склада в магазин и правка остатка склада. Ответа сервера ждём: остаток
// магазина и средняя закупочная считаются по партиям склада, которых здесь нет.
// Ключ повтора — короткий обрыв связи переигрывается без второго переноса.
// items: [{ productId, units }] — штуки (уп × штук в упаковке + штуки)
export async function skladToShop(items, note = '') {
  const list = (items || [])
    .map((i) => ({ productId: realId(i.productId), units: Math.max(0, Math.round(Number(i.units) || 0)) }))
    .filter((i) => i.units > 0)
  if (!list.length) throw new Error('Добавьте хотя бы один товар')
  beginMutate(['skladBatches', 'skladMoves', 'products'])
  try {
    const move = await postWithRetry('/sklad/to-shop', { clientId: skladKey(), items: list, ...(note ? { note: String(note).trim() } : {}) })
    if (move?.id) setCollection('skladMoves', [move, ...db.get('skladMoves').filter((m) => m.id !== move.id)])
    return move
  } finally {
    endMutate(['skladBatches', 'skladMoves', 'products'])
    refresh('skladBatches', 'skladMoves', 'products')
  }
}

// Поставить остаток склада товара = units (штук). cost — закупочная за упаковку для
// прибавки (нет — нынешняя закупочная товара), expiryDate — срок прибавленной партии
export async function skladEdit({ productId, units, cost, expiryDate, note }) {
  const body = {
    clientId: skladKey(),
    productId: realId(productId),
    units: Math.max(0, Math.round(Number(units) || 0)),
    ...(Number(cost) > 0 ? { cost: Math.round(Number(cost) * 100) / 100 } : {}),
    ...(expiryDate ? { expiryDate } : {}),
    ...(note ? { note: String(note).trim() } : {}),
  }
  beginMutate(['skladBatches', 'skladMoves'])
  try {
    const move = await postWithRetry('/sklad/edit', body)
    if (move?.id) setCollection('skladMoves', [move, ...db.get('skladMoves').filter((m) => m.id !== move.id)])
    return move
  } finally {
    endMutate(['skladBatches', 'skladMoves'])
    refresh('skladBatches', 'skladMoves')
  }
}

const skladKey = () => {
  try {
    return 'skl_' + crypto.randomUUID()
  } catch {
    return 'skl_' + uid() + uid()
  }
}

// ── Возврат товара поставщику ──
// Мгновенно, как приход: товар уходит со склада сразу, при отказе сервера — откат.
// items: [{ productId, name, qty, pieces, price }] — цена возврата за упаковку (кг).
// refund — как поставщик вернул деньги: debt (в счёт долга) · cash (в кассу смены
// shiftId) · own (наличными мимо кассы) · card (на карту)
export function createSupplierReturn({ supplierId, supplier, refund, shiftId, note, items }) {
  items = items.map((i) => ({ ...i, productId: realId(i.productId) }))
  if (!items.length) throw new Error('Добавьте хотя бы один товар')
  const prevP = db.get('products')
  const prevR = db.get('supplierReturns')
  const byId = new Map(prevP.map((p) => [p.id, p]))
  // Упаковка строки — как её считало окно (1.5.12); нет — как в карточке
  const uppLine = (i) => Math.max(1, Number(i.unitsPerPack) || uppOf(byId.get(i.productId) || {}))
  const unitsOf = (i) => i.qty * uppLine(i) + (i.pieces || 0)
  const total = Math.round(items.reduce((s, i) => s + i.price * (unitsOf(i) / uppLine(i)), 0) * 100) / 100
  const temp = { id: 'tmp_' + uid(), date: serverNow().toISOString(), supplierId, supplier: supplier || '—', refund, note: note || '', total, items }

  setCollection('products', prevP.map((p) => {
    const it = items.find((i) => i.productId === p.id)
    return it ? { ...p, ...splitUnits(Math.max(0, stockUnits(p) - unitsOf(it)), p) } : p
  }))
  setCollection('supplierReturns', [temp, ...prevR])

  const keys = ['products', 'supplierReturns', 'suppliers', 'shifts']
  beginMutate(keys)
  return api
    .post('/supplier-returns', {
      supplierId,
      refund,
      ...(refund === 'cash' && shiftId ? { shiftId } : {}),
      ...(note ? { note } : {}),
      items: items.map((i) => ({ productId: i.productId, qty: i.qty, ...(i.pieces > 0 ? { pieces: i.pieces } : {}), unitsPerPack: uppLine(i), price: i.price })),
    })
    .then((ret) => {
      setCollection('supplierReturns', db.get('supplierReturns').map((r) => (r.id === temp.id ? ret : r)))
      // Себестоимость и остатки считает сервер; в счёт долга — изменился долг, в кассу — смена
      refresh('products', 'suppliers', ...(refund === 'cash' ? ['shifts'] : []))
      return ret
    })
    .catch((e) => {
      setCollection('products', prevP)
      setCollection('supplierReturns', prevR)
      throw new Error('Возврат не сохранён: ' + e.message)
    })
    .finally(() => endMutate(keys))
}

// Удалить возврат (владелец): товар снова на складе, долг или деньги в кассе — назад
export function deleteSupplierReturn(id) {
  const prevR = db.get('supplierReturns')
  setCollection('supplierReturns', prevR.filter((r) => r.id !== id))
  const keys = ['products', 'supplierReturns', 'suppliers', 'shifts']
  beginMutate(keys)
  return api
    .del(`/supplier-returns/${realId(id)}`)
    .then(() => refresh('products', 'suppliers', 'shifts'))
    .catch((e) => {
      setCollection('supplierReturns', prevR)
      throw e
    })
    .finally(() => endMutate(keys))
}

// Погасить долг клиента — мгновенно, сверка с сервером
export function payDebt(customerId, amount) {
  customerId = realId(customerId)
  const amt = Number(amount)
  const prevC = db.get('customers')
  setCollection('customers', prevC.map((c) => (c.id === customerId ? { ...c, debt: Math.max(0, (c.debt || 0) - amt) } : c)))
  beginMutate(['customers', 'payments'])
  return api
    .post(`/customers/${customerId}/pay`, { amount: amt })
    .then((updated) => {
      setCollection('customers', db.get('customers').map((c) => (c.id === customerId ? updated : c)))
      refresh('payments')
    })
    .catch((e) => {
      setCollection('customers', prevC)
      throw new Error('Погашение не сохранено: ' + e.message)
    })
    .finally(() => endMutate(['customers', 'payments']))
}

// ── Смена кассы ──
// Обе операции мгновенные: интерфейс меняется сразу, запись уходит в фоне.
// При неудаче возвращаем прежнее состояние и отдаём ошибку вызывающей стороне.

export function openShift(openingCash, user) {
  const prev = db.get('shifts')
  const tempShift = {
    id: 'tmp_' + uid(),
    openedAt: serverNow().toISOString(),
    openingCash: Number(openingCash) || 0,
    closedAt: null,
    count: 0,
    user: user ? { id: user.id, name: user.name } : null,
    userId: user?.id ?? null,
  }
  setCollection('shifts', [tempShift, ...prev])

  // Без автоповторов: повторное открытие/закрытие смены не идемпотентно, а покупатель
  // здесь не ждёт — при сбое проще показать ошибку и повторить вручную
  beginMutate(['shifts'])
  const synced = api.post('/shifts/open', { openingCash: tempShift.openingCash })
    .then((shift) => {
      setCollection('shifts', db.get('shifts').map((s) => (s.id === tempShift.id ? shift : s)))
      refresh('shifts')
      return shift
    })
    .catch((e) => {
      setCollection('shifts', prev)
      throw e
    })
    .finally(() => endMutate(['shifts']))

  return { shift: tempShift, synced }
}

// localShift — предварительный Z-отчёт, посчитанный кассой (показываем сразу).
// Итоговые цифры приходят с сервера и заменяют предварительные.
export function closeShift(countedCash, localShift) {
  const prev = db.get('shifts')
  const current = prev.find((s) => !s.closedAt)
  const closedTemp = { ...current, ...localShift, closedAt: serverNow().toISOString(), countedCash: Number(countedCash) || 0 }
  if (current) setCollection('shifts', prev.map((s) => (s.id === current.id ? closedTemp : s)))

  beginMutate(['shifts'])
  const synced = api.post('/shifts/close', { countedCash: Number(countedCash) || 0 })
    .then((shift) => {
      setCollection('shifts', db.get('shifts').map((s) => (s.id === closedTemp.id || s.id === shift.id ? shift : s)))
      refresh('shifts', 'sales', 'customers', 'payments')
      return shift
    })
    .catch((e) => {
      setCollection('shifts', prev)
      throw e
    })
    .finally(() => endMutate(['shifts']))

  return { shift: closedTemp, synced }
}

// Пересчёт остатка товара после возврата или списания: держим упаковки и
// вскрытые штуки согласованными, как это делает сервер
function applyUnits(list, byProduct, sign) {
  return list.map((p) => {
    const change = byProduct[p.id]
    if (!change) return p
    return { ...p, ...splitUnits(stockUnits(p) + sign * change, p) }
  })
}

// ── Возврат товара — мгновенно ──
// Кассир не должен ждать сервер, стоя перед покупателем: товар возвращается на
// склад и в журнал сразу, запись уходит следом. У возврата есть ключ повтора,
// поэтому короткий обрыв связи можно тихо переиграть — второго возврата не будет.
// note — пометка возврата; «Отмена чека» (lib/otmena.js) ставит кнопка «Отмена» в окне чека.
// clientId — ключ повтора: у отмены он один на продажу, поэтому повторное нажатие после
// оборванного ответа получит уже записанный возврат, а не отказ «уже возвращено»
export function returnGoods({ saleId, refund, refundVia, customerId, lines, total, note = '', clientId = '' }) {
  lines = lines.map((l) => (l.productId ? { ...l, productId: realId(l.productId) } : l))
  if (customerId) customerId = realId(customerId)
  const items = lines.filter((l) => l.units > 0 && !l.deleted)
  if (!items.length) throw new Error('Укажите количество для возврата')

  const prevP = db.get('products')
  const prevR = db.get('returns')
  const prevC = db.get('customers')
  const openShiftId = (db.get('shifts').find((s) => !s.closedAt) || {}).id ?? null

  const temp = {
    id: clientId || 'ret_' + uid(),
    date: serverNow().toISOString(),
    saleId: saleId ?? null,
    shiftId: openShiftId,
    refund,
    refundVia: refund === 'transfer' ? refundVia || null : null,
    total,
    note: note || '',
    user: null,
    items: items.map((l, n) => ({
      id: 'reti_' + n + '_' + uid(),
      productId: l.productId,
      name: l.name,
      units: l.units,
      unit: l.unit || '',
      unitsPerPack: l.unitsPerPack || 1,
      price: l.price || 0,
      cost: l.cost || 0,
      amount: l.amount || 0,
      restock: l.restock !== false,
    })),
  }

  // Вернувшийся в продажу товар сразу кладём обратно на полку
  const back = {}
  items.forEach((l) => {
    if (l.restock !== false) back[l.productId] = (back[l.productId] || 0) + l.units
  })

  setCollection('products', applyUnits(prevP, back, +1))
  setCollection('returns', [temp, ...prevR])
  if (refund === 'debt' && customerId) {
    setCollection('customers', prevC.map((c) => (c.id === customerId ? { ...c, debt: Math.max(0, (c.debt || 0) - total) } : c)))
  }

  beginMutate(['products', 'returns', 'customers'])
  const synced = postWithRetry('/returns', {
    saleId: saleId ?? undefined,
    refund,
    ...(refund === 'transfer' && refundVia ? { refundVia } : {}),
    ...(note ? { note } : {}),
    clientId: temp.id,
    items: items.map((l) => ({
      productId: l.productId,
      units: l.units,
      restock: l.restock !== false,
      // Срок с упаковки — только если кассир его вписал; иначе срок ставит сервер
      ...(l.restock !== false && l.expiry ? { expiryDate: l.expiry } : {}),
    })),
  })
    .then((ret) => {
      setCollection('returns', db.get('returns').map((r) => (r.id === temp.id ? ret : r)))
      refresh('products', 'customers', 'returns', 'shifts')
      return ret
    })
    .catch((e) => {
      setCollection('products', prevP)
      setCollection('returns', prevR)
      setCollection('customers', prevC)
      throw e
    })
    .finally(() => endMutate(['products', 'returns', 'customers']))

  return { ret: temp, synced }
}

// ── Выпуск продукции (1.8.33) ──
// Сырьё по техкарте списывается, готовое встаёт на остаток магазина. Ответа сервера
// ждём: себестоимость считается по снятым партиям сырья, которых здесь нет — показать
// её «оптимистично» было бы угадыванием. Ключ повтора (clientId) — короткий обрыв связи
// переигрывается без второго выпуска: иначе торты испеклись бы дважды
export async function createProduction({ productId, units, src, expiryDate, note }) {
  const n = Math.max(0, Math.round(Number(units) || 0))
  if (!productId) throw new Error('Выберите, что выпускаем')
  if (!n) throw new Error('Укажите, сколько выпустить')
  const body = {
    clientId: 'prod_' + uid() + uid(),
    productId: realId(productId),
    units: n,
    src: src === 'shop' ? 'shop' : 'sklad',
    ...(expiryDate ? { expiryDate } : {}),
    ...(note ? { note: String(note).trim() } : {}),
  }
  const keys = ['products', 'productions', 'skladBatches']
  beginMutate(keys)
  try {
    const doc = await postWithRetry('/production', body)
    if (doc?.id) setCollection('productions', [doc, ...db.get('productions').filter((x) => x.id !== doc.id)])
    return doc
  } finally {
    endMutate(keys)
    refresh(...keys)
  }
}

// Отмена выпуска: готовое снимается с остатка, сырьё возвращается туда, откуда его брали
export async function deleteProduction(id) {
  const keys = ['products', 'productions', 'skladBatches']
  beginMutate(keys)
  try {
    await api.del('/production/' + realId(id))
    setCollection('productions', db.get('productions').filter((x) => x.id !== id))
  } finally {
    endMutate(keys)
    refresh(...keys)
  }
}

// ── Списание — мгновенно ──
// Повторов при сбое НЕ делаем: у списания нет ключа защиты от задвоения,
// и молчаливая вторая попытка убрала бы товар со склада дважды.
export function writeOffGoods({ items, reason, note }) {
  items = items.map((i) => (i.productId ? { ...i, productId: realId(i.productId) } : i))
  const rows = items.filter((i) => i.units > 0)
  if (!rows.length) throw new Error('Укажите количество для списания')

  const prevP = db.get('products')
  const prevW = db.get('writeoffs')
  const products = db.get('products')

  const totalCost = rows.reduce((s, r) => {
    const p = products.find((x) => x.id === r.productId)
    return p ? s + unitCost(p) * r.units : s
  }, 0)

  const temp = {
    id: 'wo_' + uid(),
    date: serverNow().toISOString(),
    reason: reason || 'expired',
    note: note || '',
    source: 'manual',
    totalCost,
    user: null,
    items: rows.map((r, n) => {
      const p = products.find((x) => x.id === r.productId)
      return {
        id: 'woi_' + n + '_' + uid(),
        productId: r.productId,
        name: r.name,
        units: r.units,
        cost: p ? p.cost : 0,
        expiryDate: p ? p.expiryDate : null,
      }
    }),
  }

  const off = {}
  rows.forEach((r) => (off[r.productId] = (off[r.productId] || 0) + r.units))

  setCollection('products', applyUnits(prevP, off, -1))
  setCollection('writeoffs', [temp, ...prevW])

  beginMutate(['products', 'writeoffs'])
  const synced = api
    .post('/writeoffs', { reason, note, items: rows.map((r) => ({ productId: r.productId, units: r.units })) })
    .then((wo) => {
      setCollection('writeoffs', db.get('writeoffs').map((w) => (w.id === temp.id ? wo : w)))
      refresh('products', 'writeoffs')
      return wo
    })
    .catch((e) => {
      setCollection('products', prevP)
      setCollection('writeoffs', prevW)
      throw e
    })
    .finally(() => endMutate(['products', 'writeoffs']))

  return { writeOff: temp, synced }
}

// ── Расходы магазина ──
// Здесь ответа сервера ждём, а не показываем запись заранее: расход вносит владелец
// за столом, а не кассир перед покупателем, и знать наверняка, что запись легла,
// важнее выигранной полсекунды. У запроса есть ключ повтора, поэтому короткий обрыв
// связи переигрывается тихо — второго расхода не будет.
const repeatKey = () => {
  try {
    return 'exp_' + crypto.randomUUID()
  } catch {
    return 'exp_' + uid() + uid()
  }
}

// Расход из кассы меняет и наличные, которые ждут в смене, — смены перечитываем следом
const afterExpense = (touchesShift) => refresh(...(touchesShift ? ['expenses', 'shifts'] : ['expenses']))

export async function addExpense({ date, category, amount, note, fromCash, shiftId, employeeId, salaryMonth, bonusFrom, bonusTo }) {
  const body = {
    category,
    amount: Math.round(Number(amount) * 100) / 100,
    note: (note || '').trim(),
    clientId: repeatKey(),
    // Зарплата: кому выдана (имя сервер запомнит сам) и за какой месяц — по нему
    // считается, сколько ещё осталось выдать
    // И за какие дни считали бонус от продаж
    ...(employeeId ? { employeeId, ...(salaryMonth ? { salaryMonth } : {}), ...(bonusFrom && bonusTo ? { bonusFrom, bonusTo } : {}) } : {}),
    // У расхода из кассы дата всегда «сейчас» — её ставит сервер; смену называем сами,
    // чтобы деньги списались именно с той кассы, которую выбрал владелец
    ...(fromCash ? { fromCash: true, ...(shiftId ? { shiftId } : {}) } : date ? { date } : {}),
  }
  beginMutate(['expenses'])
  try {
    const created = await postWithRetry('/expenses', body)
    setCollection('expenses', [created, ...db.get('expenses').filter((e) => e.id !== created.id)])
    return created
  } finally {
    endMutate(['expenses'])
    afterExpense(!!fromCash)
  }
}

export async function updateExpense(expense, patch) {
  beginMutate(['expenses'])
  try {
    const updated = await api.patch('/expenses/' + expense.id, patch)
    setCollection('expenses', db.get('expenses').map((e) => (e.id === updated.id ? updated : e)))
    return updated
  } finally {
    endMutate(['expenses'])
    afterExpense(!!expense.fromCash)
  }
}

export async function removeExpense(expense) {
  beginMutate(['expenses'])
  try {
    await api.del('/expenses/' + expense.id)
    setCollection('expenses', db.get('expenses').filter((e) => e.id !== expense.id))
  } finally {
    endMutate(['expenses'])
    afterExpense(!!expense.fromCash)
  }
}

// ── Доходы вне продаж ──
// Как расходы, но без кассы: в денежный ящик доход не попадает, поэтому смену не трогает.
// Ответа сервера ждём; ключ повтора — на случай обрыва связи
export async function addIncome({ date, category, amount, note }) {
  const body = {
    category,
    amount: Math.round(Number(amount) * 100) / 100,
    note: (note || '').trim(),
    clientId: repeatKey(),
    ...(date ? { date } : {}),
  }
  beginMutate(['incomes'])
  try {
    const created = await postWithRetry('/incomes', body)
    setCollection('incomes', [created, ...db.get('incomes').filter((e) => e.id !== created.id)])
    return created
  } finally {
    endMutate(['incomes'])
    refresh('incomes')
  }
}

export async function updateIncome(income, patch) {
  beginMutate(['incomes'])
  try {
    const updated = await api.patch('/incomes/' + income.id, patch)
    setCollection('incomes', db.get('incomes').map((e) => (e.id === updated.id ? updated : e)))
    return updated
  } finally {
    endMutate(['incomes'])
    refresh('incomes')
  }
}

export async function removeIncome(income) {
  beginMutate(['incomes'])
  try {
    await api.del('/incomes/' + income.id)
    setCollection('incomes', db.get('incomes').filter((e) => e.id !== income.id))
  } finally {
    endMutate(['incomes'])
    refresh('incomes')
  }
}

// ── Наличные в смене: внести размен, изъять выручку ──
// Ответа сервера ждём: деньги в ящике — не продажа, покупатель не стоит, а знать
// наверняка, что запись легла, важнее полсекунды. Ключ повтора — на случай обрыва
export async function cashMove({ kind, amount, note, shiftId }) {
  beginMutate(['cashMoves', 'shifts'])
  try {
    const move = await postWithRetry('/shifts/cash', {
      kind,
      amount: Math.round(Number(amount) * 100) / 100,
      note: (note || '').trim(),
      ...(shiftId ? { shiftId } : {}),
      clientId: repeatKey(),
    })
    setCollection('cashMoves', [move, ...db.get('cashMoves').filter((m) => m.id !== move.id)])
    return move
  } finally {
    endMutate(['cashMoves', 'shifts'])
    refresh('cashMoves', 'shifts')
  }
}

export async function removeCashMove(id) {
  beginMutate(['cashMoves', 'shifts'])
  try {
    await api.del('/cash-moves/' + id)
    setCollection('cashMoves', db.get('cashMoves').filter((m) => m.id !== id))
  } finally {
    endMutate(['cashMoves', 'shifts'])
    refresh('cashMoves', 'shifts')
  }
}

// ── Оплата поставщику ──
// Долг поставщика уменьшается на сервере; из кассы — ещё и наличные в смене
export async function paySupplier(id, { amount, note, fromCash, shiftId }) {
  beginMutate(['suppliers', 'supplierPayments', 'shifts'])
  try {
    const payment = await postWithRetry(`/suppliers/${realId(id)}/pay`, {
      amount: Math.round(Number(amount) * 100) / 100,
      note: (note || '').trim(),
      clientId: repeatKey(),
      ...(fromCash ? { fromCash: true, ...(shiftId ? { shiftId } : {}) } : {}),
    })
    setCollection('supplierPayments', [payment, ...db.get('supplierPayments').filter((p) => p.id !== payment.id)])
    setCollection('suppliers', db.get('suppliers').map((s) => (s.id === payment.supplierId ? { ...s, debt: Math.max(0, (Number(s.debt) || 0) - Number(payment.amount)) } : s)))
    return payment
  } finally {
    endMutate(['suppliers', 'supplierPayments', 'shifts'])
    refresh('suppliers', 'supplierPayments', 'shifts')
  }
}

export async function removeSupplierPayment(id) {
  beginMutate(['suppliers', 'supplierPayments', 'shifts'])
  try {
    await api.del('/supplier-payments/' + id)
    setCollection('supplierPayments', db.get('supplierPayments').filter((p) => p.id !== id))
  } finally {
    endMutate(['suppliers', 'supplierPayments', 'shifts'])
    refresh('suppliers', 'supplierPayments', 'shifts')
  }
}

// Товары ниже минимума — для авто-заявки (синхронно из кэша).
// Считаем ГОДНЫЙ остаток: просроченные упаковки заказ не отменяют, их всё равно
// придётся списать. И считаем в штуках — вскрытая упаковка тоже товар, из-за неё
// заявка предлагала заказать то, что ещё лежит на полке.
export function lowStockProducts() {
  return db
    .get('products')
    .filter((p) => sellableUnits(p) <= p.minStock * uppOf(p))
    .map((p) => {
      const packs = Math.floor(sellableUnits(p) / uppOf(p))
      return { ...p, need: Math.max(p.minStock * 2 - packs, p.minStock) }
    })
}
