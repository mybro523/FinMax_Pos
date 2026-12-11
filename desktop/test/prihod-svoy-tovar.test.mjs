// ── Приход товара, который делают сами, на кассе без интернета (1.8.36) ──
//
// Отдельной накладной «Выпуск продукции» больше нет: торт оформляют обычным приходом, а
// сырьё по техкарте уходит со склада само. Касса без связи делает то же, что сайт:
//   • сырьё списывается со СКЛАДА, себестоимость торта — сумма снятых партий;
//   • строка торта в сумму накладной и в долг поставщику не идёт;
//   • не хватает сырья — приход не проводится, и слова отказа те же, что у сервера;
//   • серверу уходят ДВЕ операции: приход и выпуск, подписанный этим приходом, —
//     иначе удаление прихода на сайте не нашло бы выпуск и не вернуло бы сырьё.
//
// Запуск: npm test (в папке desktop)
import test from 'node:test'
import assert from 'node:assert/strict'
import { createArrival } from '../src/local/ops/arrival.mjs'
import { listDocs } from '../src/local/docs.mjs'
import { pendingOps } from '../src/local/outbox.mjs'
import { skladUnitsOf, unitsOf } from '../src/local/stock.mjs'
import { ctx, day, NOW, pharmacy, product, refused, row } from '../test-support/pharmacy.mjs'

const ops = (db) => pendingOps(db, 100)
const shelf = (db, id) => unitsOf(db, id, NOW).units
const costC = (db, id) => row(db, 'SELECT costC FROM products WHERE id = ?', id).costC

const tortId = 'tort'
const recipe = [{ ingredientId: 'muka', units: 300 }, { ingredientId: 'yaico', units: 4 }]

// Торт «Медовик» из 300 г муки и 4 яиц. Сырьё — на складе, мука двумя партиями
function pekarnya({ mode = 'production', muki = 7000 } = {}) {
  const muka = product({ id: 'muka', name: 'Мука', unit: 'кг', unitsPerPack: 1000, cost: 6, price: 9, stock: 0, looseUnits: 0, forSale: false })
  const yaico = product({ id: 'yaico', name: 'Яйцо', unit: 'шт', unitsPerPack: 1, cost: 2, price: 3, stock: 0, forSale: false })
  const soda = product({ id: 'soda', name: 'Сода', unit: 'шт', unitsPerPack: 1, cost: 3, price: 5, stock: 0 })
  const tort = product({
    id: tortId, name: 'Торт медовый', unit: 'шт', unitsPerPack: 1, cost: 0, price: 300,
    stock: 0, looseUnits: 0, expiryDate: null, recipe, recipeMode: mode,
  })
  const skladBatches = [
    { id: 'sb-muka-srok', productId: 'muka', units: Math.min(2000, muki), cost: 6, expiryDate: day('2027-03-01'), arrivalId: null, createdAt: '2026-09-02T08:00:00.000Z' },
    ...(muki > 2000
      ? [{ id: 'sb-muka-bez', productId: 'muka', units: muki - 2000, cost: 5, expiryDate: null, arrivalId: null, createdAt: '2026-09-01T08:00:00.000Z' }]
      : []),
    { id: 'sb-yaico', productId: 'yaico', units: 30, cost: 2, expiryDate: null, arrivalId: null, createdAt: '2026-09-01T08:00:00.000Z' },
  ]
  return pharmacy({ products: [muka, yaico, soda, tort], skladBatches })
}

