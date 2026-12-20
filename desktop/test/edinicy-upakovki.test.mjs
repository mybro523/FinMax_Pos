// ── Единицы-упаковки: мешок и ячейка (1.8.45) ──
//
// Касса без связи считает чек сама, а сервер его потом пересчитывает и сверяет с её
// суммой. Поэтому мешок и ячейка должны считаться тут точно так же, как у сервера
// (server/src/common/piece.ts) и у окна (client/src/lib/units.js): в мешке килограммы
// (внутри тысячные — граммы), в ячейке штуки.
import test from 'node:test'
import assert from 'node:assert/strict'
import { UPAKOVKI, vnutriUpak, isDrob, pieceUnits, opensPack, packFor, lineUpp, grossOf, KG } from '../src/local/piece.mjs'

const n = (d) => Number(d.toString())
const muka = { price: 700, piecePrice: 8, unitsPerPack: 100_000, unit: 'мешок' }
const yayca = { price: 60, piecePrice: 2.5, unitsPerPack: 30, unit: 'ячейка' }

test('что внутри упаковки: в мешке килограммы, в ячейке штуки', () => {
  assert.deepEqual(UPAKOVKI, { 'мешок': 'кг', 'ячейка': 'шт' })
  assert.equal(vnutriUpak('мешок'), 'кг')
  assert.equal(vnutriUpak(' Ячейка '), 'шт', 'пробелы и заглавная буква не мешают')
  assert.equal(vnutriUpak('кг'), null, 'килограмм — не упаковка')
})

test('мешок дробный, ячейка целая — как килограмм и как пачка', () => {
  assert.equal(isDrob('мешок'), true)
  assert.equal(isDrob('ячейка'), false)
  assert.equal(isDrob('кг'), true, 'прежние единицы не изменились')
  assert.equal(pieceUnits(muka), KG)
  assert.equal(pieceUnits(yayca), 1)
  assert.ok(opensPack(muka) && opensPack(yayca), 'обе упаковки вскрывают')
})

test('упаковка мешка — не меньше килограмма', () => {
  assert.equal(packFor('мешок', 100_000), 100_000)
  assert.equal(packFor('мешок', 5), KG)
  assert.equal(packFor('ячейка', 30), 30)
  assert.equal(lineUpp({}, { unit: 'мешок', unitsPerPack: 100_000 }), KG, 'строка прежнего окна — килограммами')
})

test('деньги: целые упаковки по цене упаковки, отдельные — по своей цене', () => {
  // 1 мешок (700) + 3 кг по своей цене 8 за килограмм = 724
  assert.equal(n(grossOf({ ...muka, qty: 1, pieces: 3000 })), 724)
  // 2 ячейки (120) + 4 яйца по 2,5 = 130
  assert.equal(n(grossOf({ ...yayca, qty: 2, pieces: 4 })), 130)
  // Своей цены нет — цена упаковки / того, что внутри
  assert.equal(n(grossOf({ ...muka, piecePrice: null, qty: 0, pieces: 3000 })), 21)
  assert.equal(n(grossOf({ ...yayca, piecePrice: null, qty: 0, pieces: 4 })), 8)
})
