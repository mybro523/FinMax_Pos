// ── Касса отдаёт окну изменения товаров, а не весь список (1.8.35) ──
//
// Окно программы спрашивает товары каждые восемь секунд. В магазине с 11 000 товаров
// это мегабайты, которые собираются и пересылаются заново, даже когда не менялось
// ничего, — на этом окно и подтормаживало.
//
// Правила, которые нельзя нарушить молча:
//   • отметка не названа — отдаём список, как раньше (так просят старые окна);
//   • отметка та же, что и в прошлый раз, — изменений нет, список не пересобираем;
//   • что-то записали в базу — отметка другая, и список приходит целиком.
//
// Запуск: npm test (в папке desktop)
import test from 'node:test'
import assert from 'node:assert/strict'
import { matchLocal } from '../src/local/api.mjs'
import { productsSince } from '../src/local/catalog.mjs'
import { createProduct } from '../src/local/ops/products.mjs'
import { ctx, NOW, pharmacy, product } from '../test-support/pharmacy.mjs'

const TOVARY = [product({ id: 'p1', name: 'Аспирин' }), product({ id: 'p2', name: 'Нурофен' })]

test('отметка не названа — список целиком, как раньше', () => {
  const db = pharmacy({ products: TOVARY })
  const { handler, query } = matchLocal('GET', '/products')
  const res = handler({ ...ctx(db), query: query || {} })
  assert.ok(Array.isArray(res), 'ответ перестал быть списком — старые окна его не поймут')
  assert.equal(res.length, 2)
})

test('отметка та же — изменений нет, список не пересобираем', () => {
  const db = pharmacy({ products: TOVARY })
  const pervyy = productsSince(db, NOW, '0')
  assert.equal(pervyy.full, true)
  assert.equal(pervyy.upsert.length, 2)
  assert.ok(pervyy.cursor, 'отметку не назвали')

  const vtoroy = productsSince(db, NOW, pervyy.cursor)
  assert.equal(vtoroy.full, false)
  assert.deepEqual(vtoroy.upsert, [])
  assert.deepEqual(vtoroy.remove, [])
  assert.equal(vtoroy.cursor, pervyy.cursor, 'отметка поехала там, где ничего не менялось')
})

test('завели товар — отметка другая, и список приходит целиком', () => {
  const db = pharmacy({ products: TOVARY })
  const bylo = productsSince(db, NOW, '0')
  createProduct(ctx(db), { name: 'Цитрамон', barcode: '4600000009999', price: 10, cost: 5 })
  const stalo = productsSince(db, NOW, bylo.cursor)
  assert.equal(stalo.full, true, 'новый товар не доехал бы до окна')
  assert.equal(stalo.upsert.length, 3)
  assert.notEqual(stalo.cursor, bylo.cursor)
})

test('через локальный сервер: окно просит «since» и получает изменения', () => {
  const db = pharmacy({ products: TOVARY })
  const { handler, query } = matchLocal('GET', '/products?since=0')
  const c = ctx(db)
  const pervyy = handler({ ...c, query })
  assert.equal(pervyy.full, true)
  const { handler: h2, query: q2 } = matchLocal('GET', `/products?since=${pervyy.cursor}`)
  const vtoroy = h2({ ...c, query: q2 })
  assert.equal(vtoroy.full, false)
  assert.deepEqual(vtoroy.upsert, [])
})