test('приход торта: сырьё ушло со склада, торт на полке со своей себестоимостью', () => {
  const db = pekarnya()
  const doc = createArrival(ctx(db), { items: [{ productId: tortId, qty: 5, cost: 0 }] })

  // Мука: 5 × 300 г = 1500 г из партии с ближним сроком (6 за кг) → 9.
  // Яйца: 20 шт по 2 → 40. Итого 49 на пять тортов — по 9,80 за штуку
  assert.equal(skladUnitsOf(db, 'muka'), 5500)
  assert.equal(skladUnitsOf(db, 'yaico'), 10)
  assert.equal(shelf(db, tortId), 5)
  assert.equal(costC(db, tortId), 980)

  // За свой торт поставщику платить некому — накладная на нуль, а себестоимость в строке есть
  assert.equal(doc.total, 0)
  assert.equal(doc.items.length, 1)
  assert.equal(doc.items[0].cost, 9.8)

  // Выпуск записан документом и подписан этим приходом
  const vypuski = listDocs(db, 'production', {})
  assert.equal(vypuski.length, 1)
  assert.equal(vypuski[0].clientId, `${doc.id}:v0`)
  assert.equal(vypuski[0].cost, 49)
})

test('серверу уходят две операции: приход и выпуск с ключом этого прихода', () => {
  const db = pekarnya()
  const doc = createArrival(ctx(db), { items: [{ productId: tortId, qty: 5, cost: 0 }] })

  const zadaniya = ops(db)
  assert.deepEqual(zadaniya.map((o) => o.type).sort(), ['arrival', 'production'])
  const vypusk = zadaniya.find((o) => o.type === 'production')
  assert.equal(vypusk.payload.clientId, `${doc.id}:v0`)
  assert.equal(vypusk.payload.productId, tortId)
  assert.equal(vypusk.payload.units, 5)
  assert.equal(vypusk.payload.src, 'sklad')
  // Приход серверу уходит со своей суммой — тортовая строка в неё не входит
  const prihod = zadaniya.find((o) => o.type === 'arrival')
  assert.equal(prihod.payload.arrival.total, 0)
  assert.equal(prihod.payload.arrival.id, doc.id)
})

test('смешанная накладная: в сумму идёт только купленное', () => {
  const db = pekarnya()
  const doc = createArrival(ctx(db), { items: [{ productId: tortId, qty: 5, cost: 0 }, { productId: 'soda', qty: 10, cost: 4 }] })

  assert.equal(doc.total, 40)
  assert.equal(shelf(db, 'soda'), 10)
  assert.equal(shelf(db, tortId), 5)
})

test('не хватает сырья — приход не проводится, и сказано, чего не хватает', () => {
  const db = pekarnya({ muki: 1000 })
  refused(
    () => createArrival(ctx(db), { items: [{ productId: tortId, qty: 5, cost: 0 }] }),
    400,
    'Не хватает сырья на складе на 5 шт.\nМука: нужно 1,5 кг, есть 1 кг\nХватит на 3 шт',
  )
  // Ни склад, ни полка не тронуты, и серверу ничего не ушло
  assert.equal(skladUnitsOf(db, 'muka'), 1000)
  assert.equal(skladUnitsOf(db, 'yaico'), 30)
  assert.equal(shelf(db, tortId), 0)
  assert.equal(ops(db).length, 0)
  assert.equal(listDocs(db, 'arrival', {}).length, 0)
})

test('свой товар на склад не приходит: готовое встаёт на полку магазина', () => {
  const db = pekarnya()
  refused(
    () => createArrival(ctx(db), { place: 'sklad', items: [{ productId: tortId, qty: 5, cost: 0 }] }),
    400,
    'Товар из своего сырья приходит только в магазин — сырьё берётся со склада, а готовое встаёт на полку',
  )
  assert.equal(skladUnitsOf(db, 'muka'), 7000)
})

test('собираемый в чеке товар приход не трогает: сырьё спишет продажа', () => {
  const db = pekarnya({ mode: 'sale' })
  const doc = createArrival(ctx(db), { items: [{ productId: tortId, qty: 5, cost: 100 }] })

  assert.equal(doc.total, 500)
  assert.equal(shelf(db, tortId), 5)
  assert.equal(skladUnitsOf(db, 'muka'), 7000)
  assert.equal(listDocs(db, 'production', {}).length, 0)
})
