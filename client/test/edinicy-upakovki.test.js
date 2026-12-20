// ── Единицы-упаковки: мешок и ячейка (1.8.45) ──
// Муку покупают мешками по 100 кг, яйца — ячейками по 30 штук. У такой единицы два
// названия: как зовётся упаковка и что лежит внутри. Здесь проверяется, что эти два
// названия больше не путаются: цена — за мешок, своя цена — за килограмм; остаток
// пишется «2 мешок + 5 кг», а поле в карточке спрашивает «Килограммов в мешке».
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  EDINICY, UPAKOVKI, imyaUpak, vnutriUpak, podpisUpak,
  isVesovoy, isKg, edinica, packLabel, pieceLabel, packPieces, pieceUnits, cenaZa, edDrobnaya,
  opensPack, isDivisible, unitsText, stockUnits, lineGross, pricePerPiece,
} from '../src/lib/units.js'
import { recipeUnitLabel } from '../src/lib/recipe.js'
import { lineFromProduct, qtyText, packText } from '../src/lib/prihod.js'
import { qtyPriceText } from '../src/lib/ticket.js'
import { qtyText as otchetQty } from '../src/lib/otchety.js'

// Мука: мешок 100 кг. Внутри — граммы, как у любого дробного товара
const muka = { unit: 'мешок', unitsPerPack: 100_000, stock: 2, looseUnits: 5000, price: 700, piecePrice: 8 }
// Яйца: ячейка 30 штук
const yayca = { unit: 'ячейка', unitsPerPack: 30, stock: 2, looseUnits: 7, price: 60, piecePrice: 2.5 }

test('в выборе единиц есть мешок и ячейка, и у каждой известно, что внутри', () => {
  assert.ok(EDINICY.some((x) => x.v === 'мешок' && x.drob), 'мешок продаётся дробно — внутри килограммы')
  assert.ok(EDINICY.some((x) => x.v === 'ячейка' && !x.drob), 'ячейка целая — внутри штуки')
  assert.deepEqual(UPAKOVKI, { 'мешок': 'кг', 'ячейка': 'шт' })
  assert.equal(vnutriUpak(muka), 'кг')
  assert.equal(vnutriUpak(yayca), 'шт')
  assert.equal(vnutriUpak({ unit: 'кг' }), null, 'килограмм — не упаковка')
  assert.equal(imyaUpak(muka), 'мешок')
  assert.equal(imyaUpak({ unit: 'уп' }), null)
})

test('мешок считается как килограмм: дробно, тысячными, цена за мешок', () => {
  assert.equal(isVesovoy(muka), true)
  assert.equal(pieceUnits(muka), 1000, 'внутри мешка тысячные — граммы')
  assert.equal(edinica(muka), 'кг', 'рядом с числом — килограммы, а не «мешок»')
  assert.equal(packLabel(muka), 'мешок', 'упаковка зовётся своим словом')
  assert.equal(pieceLabel(muka), 'кг')
  assert.equal(packPieces(muka), 100, 'в мешке 100 кг')
  assert.ok(opensPack(muka) && isDivisible(muka), 'мешок вскрывают и продают килограммами')
  assert.equal(isKg(muka), true, 'внутри килограммы — этикетку с весов тоже примем')
  assert.equal(stockUnits(muka), 205_000, '2 мешка по 100 кг и 5 кг россыпью')
  assert.equal(unitsText(stockUnits(muka), muka), '2 мешок + 5 кг')
})

test('ячейка считается как пачка: целыми штуками, цена за ячейку', () => {
  assert.equal(isVesovoy(yayca), false)
  assert.equal(pieceUnits(yayca), 1)
  assert.equal(edinica(yayca), 'шт', 'внутри ячейки — штуки')
  assert.equal(packLabel(yayca), 'ячейка')
  assert.equal(pieceLabel(yayca), 'шт')
  assert.equal(packPieces(yayca), 30, 'в ячейке 30 яиц')
  assert.ok(opensPack(yayca), 'ячейку вскрывают и продают поштучно')
  assert.equal(isKg(yayca), false)
  assert.equal(stockUnits(yayca), 67, '2 ячейки по 30 и 7 штук')
  assert.equal(unitsText(stockUnits(yayca), yayca), '2 ячейка + 7 шт')
})

