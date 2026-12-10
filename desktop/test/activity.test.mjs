// ── История активности кассы ──
// Журнал пишется из одной точки (шлюза) после удачного запроса. Здесь проверяем главное:
// что попадает в журнал, что нет, и что удаление документа НЕ оставляет следа — иначе
// владелец, убрав ошибочный расход, всё равно видел бы его в истории.
import test from 'node:test'
import assert from 'node:assert/strict'
import { openDb } from '../src/local/db.mjs'
import { PHARMACY_SCHEMA } from '../src/local/schema.mjs'
import { dropDoc, listActivity, logActivity, opisat } from '../src/local/activity.mjs'

const db = () => openDb(':memory:', PHARMACY_SCHEMA)
const KASSIR = { id: 'u1', name: 'Анвар' }
const zapisat = (d, method, route, body, data, now = Date.parse('2026-12-03T10:00:00Z')) =>
  logActivity(d, { method, route, body, data, user: KASSIR, now })

test('чтение в журнал не попадает', () => {
  assert.equal(opisat('GET', '/sales', null, null), null)
  assert.equal(opisat('GET', '/expenses', null, null), null)
})

test('вход и служебное не записываются', () => {
  for (const r of ['/auth/login', '/activity', '/backup/now', '/print/test', '/standalone/setup']) {
    assert.equal(opisat('POST', r, {}, { id: 'x' }), null, r)
  }
})

test('расход: раздел, сумма и документ — по нему потом удаляют', () => {
  const z = opisat('POST', '/expenses', { amount: 500 }, { id: 'exp1', category: 'Аренда', amount: 500 })
  assert.equal(z.section, 'expense')
  assert.equal(z.kind, 'expense.create')
  assert.equal(z.docId, 'exp1')
  assert.equal(z.doc, true)
  assert.equal(z.amount, 500)
  assert.match(z.title, /Расход «Аренда»/)
})

test('продажа: номер берётся из вложенного документа', () => {
  const z = opisat('POST', '/sales', {}, { sale: { id: 'sale77', total: 250 } })
  assert.equal(z.section, 'sale')
  assert.equal(z.docId, 'sale77')
  assert.equal(z.amount, 250)
})

test('правка справочника: документа нет, но номер записи храним — по нему отменяют правку', () => {
  const z = opisat('PATCH', '/products/par1', { price: 10 }, { id: 'par1', name: 'Парацетамол' })
  assert.equal(z.section, 'product')
  assert.equal(z.doc, false)
  assert.equal(z.docId, 'par1')
})

test('поставщики из Excel: в журнале видно число — как на сервере', () => {
  const z = opisat('POST', '/suppliers/import', { suppliers: [{ name: 'A' }] }, { created: 135, existed: 2, dropped: 1 })
  assert.equal(z.section, 'supplier')
  assert.equal(z.kind, 'supplier.create')
  assert.equal(z.title, 'Поставщики из Excel — заведено 135')
  assert.equal(z.doc, false)
  assert.equal(z.docId, null)
  assert.equal(opisat('POST', '/suppliers/import', {}, { created: 0, existed: 135, dropped: 0 }).title, 'Поставщики из Excel — заведено 0')
  // Обычное заведение поставщика этим не затронуто
  assert.equal(opisat('POST', '/suppliers', { name: 'Опт-Маркет' }, { id: 's1', name: 'Опт-Маркет' }).title, 'Поставщик «Опт-Маркет» — заведено')
})

test('служебный хвост адреса за номер документа не принимается', () => {
  assert.equal(opisat('POST', '/inventory/inv12345/apply', {}, null).docId, 'inv12345')
  assert.equal(opisat('POST', '/shifts/close', {}, null).docId, null)
})

test('журнал пишется и листается свежими вперёд', () => {
  const d = db()
  zapisat(d, 'POST', '/expenses', {}, { id: 'e1', category: 'Аренда', amount: 500 }, Date.parse('2026-12-03T10:00:00Z'))
  zapisat(d, 'POST', '/incomes', {}, { id: 'i1', category: 'Услуги', amount: 300 }, Date.parse('2026-12-03T11:00:00Z'))
  const { rows, more } = listActivity(d, {})
  assert.equal(more, false)
  assert.deepEqual(rows.map((r) => r.section), ['income', 'expense'], 'свежие первыми')
  assert.equal(rows[0].userName, 'Анвар')
  assert.equal(rows[1].amount, 500)
})

test('отбор по разделу и поиск по названию', () => {
  const d = db()
  zapisat(d, 'POST', '/expenses', {}, { id: 'e1', category: 'Аренда', amount: 500 })
  zapisat(d, 'POST', '/expenses', {}, { id: 'e2', category: 'Зарплата', amount: 900 })
  zapisat(d, 'POST', '/incomes', {}, { id: 'i1', category: 'Услуги', amount: 300 })
  assert.equal(listActivity(d, { section: 'expense' }).rows.length, 2)
  assert.equal(listActivity(d, { q: 'Аренда' }).rows.length, 1)
  assert.equal(listActivity(d, { q: 'неттакого' }).rows.length, 0)
})

test('удалили документ — следов в журнале не осталось', () => {
  const d = db()
  zapisat(d, 'POST', '/expenses', {}, { id: 'e1', category: 'Аренда', amount: 500 })
  zapisat(d, 'PATCH', '/expenses/e1', {}, { id: 'e1', category: 'Аренда', amount: 700 })
  assert.equal(listActivity(d, {}).rows.length, 2, 'заведение и правка')
  // Удаление не добавляет строку «удалено», а снимает все строки про этот документ
  zapisat(d, 'DELETE', '/expenses/e1', null, null)
  assert.equal(listActivity(d, {}).rows.length, 0, 'ни одной записи про удалённый расход')
})

test('удаление справочника остаётся в журнале: там удалять нечего', () => {
  const d = db()
  zapisat(d, 'DELETE', '/products/par1', null, null)
  const { rows } = listActivity(d, {})
  assert.equal(rows.length, 1)
  assert.equal(rows[0].kind, 'product.delete')
})

test('страница и продолжение: before отдаёт то, что старее', () => {
  const d = db()
  for (let i = 0; i < 5; i++) {
    zapisat(d, 'POST', '/expenses', {}, { id: `e${i}`, category: `Ст${i}`, amount: 10 + i }, Date.parse('2026-12-03T10:00:00Z') + i * 60000)
  }
  const first = listActivity(d, { limit: 2 })
  assert.equal(first.rows.length, 2)
  assert.equal(first.more, true)
  const next = listActivity(d, { limit: 2, before: first.rows[1].id })
  assert.equal(next.rows.length, 2)
  assert.equal(
    new Set([...first.rows, ...next.rows].map((r) => r.id)).size,
    4,
    'страницы не повторяют друг друга',
  )
})

test('сбой журнала не роняет работу кассы', () => {
  const d = db()
  d.prepare('DROP TABLE activity').run()
  // Таблицы нет — запись молча не происходит, но исключение наружу не летит
  assert.doesNotThrow(() => logActivity(d, { method: 'POST', route: '/expenses', body: {}, data: { id: 'e1' }, user: KASSIR, now: Date.now() }))
  assert.doesNotThrow(() => dropDoc(d, 'e1'))
})
