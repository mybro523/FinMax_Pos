// ── Отчёты: продажи, закупки у поставщиков, сверка с поставщиками, зарплата ──
//
// Все расчёты здесь — без браузера и без запросов: страница даёт списки (продажи,
// приходы, оплаты), а получает готовые строки и итоги. Так одни и те же числа видны
// на экране, в Excel и на печати, и каждое проверяется тестом.
//
// Деньги считаем до дирама: копейки, расползшиеся по строкам, в итоге должны
// сходиться ровно с суммой документа.
import { uppOf, lineNet, lineCost, lineUnits, isVesovoy, kgText, edinica, KG, opensPack, packLabel, pieceLabel, pieceAmount } from './units.js'
import { isOtmena } from './otmena.js'
import { tovarPodhodit } from './poisk.js'
import { strokaVUsd } from './valyuta.js'

const num = (v) => Number(v) || 0
// До дирама, половина — от нуля. 8,325 в двоичной арифметике хранится как
// 8,32499…, поэтому сначала отбрасываем этот хвост (12 значащих цифр), потом округляем
const kop = (x) => (Math.sign(x) * Math.round(Number((Math.abs(x) * 100).toPrecision(12)))) / 100 || 0
const ts = (d) => (d instanceof Date ? d.getTime() : new Date(d).getTime())
// Попадает ли момент в период [from, to). Пустой конец — без ограничения
export const vPeriode = (date, from, to) => {
  const t = ts(date)
  if (Number.isNaN(t)) return false
  if (from && t < ts(from)) return false
  if (to && t >= ts(to)) return false
  return true
}

// Сколько единиц товара в штуках (у дробного — в тысячных) — текстом в его единице:
// «12 уп + 3 шт», «2,5 л», «40 рулон», у весового в мешке — «2 уп + 10 кг» (1.5.12)
export function qtyText(units, product, t = (s) => s) {
  const u = Math.max(0, Math.round(num(units)))
  const p = product || {}
  if (isVesovoy(p) && !opensPack(p)) return `${kgText(u)} ${t(edinica(p))}`
  const upp = uppOf(p)
  if (upp <= 1) return `${u} ${t(edinica(p))}`
  const packs = Math.floor(u / upp)
  const loose = u % upp
  return [packs ? `${packs} ${t(packLabel(p))}` : '', loose ? `${pieceAmount(loose, p)} ${t(pieceLabel(p))}` : ''].filter(Boolean).join(' + ') || `0 ${t(packLabel(p))}`
}

// Упаковка строки прихода или возврата поставщику: снимком строки (1.5.12) — упаковку
// товара могли сменить позже; у прежних строк — по карточке, а у удалённого товара — по
// граммам видно, что он был весовым
const lineUpp = (it, product) => num(it.unitsPerPack) || (product ? uppOf(product) : num(it.pieces) > 0 ? KG : 1)

