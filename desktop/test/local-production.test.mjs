// ── Выпуск продукции на кассе без интернета (1.8.33) ──
//
// Торт пекут заранее: сырьё по техкарте списывается выпуском (со склада или из магазина),
// а готовый торт встаёт на полку со своей себестоимостью — суммой снятых партий сырья.
// Потом он продаётся как обычный товар: сырьё второй раз не списывается, иначе мука
// уходила бы дважды — и при выпуске, и в чеке.
//
// Отказы проверяем слово в слово: кассир читает их с экрана, и сайт обязан говорить то же
// самое (server/src/production/production.service.ts).
//
// Запуск: npm test (в папке desktop)
import test from 'node:test'
import assert from 'node:assert/strict'
import { matchLocal } from '../src/local/api.mjs'
import { listDocs } from '../src/local/docs.mjs'
import { checkout } from '../src/local/ops/sale.mjs'
import { createProduction, deleteProduction } from '../src/local/ops/production.mjs'
import { pendingOps, touchedBy } from '../src/local/outbox.mjs'
import { rebuildStock, skladUnitsOf, unitsOf } from '../src/local/stock.mjs'
import { ctx, day, NOW, pharmacy, product, refused, row } from '../test-support/pharmacy.mjs'

const ops = (db) => pendingOps(db, 100)
const shelf = (db, id) => unitsOf(db, id, NOW).units
const costC = (db, id) => row(db, 'SELECT costC FROM products WHERE id = ?', id).costC

// Торт «Медовик» из 300 г муки и 4 яиц. Делается заранее — выпуском: свой остаток есть
const tortId = 'tort'
const recipe = [{ ingredientId: 'muka', units: 300 }, { ingredientId: 'yaico', units: 4 }]

function pekarnya({ mode = 'production', tortStock = 0, naPolke = false } = {}) {
  // naPolke — то же сырьё лежит и в магазине: выпуск «из магазина» берёт оттуда
  const muka = product({ id: 'muka', name: 'Мука', unit: 'кг', unitsPerPack: 1000, cost: 6, price: 9, stock: naPolke ? 3 : 0, looseUnits: 0, forSale: false })
  const yaico = product({ id: 'yaico', name: 'Яйцо', unit: 'шт', unitsPerPack: 1, cost: 2, price: 3, stock: naPolke ? 24 : 0, forSale: false })
  const tort = product({
    id: tortId, name: 'Торт медовый', unit: 'шт', unitsPerPack: 1, cost: 0, price: 300,
    stock: tortStock, looseUnits: 0, expiryDate: null, recipe, recipeMode: mode,
  })
  // Сырьё лежит на складе: мука двумя партиями (ближний срок — дороже), яйца одной
  const skladBatches = [
    { id: 'sb-muka-srok', productId: 'muka', units: 2000, cost: 6, expiryDate: day('2027-03-01'), arrivalId: null, createdAt: '2026-09-02T08:00:00.000Z' },
    { id: 'sb-muka-bez', productId: 'muka', units: 5000, cost: 5, expiryDate: null, arrivalId: null, createdAt: '2026-09-01T08:00:00.000Z' },
    { id: 'sb-yaico', productId: 'yaico', units: 30, cost: 2, expiryDate: null, arrivalId: null, createdAt: '2026-09-01T08:00:00.000Z' },
  ]
  return pharmacy({ products: [muka, yaico, tort], skladBatches })
}

