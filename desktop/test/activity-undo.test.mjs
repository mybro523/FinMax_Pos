// ── Удаление любой записи из истории активности (1.8.34) ──
//
// Владелец находит в истории ошибочную запись и убирает её. Главное, что здесь
// проверяется, — что после этого правда одна: нет записи в истории и нет её следа в
// данных. Три пути: документ удаляется своим разделом, правка справочника отменяется
// снимком «как было», а чего касса не умеет — уходит на сервер (или честный отказ,
// если сервера у магазина нет).
//
// Запуск: npm test (в папке desktop)
import test from 'node:test'
import assert from 'node:assert/strict'
import { matchLocal } from '../src/local/api.mjs'
import { listActivity, logActivity, snapshotRef } from '../src/local/activity.mjs'
import { recipeOf } from '../src/local/catalog.mjs'
import { listDocs } from '../src/local/docs.mjs'
import { undoActivity } from '../src/local/ops/activityundo.mjs'
import { applyPull } from '../src/local/snapshot.mjs'
import { createExpense } from '../src/local/ops/expense.mjs'
import { payDebt } from '../src/local/ops/customer.mjs'
import { createProduct, deleteProduct, updateProduct } from '../src/local/ops/products.mjs'
import { deleteCategory, updateCategory } from '../src/local/ops/refs.mjs'
import { openShift } from '../src/local/ops/shift.mjs'
import { updateSupplier } from '../src/local/ops/supplierops.mjs'
import { ctx, customer, pharmacy, product, refused, row } from '../test-support/pharmacy.mjs'

// Запрос теми же шагами, что делает шлюз: снимок «как было» → обработчик → журнал
function zapros(db, c, method, route, fn, body = null) {
  const before = snapshotRef(db, method, route)
  const data = fn()
  logActivity(db, { method, route, body, data, user: c.user, now: c.now, before })
  return data
}
const istoriya = (db) => listActivity(db, {}).rows
const posledniy = (db) => istoriya(db)[0]
// Владелец убирает запись из истории
const ubrat = (c, id, over = {}) => undoActivity({ ...c, query: {}, ...over }, id, matchLocal)

const shop = (snap) => pharmacy({ products: [product({ id: 'nur-0000000001', name: 'Нурофен', barcode: '4600000000017', cost: 100, price: 150, stock: 10 })], ...snap })

test('заведённый по ошибке товар убирается вместе со своей записью', () => {
  const db = shop()
  const c = ctx(db)
  const p = zapros(db, c, 'POST', '/products', () => createProduct(c, { name: 'Лишний', barcode: '4600000000099', price: 10, cost: 5 }))
  const z = posledniy(db)
  assert.equal(z.section, 'product')
  assert.equal(z.docId, p.id, 'номер товара в записи — по нему и отменяют')

  ubrat(c, z.id)
  assert.equal(row(db, 'SELECT 1 AS x FROM products WHERE id = ?', p.id), undefined, 'товара нет')
  assert.equal(istoriya(db).length, 0, 'и записи о нём нет')
})

test('неверная цена: отмена возвращает прежнюю, а не «похожую»', () => {
  const db = shop()
  const c = ctx(db)
  zapros(db, c, 'PATCH', '/products/nur-0000000001', () => updateProduct(c, 'nur-0000000001', { price: 999, minStock: 7 }), { price: 999 })
  assert.equal(row(db, 'SELECT priceC FROM products WHERE id = ?', 'nur-0000000001').priceC, 99900)

  ubrat(c, posledniy(db).id)
  const back = row(db, 'SELECT priceC, minStock FROM products WHERE id = ?', 'nur-0000000001')
  assert.equal(back.priceC, 15000, 'цена вернулась')
  assert.equal(back.minStock, 0, 'и остальные поля тоже')
  assert.equal(istoriya(db).length, 0)
})