// ── Продажи по товарам ──
// Сколько продано каждого товара, выручка (после скидок), себестоимость и прибыль.
// Строки — от самого прибыльного по выручке
export function prodazhiPoTovaram({ sales, products, from, to, t = (s) => s }) {
  const byId = new Map((products || []).map((p) => [p.id, p]))
  const rows = new Map()
  for (const s of sales || []) {
    if (!vPeriode(s.date, from, to)) continue
    // ── Товар продан по доллару (1.8.37) ──
    // Выручка отчёта — в сомони: долларовая строка переводится по курсу СВОЕГО чека
    // (складывать доллары с сомони нельзя, а выдумывать средний курс незачем).
    // Сколько из этого продано по доллару, строка несёт отдельно — revenueUsd
    const kurs = num(s.rate)
    for (const i of s.items || []) {
      const key = i.productId || 'name:' + i.name
      const r = rows.get(key) || { key, productId: i.productId || null, name: i.name, category: '', units: 0, revenue: 0, revenueUsd: 0, cost: 0, lines: 0 }
      const net = lineNet(i)
      r.units += lineUnits(i)
      r.revenue += strokaVUsd(i) ? net * kurs : net
      r.revenueUsd += strokaVUsd(i) ? net : 0
      // Себестоимость всегда в сомони: товар куплен за сомони
      r.cost += lineCost(i)
      r.lines += 1
      rows.set(key, r)
    }
  }
  const list = [...rows.values()].map((r) => {
    const p = byId.get(r.productId)
    // Единица — по карточке; у удалённого товара — по снимку в чеке
    const like = p || { unitsPerPack: 1, unit: 'шт' }
    const revenue = kop(r.revenue)
    const cost = kop(r.cost)
    const profit = kop(revenue - cost)
    return {
      ...r,
      name: p?.name || r.name,
      // Штрихкод — для поиска по нему (у удалённого товара его уже не узнать)
      barcode: p?.barcode || '',
      category: p?.category || '',
      qty: qtyText(r.units, like, t),
      revenue,
      // Сколько из выручки получено по доллару — в долларах (1.8.37)
      revenueUsd: kop(r.revenueUsd),
      cost,
      profit,
      margin: revenue > 0 ? Math.round((profit / revenue) * 1000) / 10 : 0,
    }
  })
  list.sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name, 'ru'))
  const itogo = list.reduce(
    (a, r) => ({ revenue: a.revenue + r.revenue, revenueUsd: a.revenueUsd + r.revenueUsd, cost: a.cost + r.cost, profit: a.profit + r.profit }),
    { revenue: 0, revenueUsd: 0, cost: 0, profit: 0 },
  )
  return { rows: list, itogo: { revenue: kop(itogo.revenue), revenueUsd: kop(itogo.revenueUsd), cost: kop(itogo.cost), profit: kop(itogo.profit), positions: list.length } }
}

// ── Все продажи построчно ──
// Каждая позиция чека: когда, какой чек, кто продал, что, сколько, скидка, сумма, оплата
export function vseProdazhi({ sales, products, from, to, t = (s) => s }) {
  const byId = new Map((products || []).map((p) => [p.id, p]))
  const rows = []
  for (const s of sales || []) {
    if (!vPeriode(s.date, from, to)) continue
    for (const i of s.items || []) {
      // Удалённый товар: единица — снимком строки чека (1.5.12), у прежних строк — догадкой
      const p = byId.get(i.productId) || { unitsPerPack: uppOf(i), unit: uppOf(i) === KG && !String(i.unit || '').trim() ? 'кг' : edinica(i) }
      rows.push({
        saleId: s.id,
        productId: i.productId || null,
        barcode: byId.get(i.productId)?.barcode || '',
        date: s.date,
        cashier: s.user?.name || '',
        userId: s.userId || s.user?.id || null,
        payment: s.payment || 'cash',
        payVia: s.payVia || '',
        name: i.name,
        qty: qtyText(lineUnits(i), { ...p, unitsPerPack: uppOf(i) }, t),
        // Валюта строки (1.8.37): у долларовой цена, скидка и сумма — в долларах
        currency: strokaVUsd(i) ? 'usd' : '',
        price: num(i.price),
        discount: kop(Math.max(0, num(i.discount))),
        sum: kop(lineNet(i)),
      })
    }
  }
  rows.sort((a, b) => ts(b.date) - ts(a.date))
  // Итог — двумя валютами: долларовые строки своей суммой (1.8.37)
  const itogo = rows.reduce(
    (a, r) => (r.currency === 'usd'
      ? { ...a, sumUsd: a.sumUsd + r.sum, discountUsd: a.discountUsd + r.discount }
      : { ...a, sum: a.sum + r.sum, discount: a.discount + r.discount }),
    { sum: 0, discount: 0, sumUsd: 0, discountUsd: 0 },
  )
  return {
    rows,
    itogo: {
      sum: kop(itogo.sum),
      discount: kop(itogo.discount),
      sumUsd: kop(itogo.sumUsd),
      discountUsd: kop(itogo.discountUsd),
      lines: rows.length,
      cheki: new Set(rows.map((r) => r.saleId)).size,
    },
  }
}

