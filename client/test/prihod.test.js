// Расчёты нового прихода: скидка поставщика, «упаковки + штуки», итоги панели и
// строка для отправки. Запуск: npm test (в папке client)
import test from 'node:test'
import assert from 'node:assert/strict'
import { rateNum, usdToTjs, tjsToUsd, discCost, discPct, lineFromProduct, lineUnits, linePacks, lineTotal, lineBase, lineRetail, summary, qtyText, packText, lineProblem, toItem, piecePrice, lastSupplierCost, retLineFromProduct, retLineSum, retSummary, retProblem, toRetItem } from '../src/lib/prihod.js'

const par = { id: 'par', name: 'Парацетамол', barcode: '4870001', category: 'Таблетки', unit: 'уп', unitsPerPack: 20, cost: 120, price: 150 }
const voda = { id: 'voda', name: 'Вода', barcode: '4870002', unit: 'шт', unitsPerPack: 1, cost: 4, price: 6 }
const sahar = { id: 'sahar', name: 'Сахар', barcode: '2000001', unit: 'кг', unitsPerPack: 1000, cost: 10, price: 12 }
const line = (p, over = {}) => ({ ...lineFromProduct(p), ...over })

test('скидка поставщика: цена со скидкой без округления до дирам, процент — от 0 до 100', () => {
  assert.equal(discCost(120, 15), 102)
  assert.equal(discCost('10', '0'), 10)
  assert.equal(discCost(10, ''), 10)
  // 33,333 со скидкой — не до дирама: сумма строки должна сойтись с накладной
  assert.equal(discCost(9.99, 7), 9.2907)
  assert.equal(discCost(100, 100), 0)
  assert.equal(discCost(100, 150), 0, 'больше 100% не бывает')
  assert.equal(discCost(100, -5), 100, 'отрицательной скидки не бывает')
  assert.equal(discCost('12,5', '10'), 11.25, 'запятая — как точка')
  assert.equal(discPct('12.345'), 12.35)
})

test('строка из карточки: цена поставщика — нынешняя закупочная, цена продажи — нынешняя', () => {
  const l = lineFromProduct(par)
  assert.deepEqual([l.qty, l.base, l.price, l.price0, l.disc, l.div, l.ves], ['1', '120', '150', 150, '', true, false])
  assert.equal(lineFromProduct(par, { disc: 5 }).disc, '5', 'скидка «на все товары» ставится и новой строке')
  assert.equal(lineFromProduct(voda).div, false, 'неделимую упаковку принимают целыми')
  assert.equal(lineFromProduct(sahar).ves, true)
})

test('«2 уп + 5 шт»: штуки сверх упаковок оплачиваются долей упаковки', () => {
  const l = line(par, { qty: '2', pieces: '5', disc: '15' })
  assert.equal(lineUnits(l), 45)
  assert.equal(linePacks(l), 2.25)
  // 2,25 × 120 = 270 до скидки; 2,25 × 102 = 229,50 со скидкой; 2,25 × 150 = 337,50 в рознице
  assert.equal(lineBase(l), 270)
  assert.equal(lineTotal(l), 229.5)
  assert.equal(lineRetail(l), 337.5)
  assert.equal(qtyText(l), '2 уп + 5 шт')
  assert.equal(qtyText({ ...l, qty: '0' }), '5 шт')
  assert.equal(qtyText({ ...l, pieces: '' }), '2 уп')
  // «1 уп + 25 шт» по 20 в пачке — это 2 уп + 5 шт
  assert.equal(qtyText({ ...l, qty: '1', pieces: '25' }), '2 уп + 5 шт')
  assert.equal(packText(l), '20 шт')
  assert.equal(piecePrice(l), 7.5)
  // У неделимой штуки сверх упаковок не считаются
  assert.equal(lineUnits(line(voda, { qty: '3', pieces: '9' })), 3)
  assert.equal(qtyText(line(voda, { qty: '3' })), '3 шт')
})

