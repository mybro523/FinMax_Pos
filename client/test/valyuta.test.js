// ── Доллар в цене товара (1.8.37) ──
// У товара может быть цена в долларах (priceUsd) — тогда касса продаёт его по доллару,
// а чек становится двухвалютным: сомониевые строки в один итог, долларовые в другой.
// Здесь проверено всё, на чём это держится: признак долларового товара (ноль — это «цены
// нет», иначе товар ушёл бы даром), цены строки корзины, курс и перевод, два итога,
// сумма чека для списков и перевод чека в сомони для отчётов.
//
// Запуск: npm test (в папке client)
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  tovarVUsd, strokaVUsd, cenaTovara, cenyStroki, dollary, kursNum, MAX_RATE,
  usdVSomoni, somoniVUsd, estUsd, itogi, summaCheka, chekVSomoni, NUZHEN_KURS, DOLG_TOLKO_SOMONI,
} from '../src/lib/valyuta.js'
import { lineNet } from '../src/lib/units.js'

const money = (v) => String(Math.round((Number(v) || 0) * 100) / 100)

test('долларовый товар — только с ценой больше нуля: ноль и пусто не делают его долларовым', () => {
  assert.equal(tovarVUsd({ priceUsd: 12.5 }), true)
  assert.equal(tovarVUsd({ priceUsd: '12.5' }), true)
  // Ноль — это «цены в долларах нет»: иначе товар ушёл бы с кассы за 0 долларов
  assert.equal(tovarVUsd({ priceUsd: 0 }), false)
  assert.equal(tovarVUsd({ priceUsd: null }), false)
  assert.equal(tovarVUsd({ priceUsd: '' }), false)
  assert.equal(tovarVUsd({}), false)
  assert.equal(tovarVUsd(null), false)
  // Отрицательная цена тоже не делает товар долларовым
  assert.equal(tovarVUsd({ priceUsd: -3 }), false)
})

test('цена, по которой товар уходит с кассы: у долларового — в долларах', () => {
  assert.equal(cenaTovara({ price: 120, priceUsd: 10 }), 10)
  assert.equal(cenaTovara({ price: 120, priceUsd: null }), 120)
  assert.equal(cenaTovara({ price: 120, priceUsd: 0 }), 120)
})

test('цены строки корзины: у долларового товара своей цены штуки не бывает', () => {
  assert.deepEqual(cenyStroki({ price: 120, priceUsd: 10, piecePrice: 13 }), { currency: 'usd', price: 10, piecePrice: null })
  assert.deepEqual(cenyStroki({ price: 120, priceUsd: 0, piecePrice: 13 }), { currency: '', price: 120, piecePrice: 13 })
  // Своей цены нет — остаётся null, а не ноль: иначе штука стоила бы 0
  assert.deepEqual(cenyStroki({ price: 120 }), { currency: '', price: 120, piecePrice: null })
})

test('строка чека продана по доллару — по снимку валюты, а не по нынешней карточке', () => {
  assert.equal(strokaVUsd({ currency: 'usd' }), true)
  assert.equal(strokaVUsd({ currency: '' }), false)
  assert.equal(strokaVUsd({}), false)
  assert.equal(strokaVUsd(null), false)
})

test('курс: больше нуля и не выше предела, иначе ноль', () => {
  assert.equal(kursNum('10,5'), 10.5)
  assert.equal(kursNum('10.5'), 10.5)
  assert.equal(kursNum(0), 0)
  assert.equal(kursNum(-5), 0)
  assert.equal(kursNum('abc'), 0)
  assert.equal(kursNum(''), 0)
  assert.equal(kursNum(MAX_RATE), MAX_RATE)
  assert.equal(kursNum(MAX_RATE + 1), 0)
})

test('перевод по курсу: туда и обратно, без курса — ноль', () => {
  assert.equal(usdVSomoni(10, 10.9), 109)
  assert.equal(usdVSomoni(10, 0), 0)
  assert.equal(usdVSomoni(-10, 10), 0)
  assert.equal(somoniVUsd(109, 10.9), 10)
  assert.equal(somoniVUsd(109, 0), 0)
  // Дирамы не теряются: округление до копейки
  assert.equal(usdVSomoni(3.33, 10.95), 36.46)
})

test('два итога чека: сомониевые строки в один, долларовые в другой', () => {
  const cart = [
    { currency: '', qty: 2, pieces: 0, unitsPerPack: 1, unit: 'уп', price: 150, discount: 0 },
    { currency: 'usd', qty: 1, pieces: 0, unitsPerPack: 1, unit: 'уп', price: 12.5, discount: 0 },
    { currency: 'usd', qty: 2, pieces: 0, unitsPerPack: 1, unit: 'уп', price: 10, discount: 5 },
  ]
  assert.equal(estUsd(cart), true)
  assert.equal(estUsd([cart[0]]), false)
  assert.equal(estUsd(null), false)
  // 300 сомони; доллары: 12.5 + (20 − 5) = 27.5
  assert.deepEqual(itogi(cart, lineNet), { tjs: 300, usd: 27.5 })
  assert.deepEqual(itogi([], lineNet), { tjs: 0, usd: 0 })
})

test('суммы в долларах пишутся со знаком $', () => {
  assert.equal(dollary(12.5), '$12,5')
  assert.equal(dollary(0), '$0')
  assert.equal(dollary(null), '$0')
})

test('сумма чека для списков: сомони, доллары или обе рядом', () => {
  assert.equal(summaCheka({ total: 300, totalUsd: 0 }, money), '300')
  assert.equal(summaCheka({ total: 300, totalUsd: 27.5 }, money), '300 + $27,5')
  // Чек целиком в долларах — нуля сомони в нём не показываем
  assert.equal(summaCheka({ total: 0, totalUsd: 27.5 }, money), '$27,5')
  assert.equal(summaCheka({ total: 0, totalUsd: 0 }, money), '0')
  assert.equal(summaCheka(null, money), '0')
})

test('весь чек в сомони — по курсу этого чека: деньги за долларовый товар не теряются', () => {
  assert.equal(chekVSomoni({ total: 300, totalUsd: 27.5, rate: 10.9 }), 599.75)
  assert.equal(chekVSomoni({ total: 300, totalUsd: 0, rate: 0 }), 300)
  // Курса нет — долларовую часть пересчитать нечем, сомониевая остаётся как есть
  assert.equal(chekVSomoni({ total: 300, totalUsd: 27.5, rate: 0 }), 300)
  assert.equal(chekVSomoni(null), 0)
})

test('тексты отказов — ровно те же, что у сервера и у кассы без связи', () => {
  assert.equal(NUZHEN_KURS, 'В чеке есть товар по доллару — укажите курс')
  assert.equal(DOLG_TOLKO_SOMONI, 'Долларовую часть в долг не берут — за неё надо заплатить')
})