// ── Чеки за период ──
// Один чек — одна строка: когда, кто продал, как оплатили, клиент, сколько позиций,
// скидка и сумма. Чек, отменённый кнопкой «Отмена» в кассе, остаётся в списке с
// отметкой, но в итоги не входит: продажи не было. У чеков с обычным возвратом — сколько
// вернули (возвраты нужны и после конца периода: вернуть могут и через неделю)
export function spisokChekov({ sales, returns = [], from, to }) {
  const poCheku = new Map()
  for (const r of returns || []) {
    if (!r || !r.saleId) continue
    const list = poCheku.get(r.saleId) || []
    list.push(r)
    poCheku.set(r.saleId, list)
  }
  const rows = []
  for (const s of sales || []) {
    if (!s || !Array.isArray(s.items) || !vPeriode(s.date, from, to)) continue
    const vozvraty = poCheku.get(s.id) || []
    const otmena = vozvraty.find(isOtmena) || null
    rows.push({
      id: s.id,
      date: s.date,
      cashier: s.user?.name || '',
      payment: s.payment || 'cash',
      payVia: s.payVia || '',
      customer: s.customer?.name || '',
      positions: s.items.length,
      // Скидка — сомониевая, долларовая считается отдельно (1.8.37)
      discount: kop(s.items.reduce((a, i) => a + (strokaVUsd(i) ? 0 : Math.max(0, num(i.discount))), 0)),
      discountUsd: kop(s.items.reduce((a, i) => a + (strokaVUsd(i) ? Math.max(0, num(i.discount)) : 0), 0)),
      total: kop(num(s.total)),
      // Долларовая часть чека и курс, по которому её взяли
      totalUsd: kop(num(s.totalUsd)),
      rate: num(s.rate) || 0,
      paymentUsd: s.paymentUsd || '',
      otmena,
      vozvrat: kop(vozvraty.filter((r) => !isOtmena(r)).reduce((a, r) => a + num(r.total), 0)),
      vozvraty,
      sale: s,
    })
  }
  rows.sort((a, b) => ts(b.date) - ts(a.date))
  const zhivye = rows.filter((r) => !r.otmena)
  return {
    rows,
    itogo: {
      cheki: zhivye.length,
      sum: kop(zhivye.reduce((a, r) => a + r.total, 0)),
      // Долларовая часть чеков — своим итогом (1.8.37)
      sumUsd: kop(zhivye.reduce((a, r) => a + r.totalUsd, 0)),
      otmeneno: rows.length - zhivye.length,
    },
  }
}

// ── Вид чека — для отбора во вкладке «Чеки» (1.7.2) ──
// Отменённый (кнопкой «Отмена» в кассе), с возвратом (вернули часть или всё обычным
// возвратом), без возвратов. Скидка — отдельный признак: чек со скидкой бывает любым из трёх
export const VIDY_CHEKOV = [
  { key: '', label: 'Все чеки' },
  { key: 'chistye', label: 'Без возвратов' },
  { key: 'vozvrat', label: 'С возвратом' },
  { key: 'otmena', label: 'Отменённые' },
  { key: 'skidka', label: 'Со скидкой' },
]
export function chekVida(row, vid) {
  if (!vid) return true
  if (vid === 'otmena') return !!row?.otmena
  if (vid === 'vozvrat') return !row?.otmena && num(row?.vozvrat) > 0
  if (vid === 'chistye') return !row?.otmena && !(num(row?.vozvrat) > 0)
  if (vid === 'skidka') return num(row?.discount) > 0
  return true
}

// Чек подходит под поиск: номер чека (с чёрточкой или без), товар — название или
// штрихкод (barcodes: id товара → штрихкод), клиент или кассир. Пустой запрос — подходит
export function chekPodhodit(z, row, nomer, barcodes) {
  if (!z) return true
  const n = String(nomer || '').toLowerCase()
  const plain = z.text.replace(/[\s-]/g, '')
  if (n.includes(z.text) || (plain && n.replace(/-/g, '').includes(plain))) return true
  if (String(row?.customer || '').toLowerCase().includes(z.text) || String(row?.cashier || '').toLowerCase().includes(z.text)) return true
  return (row?.sale?.items || []).some((i) => tovarPodhodit(z, i.name, barcodes?.get(i.productId)))
}

