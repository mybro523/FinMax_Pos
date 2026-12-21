// ── Право на техкарту не должно мешать обычной работе (1.8.49) ──
//
// 1.8.48 дала технарте своё право — и сломала приход: кнопка «Завести и добавить»
// отвечала «Нет права менять техкарту товара» даже владельцу. Причина: карточка товара
// присылает recipe и recipeMode ВСЕГДА, пустыми тоже, а право выключенного модуля
// «Сырьё и состав» не принадлежит никому — даже владельцу. Правило теперь такое:
// отказ только за настоящее изменение техкарты.
//
// Запуск: npm test (в папке server)
require('reflect-metadata')
const test = require('node:test')
const assert = require('node:assert/strict')

const { ProductsController } = require('../dist/products/products.controller')

// Подставной сервис: запоминает, дошло ли дело до записи
function build(tehkarta = { mode: 'sale', keys: [] }) {
  const calls = { created: null, updated: null, sprosili: 0 }
  const svc = {
    create: async (dto) => { calls.created = dto; return { id: 'p-new' } },
    update: async (id, dto) => { calls.updated = { id, dto }; return { id } },
    tehkartaSeychas: async () => { calls.sprosili++; return tehkarta },
  }
  return { c: new ProductsController(svc), calls }
}

const vladelec = (off = []) => ({ role: 'founder', permissions: [], modulesOff: off })
const kassir = (prava, off = []) => ({ role: 'cashier', permissions: prava, modulesOff: off })
// Что шлёт окно товара и приход: техкарта есть в запросе всегда, даже пустая
const karta = (over = {}) => ({ name: 'Хлеб', barcode: '4600000000011', recipe: [], recipeMode: 'sale', ...over })
const TK = [{ ingredientId: 'p-muka', units: 2 }]

test('приход заводит товар: пустая техкарта — не повод для отказа', async () => {
  // Тот самый случай: магазин без «Сырья и состава», владелец жмёт «Завести и добавить»
  const a = build()
  await a.c.create(karta(), vladelec(['raw']))
  assert.ok(a.calls.created, 'товар должен завестись')
  assert.equal(a.calls.sprosili, 0, 'лишнего запроса в базу нет: модуля нет — и техкарты нет')

  // Магазин с «Сырьём», но у кассира права на техкарту нет: обычный товар он заводит
  const b = build()
  await b.c.create(karta(), kassir(['products.create']))
  assert.ok(b.calls.created, 'кассир заводит обычный товар')

  // И у владельца с включённым модулем — тоже
  const d = build()
  await d.c.create(karta(), vladelec())
  assert.ok(d.calls.created)
})

test('заданную техкарту без права не завести', async () => {
  const { c, calls } = build()
  await assert.rejects(
    () => c.create(karta({ recipe: TK, recipeMode: 'production' }), kassir(['products.create'])),
    (e) => /техкарт/i.test(e.message),
  )
  assert.equal(calls.created, null, 'в базу ничего не ушло')
  // С правом — можно
  const s = build()
  await s.c.create(karta({ recipe: TK, recipeMode: 'production' }), kassir(['products.create', 'raw.recipe']))
  assert.ok(s.calls.created)
})

test('правка карточки не трогает техкарту — окно просто вернуло её такой же', async () => {
  // У торта техкарта есть; товаровед меняет цену, окно шлёт состав без изменений
  const bylo = { mode: 'production', keys: ['p-muka:2'] }
  const { c, calls } = build(bylo)
  await c.update('p-tort', { price: 150, recipe: TK, recipeMode: 'production' }, kassir(['products.edit']))
  assert.ok(calls.updated, 'правка цены должна пройти')
})

test('стереть или переделать чужую техкарту без права нельзя', async () => {
  const bylo = { mode: 'production', keys: ['p-muka:2'] }
  // Стереть
  const a = build(bylo)
  await assert.rejects(() => a.c.update('p-tort', { recipe: [], recipeMode: 'sale' }, kassir(['products.edit'])), /техкарт/i)
  assert.equal(a.calls.updated, null)
  // Поменять расход
  const b = build(bylo)
  await assert.rejects(
    () => b.c.update('p-tort', { recipe: [{ ingredientId: 'p-muka', units: 5 }] }, kassir(['products.edit'])),
    /техкарт/i,
  )
  // Поменять только режим списания
  const d = build(bylo)
  await assert.rejects(() => d.c.update('p-tort', { recipeMode: 'sale' }, kassir(['products.edit'])), /техкарт/i)
  // А с правом — всё это можно
  const s = build(bylo)
  await s.c.update('p-tort', { recipe: [], recipeMode: 'sale' }, kassir(['products.edit', 'raw.recipe']))
  assert.ok(s.calls.updated)
})

test('модуль «Сырьё и состав» выключен — техкарту никто не стережёт', async () => {
  // Права выключенного модуля нет ни у кого, и владелец не должен упираться в него
  const bylo = { mode: 'production', keys: ['p-muka:2'] }
  const { c, calls } = build(bylo)
  await c.update('p-tort', { price: 200, recipe: [], recipeMode: 'sale' }, vladelec(['raw']))
  assert.ok(calls.updated, 'с выключенным модулем карточка правится как обычная')
})

test('запроса в базу нет, когда техкарту вообще не присылали', async () => {
  const { c, calls } = build()
  await c.update('p-1', { price: 10 }, kassir(['products.edit']))
  assert.ok(calls.updated)
  assert.equal(calls.sprosili, 0, 'правка цены не должна читать техкарту')
})