test('деньги: целые упаковки по цене упаковки, отдельные — по своей цене', () => {
  // 1 мешок (700) + 3 кг по своей цене 8 за килограмм = 724
  assert.equal(lineGross({ ...muka, qty: 1, pieces: 3000 }), 724)
  assert.equal(pricePerPiece(muka), 8, 'своя цена — за 1 кг, а не за грамм')
  // 2 ячейки (120) + 4 яйца по 2,5 = 130
  assert.equal(lineGross({ ...yayca, qty: 2, pieces: 4 }), 130)
  assert.equal(pricePerPiece(yayca), 2.5)
  // Своей цены нет — как всегда: цена упаковки / того, что внутри
  assert.equal(pricePerPiece({ unit: 'мешок', unitsPerPack: 100_000, price: 700 }), 7)
  assert.equal(pricePerPiece({ unit: 'ячейка', unitsPerPack: 30, price: 60 }), 2)
})

test('подпись поля «сколько внутри» — прямым словом у мешка и ячейки', () => {
  assert.equal(podpisUpak(muka), 'Килограммов в мешке')
  assert.equal(podpisUpak(yayca), 'Штук в ячейке')
  // У остальных единиц — как было
  assert.equal(podpisUpak({ unit: 'кг', unitsPerPack: 50_000 }), 'В упаковке, кг')
  assert.equal(podpisUpak({ unit: 'уп', unitsPerPack: 20 }), 'Штук в упаковке')
  assert.equal(podpisUpak({ unit: 'рулон', unitsPerPack: 10 }), 'Штук внутри')
  // Перевод подставляется тем же способом, что и везде
  assert.equal(podpisUpak(muka, (s) => (s === 'Килограммов в мешке' ? 'Килограмм дар халта' : s)), 'Килограмм дар халта')
})

test('в техкарте мешок считают килограммами, а ячейку — штуками', () => {
  assert.equal(recipeUnitLabel(muka), 'кг', 'в состав вписывают 0,2 кг, а не 0,2 мешка')
  assert.equal(recipeUnitLabel(yayca), 'шт', 'ячейку вскрывают — в состав идут штуки')
})

test('дробно пишут то, что дробно считают: килограммы — да, мешки — нет', () => {
  // Сводка кассы «Товаров: 2 мешок + 5 кг» решает по одной подписи, писать число
  // дробно или целым. Мешков в чеке целое число, хотя сам товар дробный
  assert.equal(edDrobnaya('кг'), true)
  assert.equal(edDrobnaya('л'), true)
  assert.equal(edDrobnaya('мешок'), false, 'мешков в чеке целое число')
  assert.equal(edDrobnaya('ячейка'), false)
  assert.equal(edDrobnaya('уп'), false)
  assert.equal(edDrobnaya('шт'), false)
  // А сам товар в мешке — дробный: его килограммы считаются тысячными
  assert.equal(isVesovoy(muka), true)
})

test('за что стоит цена: за мешок, за ячейку — а не за то, что внутри', () => {
  assert.equal(cenaZa(muka), 'мешок', '700 сомони стоит мешок, а не килограмм')
  assert.equal(cenaZa(yayca), 'ячейка', '60 сомони стоит ячейка, а не одно яйцо')
  // Прежние единицы не изменились
  assert.equal(cenaZa({ unit: 'кг', unitsPerPack: 1000 }), 'кг', 'на вес — цена за килограмм')
  assert.equal(cenaZa({ unit: 'кг', unitsPerPack: 50_000 }), 'уп', 'мешок килограммами — «за 1 уп», как было')
  assert.equal(cenaZa({ unit: 'уп', unitsPerPack: 20 }), 'уп')
  assert.equal(cenaZa({ unit: 'шт' }), 'шт')
  assert.equal(cenaZa({ unit: 'рулон', unitsPerPack: 10 }), 'рулон')
})