test('весовой: килограммы с дробью, цена за килограмм', () => {
  const l = line(sahar, { qty: '12,35', base: '8' })
  assert.equal(lineUnits(l), 12350)
  assert.equal(lineTotal(l), 98.8)
  assert.equal(qtyText(l), '12,35 кг')
  assert.equal(packText(l), 'кг')
})

test('итоги панели: сумма, скидка, итого, ожидаемые наценка и выручка', () => {
  const lines = [
    line(par, { qty: '2', pieces: '5', disc: '15' }), // 270 → 229,50, розница 337,50
    line(voda, { qty: '10' }), // 40, розница 60
  ]
  const s = summary(lines)
  assert.equal(s.count, 2)
  assert.equal(s.packs, 12.25)
  assert.equal(s.base, 310)
  assert.equal(s.total, 269.5)
  assert.equal(s.discount, 40.5)
  assert.equal(s.discountPct, 13.06)
  assert.equal(s.retail, 397.5)
  assert.equal(s.markup, 128)
  // Наценка — к закупу со скидкой: 128 / 269,5 = 47,50%
  assert.equal(s.markupPct, 47.5)
  assert.deepEqual(summary([]), { count: 0, packs: 0, base: 0, total: 0, retail: 0, discount: 0, discountPct: 0, markup: 0, markupPct: 0 })
})

test('проверка строки: количество, цена поставщика, скидка', () => {
  assert.equal(lineProblem(line(par)), '')
  assert.equal(lineProblem(line(par, { qty: '0', pieces: '' })), 'укажите количество')
  assert.equal(lineProblem(line(par, { qty: '0', pieces: '3' })), '', 'три штуки без целой упаковки — тоже приход')
  assert.equal(lineProblem(line(sahar, { qty: '0' })), 'укажите вес')
  assert.equal(lineProblem(line(par, { base: '' })), 'укажите цену поставщика')
  assert.equal(lineProblem(line(par, { base: '0' })), '', 'подарок поставщика — закупочная ноль, это можно')
  assert.equal(lineProblem(line(par, { disc: '120' })), 'скидка — от 0 до 100%')
})

test('строка для отправки: цена со скидкой, процент, штуки переложены в упаковки, цена продажи — только изменённая', () => {
  const l = line(par, { qty: '1', pieces: '25', disc: '15', expiryDate: '2028-01-31' })
  // Упаковка строки уходит всегда (1.5.12): так сервер прочтёт qty и pieces
  assert.deepEqual(toItem(l), { productId: 'par', name: 'Парацетамол', qty: 2, pieces: 5, unitsPerPack: 20, cost: 102, discount: 15, expiryDate: '2028-01-31' })
  assert.equal(toItem({ ...l, price: '160' }).price, 160)
  assert.equal(toItem({ ...l, price: '150' }).price, undefined, 'цену не меняли — не шлём')
  assert.deepEqual(
    toItem(line(sahar, { qty: '12,35', base: '8' })),
    { productId: 'sahar', name: 'Сахар', qty: 12, pieces: 350, unitsPerPack: 1000, cost: 8, discount: 0, expiryDate: '' },
  )
})

// ── Возврат поставщику ──
const arrivals = [
  // свежие первыми
  { supplierId: 'sup-b', items: [{ productId: 'par', cost: 99 }] },
  { supplierId: 'sup-a', items: [{ productId: 'voda', cost: 3.5 }, { productId: 'par', cost: 102 }] },
  { supplierId: 'sup-a', items: [{ productId: 'par', cost: 110 }] },
]

test('цена возврата — по последнему приходу от этого поставщика, иначе закупочная', () => {
  assert.equal(lastSupplierCost(arrivals, 'sup-a', 'par'), 102, 'берётся самый свежий приход именно этого поставщика')
  assert.equal(lastSupplierCost(arrivals, 'sup-b', 'par'), 99)
  assert.equal(lastSupplierCost(arrivals, 'sup-c', 'par'), null)
  assert.equal(lastSupplierCost(arrivals, '', 'par'), null, 'поставщик не выбран — искать не у кого')
  const fromA = retLineFromProduct({ ...par, stock: 9, looseUnits: 4 }, { arrivals, supplierId: 'sup-a' })
  assert.deepEqual([fromA.price, fromA.fromArrival, fromA.stock], ['102', true, 184])
  const fromCard = retLineFromProduct({ ...par, stock: 9, looseUnits: 4 }, { arrivals, supplierId: 'sup-c' })
  assert.deepEqual([fromCard.price, fromCard.fromArrival], ['120', false])
})