// Оплата прихода из ящика кассы записывается оплатой поставщику с ключом
// «<приход>:pay». Это не погашение долга, а оплата самого прихода: она уже видна
// как «оплачено» в его строках, и второй раз её считать нельзя
export const oplataPrihoda = (p) => typeof p?.clientId === 'string' && p.clientId.endsWith(':pay')

// Сумма строки прихода: цена за упаковку (за килограмм) × сколько пришло
function arrivalLineSum(it, product) {
  return num(it.cost) * (num(it.qty) + num(it.pieces) / lineUpp(it, product))
}

// ── Закупки и оплаты поставщикам — одной таблицей по датам ──
// Строка закупки: что купили, сколько, почём, на какую сумму и сколько из неё
// оплачено сразу и сколько ушло в долг. Оплата и долг прихода делятся между его
// строками пропорционально сумме, остаток округления — последней строке: так
// итоги колонок сходятся с приходом до дирама. Строка оплаты — погашение долга.
export function zakupkiIOplaty({ arrivals, supplierPayments, supplierReturns = [], products, from, to, supplierId = '', t = (s) => s }) {
  const byId = new Map((products || []).map((p) => [p.id, p]))
  const rows = []
  for (const a of arrivals || []) {
    if (!vPeriode(a.date, from, to)) continue
    if (supplierId && a.supplierId !== supplierId) continue
    const items = a.items || []
    const sums = items.map((it) => kop(arrivalLineSum(it, byId.get(it.productId))))
    const total = kop(sums.reduce((s, x) => s + x, 0))
    const debtAll = kop(Math.min(Math.max(0, num(a.debt)), total))
    let debtLeft = debtAll
    items.forEach((it, n) => {
      const last = n === items.length - 1
      const debt = last ? kop(debtLeft) : total > 0 ? kop((debtAll * sums[n]) / total) : 0
      debtLeft = kop(debtLeft - debt)
      const p = byId.get(it.productId)
      const units = num(it.qty) * lineUpp(it, p) + num(it.pieces)
      rows.push({
        kind: 'buy',
        id: `${a.id}:${n}`,
        arrivalId: a.id,
        date: a.date,
        supplierId: a.supplierId || null,
        supplier: a.supplier && a.supplier !== '—' ? a.supplier : '',
        name: it.name,
        productId: it.productId || null,
        barcode: p?.barcode || '',
        qty: qtyText(units, p || { unitsPerPack: num(it.pieces) > 0 ? KG : 1, unit: num(it.pieces) > 0 ? 'кг' : 'шт' }, t),
        price: num(it.cost),
        sum: sums[n],
        paid: kop(sums[n] - debt),
        debt,
        user: a.user?.name || '',
      })
    })
  }
  // Возврат поставщику — строками со знаком минус: закупка уменьшилась. В счёт долга —
  // уменьшился долг; деньгами (в кассу, наличными, на карту) — уменьшилось оплаченное
  for (const r of supplierReturns || []) {
    if (!vPeriode(r.date, from, to)) continue
    if (supplierId && r.supplierId !== supplierId) continue
    const vDolg = r.refund === 'debt'
    ;(r.items || []).forEach((it, n) => {
      const p = byId.get(it.productId)
      const like = p || { unitsPerPack: num(it.pieces) > 0 ? KG : 1, unit: num(it.pieces) > 0 ? 'кг' : 'шт' }
      const units = num(it.qty) * lineUpp(it, p) + num(it.pieces)
      const sum = kop(num(it.price) * (units / lineUpp(it, p)))
      rows.push({
        kind: 'ret',
        id: `ret:${r.id}:${n}`,
        date: r.date,
        supplierId: r.supplierId || null,
        supplier: r.supplier && r.supplier !== '—' ? r.supplier : '',
        name: `${t('Возврат')}: ${it.name}`,
        productId: it.productId || null,
        barcode: p?.barcode || '',
        qty: qtyText(units, like, t),
        price: num(it.price),
        sum: -sum,
        paid: vDolg ? 0 : -sum,
        debt: vDolg ? -sum : 0,
        user: r.user?.name || '',
      })
    })
  }
  for (const p of supplierPayments || []) {
    if (oplataPrihoda(p)) continue
    if (!vPeriode(p.date, from, to)) continue
    if (supplierId && p.supplierId !== supplierId) continue
    const amount = kop(num(p.amount))
    rows.push({
      kind: 'pay',
      id: 'pay:' + p.id,
      date: p.date,
      supplierId: p.supplierId,
      supplier: p.supplier?.name || '',
      name: p.note ? `${t('Оплата долга')} · ${p.note}` : t('Оплата долга'),
      fromCash: !!p.fromCash,
      qty: '',
      price: 0,
      sum: 0,
      paid: amount,
      debt: -amount,
      user: p.user?.name || '',
    })
  }
  rows.sort((x, y) => ts(y.date) - ts(x.date) || (x.kind === y.kind ? 0 : x.kind === 'pay' ? -1 : 1))
  const itogo = rows.reduce((s, r) => ({ sum: s.sum + r.sum, paid: s.paid + r.paid, debt: s.debt + r.debt }), { sum: 0, paid: 0, debt: 0 })
  return { rows, itogo: { sum: kop(itogo.sum), paid: kop(itogo.paid), debt: kop(itogo.debt) } }
}