test('приход: строка помнит имя упаковки, а не только то, что внутри', () => {
  const l = lineFromProduct(muka)
  assert.equal(l.upak, 'мешок', 'строка помнит слово «мешок»')
  assert.equal(l.unit, 'кг', 'а в unit — то, что внутри: килограммы')
  assert.equal(qtyText({ ...l, qty: '1', pieces: '3' }), '1 мешок + 3 кг', 'килограммы сверх мешков вписывают килограммами')
  assert.equal(packText({ ...l, qty: '1', pieces: '' }), '100 кг')
  const y = lineFromProduct(yayca)
  assert.equal(y.upak, 'ячейка')
  assert.equal(qtyText({ ...y, qty: '2', pieces: '4' }), '2 ячейка + 4 шт')
  assert.equal(packText(y), '30 шт')
  // Прежние единицы: мешок, заведённый килограммами, по-прежнему «уп»
  const kg = lineFromProduct({ id: 'kg', unit: 'кг', unitsPerPack: 50_000, cost: 190 })
  assert.equal(kg.upak, null)
  assert.equal(qtyText({ ...kg, qty: '2', pieces: '10' }), '2 уп + 10 кг')
})

test('чек и отчёты зовут упаковку её словом', () => {
  const t = (s) => s
  const dengi = (v) => String(v)
  // Чек: «1 мешок × 700 + 2 кг × 8» — мешок по цене мешка, килограммы по своей цене
  assert.equal(qtyPriceText({ ...muka, qty: 1, pieces: 2000 }, t, dengi), '1 мешок × 700 + 2 кг × 8')
  assert.equal(qtyPriceText({ ...muka, qty: 2, pieces: 0 }, t, dengi), '2 мешок × 700')
  assert.equal(qtyPriceText({ ...yayca, qty: 1, pieces: 4 }, t, dengi), '1 ячейка × 60 + 4 шт × 2.5')
  // Отчёты: сколько продали
  assert.equal(otchetQty(205_000, muka), '2 мешок + 5 кг')
  assert.equal(otchetQty(67, yayca), '2 ячейка + 7 шт')
  assert.equal(otchetQty(60, yayca), '2 ячейка')
})

test('карточка сохраняет саму упаковку, а не то, что внутри неё', () => {
  // productPayload живёт в окне (JSX) — отсюда его не запустить, поэтому стережём
  // строкой: без imyaUpak товар с ячейкой сохранялся бы с единицей «шт» и терял слово
  const src = readFileSync(new URL('../src/components/ProductForm.jsx', import.meta.url), 'utf8')
  assert.ok(src.includes('const unit = imyaUpak(f) || edinica({'), 'в productPayload единица берётся сырой')
  assert.ok(src.includes("unit: String(f.unit).trim().toLowerCase(),"), 'у дробного (мешка) она и так сырая')
})

test('карта упаковок одинаковая у окна, сервера и кассы', () => {
  // Разойдись они — сумма чека кассы без связи не сошлась бы с пересчётом сервера, и чек
  // бы не принялся. Сверяем текстом: собранный сервер тут не нужен, а ошибку видно сразу
  const stroka = "{ 'мешок': 'кг', 'ячейка': 'шт' }"
  for (const put of ['../../server/src/common/piece.ts', '../../desktop/src/local/piece.mjs']) {
    assert.ok(readFileSync(new URL(put, import.meta.url), 'utf8').includes(`UPAKOVKI${put.endsWith('.ts') ? ': Record<string, string>' : ''} = ${stroka}`), put)
  }
  assert.deepEqual(UPAKOVKI, { 'мешок': 'кг', 'ячейка': 'шт' })
})

test('прежние единицы не изменились', () => {
  const mesok_kg = { unit: 'кг', unitsPerPack: 50_000, stock: 2, looseUnits: 10_000 }
  assert.equal(packLabel(mesok_kg), 'уп', 'мешок, заведённый килограммами, зовётся «уп», как и раньше')
  assert.equal(unitsText(stockUnits(mesok_kg), mesok_kg), '2 уп + 10 кг')
  assert.equal(edinica({ unit: 'рулон' }), 'рулон')
  assert.equal(packLabel({ unit: 'уп', unitsPerPack: 20 }), 'уп')
  assert.equal(isVesovoy({ unit: 'г' }), false)
})
