// ── Техкарта всегда «делается заранее» (1.8.45) ──
//
// Выбора «собирается при продаже / делается заранее» больше нет (решение владельца
// 20.12.2026). Режим товара сервер ставит САМ, в saveRecipe, и присланному значению
// не верит: окно прежней версии и касса прежней версии всё ещё шлют 'sale', и товар
// стал бы собираться в чеке вместо того, чтобы делаться заранее.
//
// Запуск: npm test (в папке server)
require('reflect-metadata')
const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

const { saveRecipe, normalizeRecipe } = require('../dist/common/recipe')

// Поддельная транзакция: нас интересует только то, что записали в карточку
function fakeTx({ ingredients = [] } = {}) {
  const zapisi = []
  return {
    zapisi,
    recipeItem: {
      deleteMany: async () => ({ count: 0 }),
      createMany: async ({ data }) => zapisi.push({ kind: 'recipe', data }),
    },
    product: {
      findMany: async () => ingredients,
      update: async ({ where, data }) => {
        zapisi.push({ kind: 'product', id: where.id, data })
        return { id: where.id, ...data }
      },
    },
  }
}
const rejimIz = (tx) => tx.zapisi.find((z) => z.kind === 'product')?.data?.recipeMode

test('есть техкарта — карточке проставляется «делается заранее»', async () => {
  const tx = fakeTx({ ingredients: [{ id: 'muka', name: 'Мука', recipe: [] }] })
  await saveRecipe(tx, 'tort', normalizeRecipe([{ ingredientId: 'muka', units: 300 }]))
  assert.equal(rejimIz(tx), 'production')
  // И сам состав записан
  assert.equal(tx.zapisi.find((z) => z.kind === 'recipe').data.length, 1)
})

test('техкарту убрали — товар перестаёт быть выпускаемым', async () => {
  const tx = fakeTx()
  await saveRecipe(tx, 'tort', [])
  assert.equal(rejimIz(tx), 'sale')
  // Строк состава не записано вовсе
  assert.equal(tx.zapisi.some((z) => z.kind === 'recipe'), false)
})

test('режим ставится ДО проверки ингредиентов — иначе отказ оставил бы карточку с прежним', async () => {
  // Ингредиента нет: saveRecipe обязан отказать, но режим к этому моменту уже записан
  const tx = fakeTx({ ingredients: [] })
  await assert.rejects(() => saveRecipe(tx, 'tort', normalizeRecipe([{ ingredientId: 'net', units: 10 }])))
  assert.equal(rejimIz(tx), 'production')
})

test('окно не может прислать режим: в карточке его больше нет', () => {
  // DTO ещё принимает поле (кассы прежних версий его шлют), но карточка его не пишет:
  // режим задаёт только saveRecipe. Иначе значение из окна перебило бы вычисленное
  const src = readFileSync(join(__dirname, '..', 'src', 'common', 'recipe.ts'), 'utf8')
  assert.ok(src.includes("recipeMode: recipe.length ? 'production' : 'sale'"), 'saveRecipe не ставит режим')
})