test('выпуск со склада: сырьё списано по техкарте, готовое — на полке со своей себестоимостью', () => {
  const db = pekarnya()
  const doc = createProduction(ctx(db), { productId: tortId, units: 5, src: 'sklad' })

  // Мука: 5 × 300 г = 1500 г — вся из партии с ближним сроком (2000 г по 6 за кг) → 9.
  // Яйца: 5 × 4 = 20 шт по 2 → 40. Себестоимость партии — 49
  assert.equal(doc.units, 5)
  assert.equal(doc.src, 'sklad')
  assert.equal(doc.cost, 49)
  assert.equal(doc.name, 'Торт медовый')
  assert.deepEqual(
    doc.items.map((l) => [l.productId, l.units, l.cost]),
    [['muka', 1500, 6], ['yaico', 20, 2]],
  )

  // Торты — на полке, закупочная торта = 49 / 5 = 9,80 за штуку
  assert.equal(shelf(db, tortId), 5)
  assert.equal(costC(db, tortId), 980)
  // Со склада ушло ровно столько, сколько надо; остальное на месте
  assert.equal(skladUnitsOf(db, 'muka'), 5500)
  assert.equal(skladUnitsOf(db, 'yaico'), 10)
  // На полке сырья не было и не появилось: выпуск брал со склада
  assert.equal(shelf(db, 'muka'), 0)

  // Документ лежит в журнале и ждёт отправки, серверу ушло задание
  const [jur] = listDocs(db, 'production', {})
  assert.equal(jur.id, doc.id)
  const [op] = ops(db)
  assert.equal(op.type, 'production')
  assert.deepEqual(op.payload.productId, tortId)
  assert.equal(op.payload.units, 5)
  assert.equal(op.payload.src, 'sklad')
  assert.deepEqual(touchedBy(op).sort(), ['productions', 'products', 'skladBatches'])

  // Пересборка (пришли свежие данные сервера) даёт то же самое
  rebuildStock(db)
  assert.equal(shelf(db, tortId), 5)
  assert.equal(skladUnitsOf(db, 'muka'), 5500)
})

test('выпущенный торт продаётся своим остатком — сырьё второй раз не списывается', () => {
  const db = pekarnya()
  createProduction(ctx(db), { productId: tortId, units: 5, src: 'sklad' })
  const sale = checkout(ctx(db), { payment: 'cash', items: [{ productId: tortId, qty: 2 }] })

  assert.equal(sale.total, 600)
  // Себестоимость — своя, из партии выпуска: 2 × 9,80
  assert.equal(sale.cost, 19.6)
  assert.equal(shelf(db, tortId), 3)
  // Мука и яйца не тронуты: они ушли утром, при выпуске
  assert.equal(skladUnitsOf(db, 'muka'), 5500)
  assert.equal(skladUnitsOf(db, 'yaico'), 10)
})

test('техкарта «собирается при продаже» — выпускать нечего', () => {
  const db = pekarnya({ mode: 'sale' })
  refused(
    () => createProduction(ctx(db), { productId: tortId, units: 5, src: 'sklad' }),
    400,
    '«Торт медовый» собирается при продаже — выпускать его не нужно. Чтобы делать заранее, переключите техкарту на «делается выпуском»',
  )
  assert.equal(skladUnitsOf(db, 'muka'), 7000)
})

test('не хватает сырья — отказ до списания, с подсчётом, на сколько хватит', () => {
  const db = pekarnya()
  // Яиц 30 — хватит на 7 тортов; муки 7000 г — на 23. Просим 10
  refused(
    () => createProduction(ctx(db), { productId: tortId, units: 10, src: 'sklad' }),
    400,
    'Не хватает сырья на складе сырья на 10 шт.\nЯйцо: нужно 40 шт, есть 30 шт\nХватит на 7 шт',
  )
  // Ничего не списалось и ничего не выпустилось
  assert.equal(skladUnitsOf(db, 'muka'), 7000)
  assert.equal(skladUnitsOf(db, 'yaico'), 30)
  assert.equal(shelf(db, tortId), 0)
  assert.equal(ops(db).length, 0)
  assert.equal(listDocs(db, 'production', {}).length, 0)
})