// ── Сверка с поставщиками за период ──
// По каждому: долг на начало, закуплено, оплачено, долг на конец.
// Долг на конец периода считаем от нынешнего долга назад: вычитаем всё, что
// добавилось в долг после конца периода, и возвращаем оплаты, сделанные после.
// Поэтому списки приходов и оплат нужны от начала периода до сегодняшнего дня.
// Сходится всегда: конец = начало + закуплено − оплачено.
export function sverkaPostavshikov({ suppliers, arrivals, supplierPayments, supplierReturns = [], from, to }) {
  const rows = new Map()
  const row = (id, name, debtNow) => {
    if (!rows.has(id)) rows.set(id, { supplierId: id, name, debtNow: num(debtNow), zakupleno: 0, vozvrat: 0, oplacheno: 0, vDolg: 0, oplatyDolga: 0, vozvratDolga: 0, posle: 0 })
    return rows.get(id)
  }
  for (const s of suppliers || []) row(s.id, s.name, s.debt)
  const afterTo = (d) => to && ts(d) >= ts(to)
  for (const a of arrivals || []) {
    if (from && ts(a.date) < ts(from)) continue
    const id = a.supplierId || ''
    const r = row(id, id ? a.supplier : '', 0)
    const debt = Math.max(0, num(a.debt))
    if (afterTo(a.date)) {
      r.posle -= debt // долг, добавившийся после периода, на конец периода ещё не числился
      continue
    }
    r.zakupleno += num(a.total)
    r.oplacheno += num(a.total) - debt
    r.vDolg += debt
  }
  for (const p of supplierPayments || []) {
    if (oplataPrihoda(p)) continue
    if (from && ts(p.date) < ts(from)) continue
    const r = row(p.supplierId, p.supplier?.name || '', 0)
    if (afterTo(p.date)) {
      r.posle += num(p.amount) // оплаченное после периода в конце периода ещё было долгом
      continue
    }
    r.oplacheno += num(p.amount)
    r.oplatyDolga += num(p.amount)
  }
  // Возврат поставщику: возвращённое — отдельной колонкой. В счёт долга — долг
  // уменьшился (как оплатой); деньгами — долг не менялся, зато оплаченное уменьшилось:
  // поставщик отдал деньги назад. Так сходится конец = начало + закуплено − возвращено − оплачено
  for (const r of supplierReturns || []) {
    if (from && ts(r.date) < ts(from)) continue
    const id = r.supplierId || ''
    const row_ = row(id, id ? r.supplier : '', 0)
    const sum = num(r.total)
    const vDolg = r.refund === 'debt'
    if (afterTo(r.date)) {
      if (vDolg) row_.posle += sum // уменьшил долг уже после периода — в конце периода долг был больше
      continue
    }
    row_.vozvrat += sum
    if (vDolg) row_.vozvratDolga += sum
    else row_.oplacheno -= sum
  }
  const list = [...rows.values()]
    .map((r) => {
      // У прихода без поставщика долга нет: «должны» некому
      const konec = r.supplierId ? kop(r.debtNow + r.posle) : 0
      const nachalo = r.supplierId ? kop(konec - r.vDolg + r.oplatyDolga + r.vozvratDolga) : 0
      return {
        supplierId: r.supplierId,
        name: r.name,
        nachalo,
        zakupleno: kop(r.zakupleno),
        vozvrat: kop(r.vozvrat),
        oplacheno: kop(r.oplacheno),
        konec,
      }
    })
    // Поставщик без движения и без долга в отчёте только мешает
    .filter((r) => r.nachalo || r.zakupleno || r.vozvrat || r.oplacheno || r.konec)
  list.sort((a, b) => (a.supplierId ? 0 : 1) - (b.supplierId ? 0 : 1) || b.konec - a.konec || a.name.localeCompare(b.name, 'ru'))
  const sum = (k) => kop(list.reduce((s, r) => s + r[k], 0))
  return { rows: list, itogo: { nachalo: sum('nachalo'), zakupleno: sum('zakupleno'), vozvrat: sum('vozvrat'), oplacheno: sum('oplacheno'), konec: sum('konec') } }
}