test('возврат: «2 уп + 5 шт» × цена, больше остатка — нельзя, просроченное — можно', () => {
  const l = { ...retLineFromProduct({ ...par, stock: 3, looseUnits: 0 }, { arrivals, supplierId: 'sup-a' }), qty: '2', pieces: '5' }
  assert.equal(retLineSum(l), 229.5)
  assert.equal(retProblem(l), '')
  assert.equal(retProblem({ ...l, qty: '3', pieces: '1' }), 'на складе меньше', '3 уп = 60 шт на складе, 61 не вернуть')
  assert.equal(retProblem({ ...l, qty: '3', pieces: '' }), '', 'весь остаток вернуть можно')
  assert.equal(retProblem({ ...l, qty: '0', pieces: '' }), 'укажите количество')
  assert.equal(retProblem({ ...l, price: '' }), 'укажите цену возврата')
  assert.equal(retProblem({ ...l, price: '0' }), '', 'поставщик может и не засчитать денег — это его решение')
  assert.deepEqual(toRetItem({ ...l, qty: '1', pieces: '25' }), { productId: 'par', name: 'Парацетамол', qty: 2, pieces: 5, unitsPerPack: 20, price: 102 })
  const kg = { ...retLineFromProduct({ ...sahar, stock: 20, looseUnits: 0 }), qty: '1,5', price: '8' }
  assert.equal(retLineSum(kg), 12)
  assert.equal(retProblem({ ...kg, qty: '0' }), 'укажите вес')
  assert.deepEqual(toRetItem(kg), { productId: 'sahar', name: 'Сахар', qty: 1, pieces: 500, unitsPerPack: 1000, price: 8 })
  assert.deepEqual(retSummary([l, kg]), { count: 2, packs: 3.75, total: 241.5 })
})

// ── Валюта накладной (1.8.26) ──
// Поставщик выставил счёт в долларах: цены вводят в валюте, а в базу и во все расчёты
// идут сомони по курсу. Проверяем именно деньги: что пересчёт точный и обратимый.
test('курс: годится только положительный и в разумных пределах', () => {
  assert.equal(rateNum('9.20'), 9.2)
  assert.equal(rateNum('9,20'), 9.2, 'запятая — как точка')
  assert.equal(rateNum(''), 0)
  assert.equal(rateNum('0'), 0)
  assert.equal(rateNum('-5'), 0)
  assert.equal(rateNum('ерунда'), 0)
  assert.equal(rateNum('1000000'), 0, 'заведомо не курс')
})

test('доллары → сомони и обратно: 100 по 9.20 = 920', () => {
  assert.equal(usdToTjs(100, '9.20'), 920)
  assert.equal(tjsToUsd(920, '9.20'), 100)
  // До сотых, без хвостов двоичной арифметики
  assert.equal(usdToTjs('12.35', '9.20'), 113.62)
  // Без курса в сомони не пересчитать — ноль, а не бесконечность
  assert.equal(usdToTjs(100, ''), 0)
  assert.equal(tjsToUsd(100, '0'), 0)
})

test('накладная в долларах: строка считается в сомони по курсу, итог сходится', () => {
  const rate = '9.20'
  // Вписали $12.50 за упаковку — в строке лежит пересчёт в сомони
  const l = line(par, { qty: '3', usd: '12.50', base: String(usdToTjs('12.50', rate)) })
  assert.equal(l.base, '115')
  assert.equal(lineTotal(l), 345, '3 упаковки по 115 сомони')
  // Поправили курс — строка пересчитывается от введённых долларов, а не от сомони
  const re = { ...l, base: String(usdToTjs(l.usd, '10')) }
  assert.equal(lineTotal(re), 375)
  // Со скидкой поставщика: сначала сомони по курсу, потом скидка
  assert.equal(lineTotal({ ...l, disc: '10' }), 310.5)
})