test('сырьё из магазина: «Откуда» — магазин, со склада ничего не уходит', () => {
  const db = pekarnya({ naPolke: true })
  assert.equal(shelf(db, 'muka'), 3000)
  assert.equal(shelf(db, 'yaico'), 24)

  const doc = createProduction(ctx(db), { productId: tortId, units: 5, src: 'shop' })
  assert.equal(doc.src, 'shop')
  assert.equal(shelf(db, 'muka'), 1500)
  assert.equal(shelf(db, 'yaico'), 4)
  // Склад не тронут
  assert.equal(skladUnitsOf(db, 'muka'), 7000)
  assert.equal(skladUnitsOf(db, 'yaico'), 30)
  assert.equal(shelf(db, tortId), 5)
})

test('отмена выпуска: готовое с полки, сырьё — обратно на склад', () => {
  const db = pekarnya()
  const doc = createProduction(ctx(db), { productId: tortId, units: 5, src: 'sklad' })
  const res = deleteProduction(ctx(db), doc.id)
  assert.deepEqual(res, { ok: true, id: doc.id })

  assert.equal(shelf(db, tortId), 0)
  assert.equal(skladUnitsOf(db, 'muka'), 7000)
  assert.equal(skladUnitsOf(db, 'yaico'), 30)
  // Документа в журнале больше нет, серверу ушло удаление
  assert.equal(listDocs(db, 'production', {}).length, 0)
  const del = ops(db).find((o) => o.type === 'production.delete')
  assert.ok(del, 'удаление выпуска должно уйти серверу')
  assert.equal(del.payload.id, doc.id)
})

test('выпущенное уже продали — отменить выпуск нельзя', () => {
  const db = pekarnya()
  const doc = createProduction(ctx(db), { productId: tortId, units: 5, src: 'sklad' })
  checkout(ctx(db), { payment: 'cash', items: [{ productId: tortId, qty: 2 }] })
  refused(
    () => deleteProduction(ctx(db), doc.id),
    400,
    'Выпущенного уже нет на полке: было 5 шт, осталось 3 шт. Отменить выпуск нельзя — спишите или оформите возврат',
  )
  // Ни полка, ни склад не пострадали
  assert.equal(shelf(db, tortId), 3)
  assert.equal(skladUnitsOf(db, 'muka'), 5500)
  assert.equal(listDocs(db, 'production', {}).length, 1)
})

test('тот же запрос пришёл второй раз — второй раз не выпускаем', () => {
  const db = pekarnya()
  const a = createProduction(ctx(db), { clientId: 'prod-1', productId: tortId, units: 5, src: 'sklad' })
  const b = createProduction(ctx(db), { clientId: 'prod-1', productId: tortId, units: 5, src: 'sklad' })
  assert.equal(b.id, a.id)
  assert.equal(shelf(db, tortId), 5)
  assert.equal(skladUnitsOf(db, 'yaico'), 10)
  assert.equal(ops(db).filter((o) => o.type === 'production').length, 1)
})

test('маршруты выпуска: модуль и право', () => {
  const db = pekarnya()
  const call = (method, path, over = {}) => {
    const found = matchLocal(method, path)
    assert.ok(found, `маршрут ${method} ${path} не найден`)
    return found.handler({ db, now: NOW, deviceId: 'kassa-1', query: found.query, params: found.params, body: over.body, user: over.user })
  }
  const pekar = { accountId: 'acc-1', id: 'user-1', name: 'пекарь', role: 'cashier', permissions: ['production.view', 'production.create'] }
  const kassir = { accountId: 'acc-2', id: 'user-2', name: 'kassir', role: 'cashier', permissions: ['pos.sell'] }

  // Журнал пустой, выпуск проходит
  assert.deepEqual(call('GET', '/production', { user: pekar }), [])
  const doc = call('POST', '/production', { user: pekar, body: { productId: tortId, units: 2, src: 'sklad' } })
  assert.equal(doc.units, 2)
  assert.equal(call('GET', '/production', { user: pekar }).length, 1)

  // Кассиру выпуск не положен, а удаление — даже пекарю без права
  refused(() => call('POST', '/production', { user: kassir, body: { productId: tortId, units: 1 } }), 403, 'Недостаточно прав')
  refused(() => call('DELETE', '/production/' + doc.id, { user: pekar }), 403, 'Недостаточно прав')
})