// ── Зарплата ──
// Продажи сотрудника за период — сумма его чеков после скидок
export function prodazhiSotrudnika(sales, userId, from, to) {
  if (!userId) return 0
  return kop((sales || []).filter((s) => (s.userId || s.user?.id) === userId && vPeriode(s.date, from, to)).reduce((a, s) => a + num(s.total), 0))
}

// ── Сколько сотрудник изготовил за период (1.8.42) ──
// Выпуски — это и приход своего товара: торт оприходовали, сырьё списалось (1.8.36).
// units у выпуска — базовые единицы: у штучного товара это штуки, у весового (кг, л) —
// граммы и миллилитры. Бонус платят за целую единицу — за штуку торта и за килограмм
// теста, поэтому у весового граммы переводим в его единицу. Товара в списке нет (удалили
// или список ещё не пришёл) — считаем как записано, штуками
export function vypuskSotrudnika(productions, userId, from, to, byId) {
  if (!userId) return 0
  let n = 0
  for (const v of productions || []) {
    if ((v.userId || v.user?.id) !== userId) continue
    if (!vPeriode(v.date, from, to)) continue
    const p = byId instanceof Map ? byId.get(v.productId) : null
    const units = Math.max(0, num(v.units))
    n += isVesovoy(p) ? units / 1000 : units
  }
  // Дробные килограммы оставляем: 1,5 кг теста — это полтора раза по ставке
  return kop(n)
}

// К выдаче: оклад + бонус от продаж (процент) + бонус за изготовление (сумма за штуку).
// Два бонуса рядом, а не вместо друг друга: кондитер и печёт, и продаёт (1.8.42).
// Всё до дирама
export function zarplataKVydache({ salary, bonusPercent, salesSum, bonusMade, madeUnits, salaryProd }) {
  const bonus = kop((Math.max(0, num(salesSum)) * Math.max(0, num(bonusPercent))) / 100)
  const bonusVypusk = kop(Math.max(0, num(madeUnits)) * Math.max(0, num(bonusMade)))
  // Оклад за производство (1.8.47): у цеха своя пара «оклад + бонус», как у торговли.
  // Пекарь получает её одну, продавец — торговую, а кто делает и то и другое — обе
  const oklad = kop(Math.max(0, num(salary)))
  const okladProizv = kop(Math.max(0, num(salaryProd)))
  return {
    salary: oklad,
    bonus,
    salaryProd: okladProizv,
    bonusVypusk,
    total: kop(oklad + bonus + okladProizv + bonusVypusk),
  }
}

// Месяц по таджикскому времени: начало и конец как моменты. key — «2026-10»
export function mesyac(key) {
  const [y, m] = String(key).split('-').map(Number)
  const from = new Date(Date.UTC(y, m - 1, 1) - 5 * 3600000)
  const to = new Date(Date.UTC(y, m, 1) - 5 * 3600000)
  return { from, to }
}

