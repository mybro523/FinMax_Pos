// ── Техкарта товара (1.8.32) ──
//
// Из чего и сколько делается одна штука. Проверяем то, что видит владелец в карточке:
// в какой единице он вписывает количество, во что оно превращается внутри, сколько
// выходит себестоимость и на сколько штук хватит остатков.
//
// Отдельно — сырьё в граммах (1.8.30): у него подпись врала «шт», и 7 граммов дрожжей
// выглядели как 7 штук.
//
// Запуск: npm test (в папке client)
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isComposite,
  compositeBuildable,
  compositeCost,
  recipeBaseUnits,
  recipeQtyText,
  recipeUnitLabel,
} from '../src/lib/recipe.js'

// Товары магазина: мука на вес, дрожжи в граммах, стаканчики пачкой по 100, плёнка рулонами
const muka = { id: 'muka', name: 'Мука', unit: 'кг', unitsPerPack: 1000, cost: 6, stock: 10, looseUnits: 0 }
const drozhzhi = { id: 'dr', name: 'Дрожжи', unit: 'г', unitsPerPack: 1, cost: 1.3, stock: 700, looseUnits: 0 }
const stakan = { id: 'st', name: 'Стаканчик', unit: 'уп', unitsPerPack: 100, cost: 50, stock: 2, looseUnits: 0 }
const plenka = { id: 'pl', name: 'Плёнка', unit: 'рулон', unitsPerPack: 1, cost: 25, stock: 4, looseUnits: 0 }
const meshok = { id: 'me', name: 'Мука в мешке', unit: 'кг', unitsPerPack: 50000, cost: 300, stock: 1, looseUnits: 0 }
const spisok = [muka, drozhzhi, stakan, plenka, meshok]

test('подпись единицы: в чём владелец вписывает количество', () => {
  assert.equal(recipeUnitLabel(muka), 'кг') // дробный — своя единица
  assert.equal(recipeUnitLabel(meshok), 'кг') // мешок 50 кг — всё равно килограммы
  assert.equal(recipeUnitLabel(drozhzhi), 'г') // было «шт» — и это врало
  assert.equal(recipeUnitLabel(plenka), 'рулон')
  assert.equal(recipeUnitLabel(stakan), 'шт') // пачку вскрывают: из неё берут штуки
  assert.equal(recipeUnitLabel({ unit: 'шт', unitsPerPack: 1 }), 'шт')
  assert.equal(recipeUnitLabel(null), 'шт')
})

test('количество из поля — в базовые единицы и обратно', () => {
  assert.equal(recipeBaseUnits(muka, '0,2'), 200) // 0,2 кг — это 200 граммов внутри
  assert.equal(recipeQtyText(muka, 200), '0,2')
  assert.equal(recipeBaseUnits(drozhzhi, '7'), 7) // грамм дробить не на что
  assert.equal(recipeQtyText(drozhzhi, 7), '7')
  assert.equal(recipeBaseUnits(drozhzhi, '7,9'), 7) // целое: пол-грамма в техкарте не вписать
  assert.equal(recipeBaseUnits(drozhzhi, ''), 0)
  assert.equal(recipeBaseUnits(drozhzhi, '-5'), 0)
})

test('себестоимость одной лепёшки — по цене каждого ингредиента', () => {
  // 0,2 кг муки по 6 за кг = 1,2 + 7 г дрожжей по 1,3 за грамм = 9,1
  const lepeshka = { recipe: [{ ingredientId: 'muka', units: 200 }, { ingredientId: 'dr', units: 7 }] }
  assert.equal(isComposite(lepeshka), true)
  assert.equal(Math.round(compositeCost(lepeshka, spisok) * 100) / 100, 10.3)
})

test('«хватит на» считается по самому дефицитному ингредиенту', () => {
  const lepeshka = { recipe: [{ ingredientId: 'muka', units: 200 }, { ingredientId: 'dr', units: 7 }] }
  // муки 10 кг хватит на 50, дрожжей 700 г — на 100
  assert.equal(compositeBuildable(lepeshka, spisok), 50)
  // сырьё только что завели, прихода ещё не было — собрать нечего
  const sNovym = { recipe: [...lepeshka.recipe, { ingredientId: 'sol', units: 3 }] }
  assert.equal(compositeBuildable(sNovym, [...spisok, { id: 'sol', unit: 'г', unitsPerPack: 1, cost: 0, stock: 0 }]), 0)
})

test('пустая техкарта — обычный товар со своим остатком', () => {
  const tovar = { recipe: [], cost: 3 }
  assert.equal(isComposite(tovar), false)
  assert.equal(compositeCost(tovar, spisok), 3) // своя закупочная, а не сумма состава
  assert.equal(compositeBuildable(tovar, spisok), null)
})
