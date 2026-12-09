// ── Производство: выпуск продукции (1.8.33) ──
//
// Техкарта одна, а путей списания два. Торт пекут заранее: сырьё уходит утром выпуском,
// а торты лежат на витрине и считаются поштучно. Кофе с молоком — наоборот: собирается
// в момент продажи. Признак товара recipeMode и решает, какой это случай.
//
// Проверяем главное: у сделанного заранее сырьё в чеке НЕ списывается второй раз, а
// касса и список товаров показывают его настоящий остаток, а не «собрать N». И что
// карточка товара не оставляет «выпускаемым» товар, у которого техкарту убрали.
//
// Запуск: npm test (в папке client)
import test from 'node:test'
import assert from 'node:assert/strict'
import { isComposite, isSaleComposite, madeAhead, availUnitsOf, compositeBuildable, recipeModeFor } from '../src/lib/recipe.js'

const muka = { id: 'muka', name: 'Мука', unit: 'кг', unitsPerPack: 1000, cost: 6, price: 9, stock: 10, looseUnits: 0 }
const yayca = { id: 'ya', name: 'Яйца', unit: 'шт', unitsPerPack: 1, cost: 1.2, price: 2, stock: 30, looseUnits: 0 }
const sahar = { id: 'sa', name: 'Сахар', unit: 'кг', unitsPerPack: 1000, cost: 8, price: 11, stock: 5, looseUnits: 0 }
const recipe = [
  { ingredientId: 'muka', units: 300 }, // 0,3 кг на торт
  { ingredientId: 'ya', units: 4 },
  { ingredientId: 'sa', units: 150 },
]
// Один и тот же торт двумя способами: собирается в чеке и делается заранее выпуском
const tortVChek = { id: 'tort1', name: 'Торт (в чеке)', unit: 'шт', unitsPerPack: 1, cost: 0, price: 60, stock: 0, looseUnits: 0, recipe }
const tortVypusk = { ...tortVChek, id: 'tort2', name: 'Торт (выпуском)', recipeMode: 'production', stock: 7, looseUnits: 0 }
const byId = new Map([muka, yayca, sahar].map((p) => [p.id, p]))

test('режим техкарты: кто собирается в чеке, а кто делается заранее', () => {
  // Техкарта есть у обоих
  assert.equal(isComposite(tortVChek), true)
  assert.equal(isComposite(tortVypusk), true)
  // А списывается сырьё в чеке только у первого
  assert.equal(isSaleComposite(tortVChek), true)
  assert.equal(isSaleComposite(tortVypusk), false)
  assert.equal(madeAhead(tortVypusk), true)
  // Товар прежних версий признака не знает — он собирается в чеке, как было до 1.8.33
  assert.equal(madeAhead(tortVChek), false)
  assert.equal(isSaleComposite({ ...tortVChek, recipeMode: undefined }), true)
  // Без техкарты режим ни на что не влияет: обычный товар остаётся обычным
  assert.equal(isSaleComposite({ id: 'x', recipe: [], recipeMode: 'production' }), false)
  assert.equal(isSaleComposite({ id: 'x' }), false)
})

test('касса: у собираемого в чеке — «собрать N», у сделанного заранее — свой остаток', () => {
  // Муки на 33 торта, яиц на 7, сахара на 33 — узкое место яйца
  assert.equal(compositeBuildable(tortVChek, byId), 7)
  assert.equal(availUnitsOf(tortVChek, byId), 7)
  // У выпускаемого торта свой остаток: 7 штук на витрине — и они доступны к продаже,
  // даже если сырья уже не осталось совсем
  assert.equal(availUnitsOf(tortVypusk, byId), 7)
  const pustoySklad = new Map([
    ['muka', { ...muka, stock: 0 }],
    ['ya', { ...yayca, stock: 0 }],
    ['sa', { ...sahar, stock: 0 }],
  ])
  assert.equal(availUnitsOf(tortVypusk, pustoySklad), 7, 'торты уже испечены — сырьё на них больше не нужно')
  assert.equal(availUnitsOf(tortVChek, pustoySklad), 0, 'собирать не из чего')
})

test('касса: выпущенного нет на полке — продать нельзя, даже когда сырьё есть', () => {
  assert.equal(availUnitsOf({ ...tortVypusk, stock: 0, looseUnits: 0 }, byId), 0)
})

test('карточка товара: режим уходит на сервер и снимается вместе с техкартой', () => {
  assert.equal(recipeModeFor(recipe, 'production'), 'production')
  assert.equal(recipeModeFor(recipe, 'sale'), 'sale')
  // Режим не задан (товар прежних версий) — «собирается при продаже», как было
  assert.equal(recipeModeFor(recipe, undefined), 'sale')
  // Техкарту убрали, а переключатель в форме остался на «выпуском»: товар не должен
  // остаться выпускаемым — иначе он попал бы в список «что выпускаем» без состава
  assert.equal(recipeModeFor([], 'production'), 'sale')
  assert.equal(recipeModeFor(null, 'production'), 'sale')
  // Мусор вместо режима — тоже «при продаже»: выпуск включается только явно
  assert.equal(recipeModeFor(recipe, 'выпуском'), 'sale')
})
