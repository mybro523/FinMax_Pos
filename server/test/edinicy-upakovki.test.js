// ── Единицы-упаковки: мешок и ячейка (1.8.45) ──
//
// Мука приходит мешками по 100 кг, яйца — ячейками по 30 штук. У такой единицы внутри
// лежит другая: в мешке килограммы, в ячейке штуки. Поэтому сервер считает мешок дробно
// (внутри тысячные — граммы), а ячейку — целыми штуками. Разойдись он тут с кассой —
// сумма чека кассы без связи не сошлась бы с пересчётом сервера, и чек бы не принялся.
//
// Запуск: npm test (в папке server; сначала собирается dist)
const test = require('node:test')
const assert = require('node:assert/strict')
const { UPAKOVKI, vnutriUpak, isDrob, pieceUnits, opensPack, packFor, lineUpp, grossOf, piecePriceShown, KG } = require('../dist/common/piece')
const { normalizePack } = require('../dist/products/products.service')

const n = (d) => Number(d.toString())
const muka = { price: 700, piecePrice: 8, unitsPerPack: 100_000, unit: 'мешок' }
const yayca = { price: 60, piecePrice: 2.5, unitsPerPack: 30, unit: 'ячейка' }

test('что внутри упаковки: в мешке килограммы, в ячейке штуки', () => {
  assert.deepEqual(UPAKOVKI, { 'мешок': 'кг', 'ячейка': 'шт' })
  assert.equal(vnutriUpak('мешок'), 'кг')
  assert.equal(vnutriUpak(' Ячейка '), 'шт', 'пробелы и заглавная буква не мешают')
  assert.equal(vnutriUpak('кг'), null, 'килограмм — не упаковка')
  assert.equal(vnutriUpak(null), null)
})

test('мешок дробный, ячейка целая — как килограмм и как пачка', () => {
  assert.equal(isDrob('мешок'), true)
  assert.equal(isDrob('ячейка'), false)
  assert.equal(isDrob('кг'), true, 'прежние единицы не изменились')
  assert.equal(isDrob('уп'), false)
  assert.equal(pieceUnits(muka), KG, 'внутри мешка тысячные — граммы')
  assert.equal(pieceUnits(yayca), 1)
  assert.equal(opensPack(muka), true, 'мешок вскрывают и продают килограммами')
  assert.equal(opensPack(yayca), true, 'ячейку вскрывают и продают поштучно')
})

test('упаковка мешка — не меньше килограмма, ячейки — сколько прислали', () => {
  assert.equal(packFor('мешок', 100_000), 100_000)
  assert.equal(packFor('мешок', 5), KG, 'мешок меньше килограмма не бывает — это уже «на вес»')
  assert.equal(packFor('ячейка', 30), 30)
  assert.equal(packFor('ячейка', 0), 1)
  // Строка прежнего окна упаковку не присылает: у мешка она килограммами
  assert.equal(lineUpp({}, { unit: 'мешок', unitsPerPack: 100_000 }), KG)
  assert.equal(lineUpp({}, { unit: 'ячейка', unitsPerPack: 30 }), 30)
})

test('деньги: целые упаковки по цене упаковки, отдельные — по своей цене', () => {
  // 1 мешок (700) + 3 кг по своей цене 8 за килограмм = 724
  assert.equal(n(grossOf({ ...muka, qty: 1, pieces: 3000 })), 724)
  assert.equal(n(piecePriceShown(muka)), 8, 'своя цена — за 1 кг, а не за грамм')
  // 2 ячейки (120) + 4 яйца по 2,5 = 130
  assert.equal(n(grossOf({ ...yayca, qty: 2, pieces: 4 })), 130)
  assert.equal(n(piecePriceShown(yayca)), 2.5)
  // Своей цены нет — цена упаковки / того, что внутри
  assert.equal(n(piecePriceShown({ ...muka, piecePrice: null })), 7)
  assert.equal(n(piecePriceShown({ ...yayca, piecePrice: null })), 2)
})

test('карточка: мешок приводится к килограммам, ячейка остаётся как есть', () => {
  const mesok = { unit: 'мешок', unitsPerPack: 3 }
  normalizePack(mesok, null)
  assert.equal(mesok.unitsPerPack, KG, 'мешок «на 3 грамма» — это мешок без веса, то есть килограмм')
  const yachejka = { unit: 'ячейка', unitsPerPack: 30 }
  normalizePack(yachejka, null)
  assert.equal(yachejka.unitsPerPack, 30)
  // Своя цена остаётся: обе упаковки вскрывают
  const ceny = { unit: 'ячейка', unitsPerPack: 30, piecePrice: 2.5 }
  normalizePack(ceny, null)
  assert.equal(ceny.piecePrice, 2.5)
})