test('техкарта возвращается вместе с карточкой (1.8.33)', () => {
  const db = shop()
  const c = ctx(db)
  const cake = createProduct(c, { name: 'Торт', barcode: '4600000000105', price: 300, cost: 0, recipe: [{ ingredientId: 'nur-0000000001', units: 2 }] })
  zapros(db, c, 'PATCH', `/products/${cake.id}`, () => updateProduct(c, cake.id, { recipe: [{ ingredientId: 'nur-0000000001', units: 9 }] }))
  assert.deepEqual(recipeOf(db, cake.id), [{ ingredientId: 'nur-0000000001', units: 9 }])

  ubrat(c, posledniy(db).id)
  assert.deepEqual(recipeOf(db, cake.id), [{ ingredientId: 'nur-0000000001', units: 2 }], 'сырьё вернулось в прежнем количестве')
})

test('удалённая категория возвращается со своим прежним номером', () => {
  const db = shop()
  const c = ctx(db)
  zapros(db, c, 'DELETE', '/categories/cat2', () => deleteCategory(c, 'cat2'))
  assert.equal(row(db, 'SELECT 1 AS x FROM categories WHERE id = ?', 'cat2'), undefined)

  ubrat(c, posledniy(db).id)
  const back = row(db, 'SELECT id, name FROM categories WHERE id = ?', 'cat2')
  assert.equal(back?.name, 'Перевязка', 'категория на месте, номер тот же — товары её не потеряли')
  assert.equal(istoriya(db).length, 0)
})

test('переименование категории и поставщика отменяется', () => {
  const db = shop()
  const c = ctx(db)
  zapros(db, c, 'PATCH', '/categories/cat1', () => updateCategory(c, 'cat1', { name: 'Пилюли' }))
  ubrat(c, posledniy(db).id)
  assert.equal(row(db, 'SELECT name FROM categories WHERE id = ?', 'cat1').name, 'Таблетки')

  zapros(db, c, 'PATCH', '/suppliers/sup-1', () => updateSupplier(c, 'sup-1', { name: 'Не тот', phone: '', note: '' }))
  ubrat(c, posledniy(db).id)
  assert.equal(row(db, 'SELECT name, phone FROM suppliers WHERE id = ?', 'sup-1').name, 'Опт-Маркет')
  assert.equal(row(db, 'SELECT phone FROM suppliers WHERE id = ?', 'sup-1').phone, '+992 900 11 22 33', 'телефон не потёрся')
})

test('удалённый товар возвращается на место — с тем же номером', () => {
  const db = shop()
  const c = ctx(db)
  zapros(db, c, 'DELETE', '/products/nur-0000000001', () => deleteProduct(c, 'nur-0000000001'))
  assert.equal(row(db, 'SELECT 1 AS x FROM products WHERE id = ?', 'nur-0000000001'), undefined)
  ubrat(c, posledniy(db).id)
  const back = row(db, 'SELECT id, name, priceC FROM products WHERE id = ?', 'nur-0000000001')
  assert.equal(back?.name, 'Нурофен')
  assert.equal(back.priceC, 15000)
})

test('расход удаляется своим разделом: ни в деньгах, ни в истории следа нет', () => {
  const db = shop()
  const c = ctx(db)
  const e = zapros(db, c, 'POST', '/expenses', () => createExpense(c, { category: 'Аренда', amount: 1500, date: '2026-10-01' }))
  zapros(db, c, 'PATCH', `/expenses/${e.id}`, () => ({ id: e.id }))
  assert.equal(istoriya(db).length, 2)

  ubrat(c, posledniy(db).id)
  assert.equal(listDocs(db, 'expense', {}).filter((d) => !d.__deleted).length, 0, 'расхода нет')
  assert.equal(istoriya(db).length, 0, 'обе записи про него сняты')
})