// Последние n месяцев от месяца now (таджикское время), от нынешнего назад
export function poslednieMesyacy(n, now = new Date()) {
  const tj = new Date(ts(now) + 5 * 3600000)
  let y = tj.getUTCFullYear()
  let m = tj.getUTCMonth() + 1
  const out = []
  for (let i = 0; i < n; i++) {
    out.push(`${y}-${String(m).padStart(2, '0')}`)
    m -= 1
    if (m === 0) {
      m = 12
      y -= 1
    }
  }
  return out
}

// ── Зарплата частями ──
// Зарплату выдают частями: аванс, потом остаток, бывает и в следующем месяце. За какой
// месяц выдача, записано в самом расходе («2026-10»). У выдач, внесённых раньше, чем
// месяц стали записывать, месяцем считается месяц самой выдачи (по Душанбе)
const MESYAC = /^[0-9]{4}-(0[1-9]|1[0-2])$/
export function mesyacKluch(d) {
  const tj = new Date(ts(d) + 5 * 3600000)
  return `${tj.getUTCFullYear()}-${String(tj.getUTCMonth() + 1).padStart(2, '0')}`
}
export const mesyacZarplaty = (e) => (MESYAC.test(String(e?.salaryMonth || '')) ? e.salaryMonth : mesyacKluch(e?.date))

// Выдачи зарплаты сотруднику за месяц, старые сверху. krome — выдача, которую сейчас
// правят: её саму в «уже выдано» не считаем
export function vydachiZaMesyac(expenses, employeeId, month, krome) {
  if (!employeeId) return []
  return (expenses || [])
    .filter((e) => e && e.employeeId === employeeId && (krome == null || e.id !== krome) && mesyacZarplaty(e) === month)
    .sort((a, b) => ts(a.date) - ts(b.date))
}
export const vydanoZaMesyac = (expenses, employeeId, month, krome) =>
  kop(vydachiZaMesyac(expenses, employeeId, month, krome).reduce((a, e) => a + num(e.amount), 0))

// ── Месяц зарплаты сотрудника ──
// Месяц зарплаты бывает не календарным: в карточке сотрудника записано, с какого
// числа он начинается (1–28). При 10 бонус «за октябрь» — по продажам с 10 октября
// по 9 ноября включительно; при 1 — обычный месяц. Дни — ключами «ГГГГ-ММ-ДД»
const dd2 = (n) => String(n).padStart(2, '0')
const dneyVMesyace = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate()
export function periodZarplaty(month, salaryDay = 1) {
  const [y, m] = String(month).split('-').map(Number)
  const d = Math.min(28, Math.max(1, Math.trunc(Number(salaryDay) || 1)))
  const from = `${y}-${dd2(m)}-${dd2(d)}`
  if (d === 1) return { from, to: `${y}-${dd2(m)}-${dd2(dneyVMesyace(y, m))}` }
  const ny = m === 12 ? y + 1 : y
  const nm = m === 12 ? 1 : m + 1
  return { from, to: `${ny}-${dd2(nm)}-${dd2(d - 1)}` }
}
// Дни «с» и «по» включительно (по Душанбе) → моменты [from, to) для vPeriode
export function dniKMomentam(fromKey, toKey) {
  const at = (k, plus) => {
    const [y, m, d] = String(k).split('-').map(Number)
    return new Date(Date.UTC(y, m - 1, d + plus) - 5 * 3600000)
  }
  return { from: at(fromKey, 0), to: at(toKey, 1) }
}
// Период верный: обе даты «ГГГГ-ММ-ДД» и «с» не позже «по»
const DEN = /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/
export const periodVeren = (p) => !!p && DEN.test(String(p.from || '')) && DEN.test(String(p.to || '')) && p.from <= p.to
// «2026-10-10» → «10.10.2026» (short — «10.10»)
export const denText = (k, short = false) => (DEN.test(String(k || '')) ? `${k.slice(8, 10)}.${k.slice(5, 7)}${short ? '' : '.' + k.slice(0, 4)}` : '')

// Начислено и выдано → сколько осталось выдать или сколько выдано сверх начисленного
export function ostatokZarplaty(nachisleno, vydano) {
  const raznica = kop(num(nachisleno) - num(vydano))
  return { ostalos: Math.max(0, raznica), pereplata: Math.max(0, kop(-raznica)) }
}