test('переключение валюты не меняет сумму: сомони → доллары → сомони', () => {
  const rate = '9.20'
  const l = line(voda, { qty: '10', base: '46' })
  const usd = String(tjsToUsd(l.base, rate)) // в долларах — 5
  assert.equal(usd, '5')
  const back = { ...l, usd, base: String(usdToTjs(usd, rate)) }
  assert.equal(lineTotal(back), lineTotal(l), 'итог строки тот же')
})

// ── Доллар в цене товара (1.8.37) ──
// Валюта теперь у СТРОКИ прихода: телефон вводят по доллару, воду по сомони — в одной
// накладной. Долларовая цена продажи делает товар долларовым, и касса продаёт его по
// доллару. Товар с долларовой ценой не должен терять её молча
const tel = { id: 'tel', name: 'Телефон', barcode: '4870003', unit: 'шт', unitsPerPack: 1, cost: 545, price: 1090, priceUsd: 100 }

test('строка долларового товара помнит прежнюю цену в долларах', () => {
  const l = lineFromProduct(tel)
  assert.equal(l.cur, 'tjs', 'валюта ввода — по накладной, её ставит форма')
  assert.equal(l.priceUsd, '')
  assert.equal(l.priceUsd0, 100)
  assert.equal(lineFromProduct(par).priceUsd0, null, 'у сомониевого товара долларовой цены не было')
})

test('строка в долларах уходит с валютой, курсом и долларовой ценой', () => {
  const l = line(tel, { cur: 'usd', usd: '60', base: '654', priceUsd: '120', price: '1308' })
  const it = toItem(l, '10.9')
  assert.equal(it.currency, 'usd')
  assert.equal(it.rate, 10.9)
  assert.equal(it.priceUsd, 120)
  assert.equal(it.price, 1308, 'цена продажи в сомони — пересчёт по курсу, по ней ценники')
  assert.equal(it.cost, 654, 'цена поставщика в базу идёт в сомони')
})

test('долларовая цена не изменилась — цену продажи всё равно шлём: иначе товар не станет долларовым', () => {
  // Сомони вышли те же (1090), но товар был сомониевым — сервер узнает об этом только по цене
  const l = line(par, { cur: 'usd', priceUsd: '10', price: '150' })
  assert.equal(toItem(l, '15').price, 150)
  // Цена в долларах та же, что была, — слать нечего
  const same = line(tel, { cur: 'usd', priceUsd: '100', price: '1090' })
  assert.equal(toItem(same, '10.9').price, undefined)
})

test('поле долларовой цены оставили пустым — долларовая цена товара не трогается', () => {
  // Так бывает, когда курс вписали после переключения валюты: поле очистилось, а цену
  // менять не собирались. Цена продажи не уходит — сервер оставит товар долларовым
  const l = line(tel, { cur: 'usd', priceUsd: '', price: '1090' })
  const it = toItem(l, '10.9')
  assert.equal(it.price, undefined, 'цену продажи не шлём — долларовая цена уцелеет')
  assert.equal(it.currency, 'usd', 'но цена поставщика всё равно в долларах')
})

test('строку перевели в сомони — товар перестаёт быть долларовым, и сервер об этом узнает', () => {
  const l = line(tel, { cur: 'tjs', priceUsd: '', price: '1090' })
  const it = toItem(l, '10.9')
  assert.equal(it.price, 1090, 'цена уходит, хотя число то же: по ней сервер снимет доллар')
  assert.equal(it.currency, undefined)
  assert.equal(it.priceUsd, undefined)
})

test('сомониевая строка сомониевого товара ничего лишнего не шлёт', () => {
  const it = toItem(line(par, { price: '150' }), '10.9')
  assert.equal(it.currency, undefined)
  assert.equal(it.price, undefined)
})