test('смена и погашение долга: касса просит сервер, а без сервера отказывает честно', () => {
  const db = shop({ customers: [customer({ id: 'c1', name: 'Фируз', debt: 500 })] })
  const c = ctx(db)
  const s = zapros(db, c, 'POST', '/shifts/open', () => openShift(c, { openingCash: 100 }))
  const zs = posledniy(db)
  assert.equal(zs.section, 'shift')
  assert.deepEqual(ubrat(c, zs.id), { __remote: true, __path: `/shifts/${s.id}`, __dropDoc: s.id })
  refused(() => ubrat(c, zs.id, { standalone: true }), 400, 'Без сервера такую запись вернуть нельзя. Строку можно убрать из истории.')
  assert.equal(istoriya(db).length, 1, 'пока сервер не ответил, строка на месте')

  const pay = zapros(db, c, 'POST', '/customers/c1/pay', () => payDebt(c, 'c1', { amount: 200 }))
  const zp = istoriya(db).find((r) => r.section === 'debtpay')
  assert.ok(zp, 'погашение долга записано')
  assert.equal(zp.section, 'debtpay', 'погашение долга — свой раздел, а не «покупатель заведён»')
  assert.equal(zp.docId, pay.paymentId)
  assert.deepEqual(ubrat(c, zp.id), { __remote: true, __path: `/payments/${pay.paymentId}`, __dropDoc: pay.paymentId })
})

test('запись сделана до обновления — честный отказ, а не наугад', () => {
  const db = shop()
  const c = ctx(db)
  // Строка старого образца: снимка «как было» у неё нет
  logActivity(db, { method: 'PATCH', route: '/products/nur-0000000001', data: { id: 'nur-0000000001', name: 'Нурофен' }, user: c.user, now: c.now })
  refused(() => ubrat(c, posledniy(db).id), 400, 'Эта запись сделана до обновления программы: прежних значений у кассы нет. Строку можно убрать из истории.')
  assert.equal(row(db, 'SELECT priceC FROM products WHERE id = ?', 'nur-0000000001').priceC, 15000, 'данные не тронуты')
})

test('правку сотрудника касса не отменяет — говорит об этом прямо', () => {
  const db = shop()
  const c = ctx(db)
  logActivity(db, { method: 'PATCH', route: '/users/u5', data: { id: 'u5', name: 'Анвар' }, user: c.user, now: c.now })
  refused(() => ubrat(c, posledniy(db).id), 400, 'Такую запись касса вернуть не может — это делает сервер магазина. Строку можно убрать из истории.')
})

test('«убрать только строку» не меняет данные', () => {
  const db = shop()
  const c = ctx(db)
  zapros(db, c, 'PATCH', '/products/nur-0000000001', () => updateProduct(c, 'nur-0000000001', { price: 999 }), { price: 999 })
  const z = posledniy(db)
  undoActivity({ ...c, query: { row: '1' } }, z.id, matchLocal)
  assert.equal(istoriya(db).length, 0, 'строки нет')
  assert.equal(row(db, 'SELECT priceC FROM products WHERE id = ?', 'nur-0000000001').priceC, 99900, 'цена осталась как была')
})

test('на соседней кассе чеки не удаляют: главный о таком не узнает', () => {
  const db = shop()
  const c = ctx(db)
  logActivity(db, { method: 'POST', route: '/sales', data: { sale: { id: 'sale1', total: 150 } }, user: c.user, now: c.now })
  refused(() => ubrat(c, posledniy(db).id, { standalone: true, register: true }), 400, 'Такие записи удаляют на главном компьютере магазина')
})

test('номера строк журнала чужими не бывают: нет такой — так и сказано', () => {
  const db = shop()
  refused(() => ubrat(ctx(db), 'net-takoy'), 404, 'Запись не найдена')
})

test('документ удалили на сайте — его строки уходят и из истории этой кассы', () => {
  const db = shop()
  const c = ctx(db)
  const e = zapros(db, c, 'POST', '/expenses', () => createExpense(c, { category: 'Аренда', amount: 500, date: '2026-10-01' }))
  assert.equal(istoriya(db).length, 1)
  // Сервер прислал: такого расхода у него больше нет (его убрали на сайте)
  applyPull(db, { full: false, cursor: '100', data: { expenses: { upsert: [], remove: [e.id] } } }, { now: c.now })
  assert.equal(istoriya(db).length, 0, 'следов удалённого расхода не осталось и здесь')
})
