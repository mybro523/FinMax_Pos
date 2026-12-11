// ── Товары: сервер досылает изменения, а не весь список (1.8.35) ──
//
// В магазине с 11 000 товаров список весит около четырёх мегабайт, а сайт забирал его
// целиком при каждом опросе — каждые восемь секунд и на каждую продажу. Теперь сайт
// называет отметку прошлого ответа, и сервер отдаёт только изменившиеся карточки.
//
// Правила, которые нельзя нарушить молча:
//   • отметки нет (первый раз) — отдаём весь список и называем новую отметку;
//   • отметка есть — только изменения; чего в базе уже нет, уходит в remove;
//   • отметка старше подчищенного журнала — весь список заново, иначе сайт
//     остался бы с товарами, которых нет;
//   • изменилось слишком много (загрузили прайс) — проще отдать всё.
//
// Запуск: npm test (в папке server)
require('reflect-metadata')
const test = require('node:test')
const assert = require('node:assert/strict')

const { ProductsService } = require('../dist/products/products.service')

// База в памяти: горизонт транзакций, журнал изменений, отметки и сами товары
function fakeDb({ products = [], log = [], meta = {}, horizon = 500n } = {}) {
  const zapisano = { ...meta }
  const sprosheno = [] // с какой отметки сервис спросил журнал
  const tx = {
    // Запрос приходит шаблоном: строки отдельно, подставленные значения отдельно.
    // Отметку берём именно из подстановки — ту, что посчитал сам сервис
    $queryRaw: async (strings, ...values) => {
      const sql = Array.isArray(strings) ? strings.join(' ') : String(strings)
      if (sql.includes('txid_snapshot_xmin')) return [{ horizon }]
      if (sql.includes('ChangeLog')) {
        const since = values[0]
        sprosheno.push(since)
        return [...new Set(log.filter((r) => r.txid >= since).map((r) => r.rowId))].map((rowId) => ({ rowId }))
      }
      return []
    },
    syncMeta: { findMany: async ({ where }) => Object.entries(zapisano).filter(([k]) => where.key.in.includes(k)).map(([key, value]) => ({ key, value })) },
    product: {
      findMany: async ({ where } = {}) => {
        const ids = where?.id?.in
        return (ids ? products.filter((p) => ids.includes(p.id)) : [...products]).map((p) => ({ ...p }))
      },
    },
  }
  const prisma = {
    $transaction: async (fn) => fn(tx),
    syncMeta: { upsert: async ({ where, update }) => void (zapisano[where.key] = update.value) },
  }
  return { prisma, zapisano, sprosheno }
}

const sluzhba = (db) => new ProductsService(db.prisma)

const TOVARY = [
  { id: 'a', name: 'Аспирин', stock: 3 },
  { id: 'n', name: 'Нурофен', stock: 5 },
  { id: 'c', name: 'Цитрамон', stock: 1 },
]

test('первый раз: отдаём весь список и называем отметку', async () => {
  const db = fakeDb({ products: TOVARY })
  const res = await sluzhba(db).changedSince('0')
  assert.equal(res.full, true)
  assert.equal(res.upsert.length, 3)
  assert.deepEqual(res.remove, [])
  assert.equal(res.cursor, '500')
  assert.equal(res.poryadok, 'name', 'сайт не узнает, по чему список упорядочен, и вставит новый товар не туда')
  assert.equal(db.zapisano['cursor:web'], '500', 'отметка не записана — следующий ответ будет полным зря')
})

test('отметка есть: приходят только изменившиеся карточки', async () => {
  const db = fakeDb({
    products: TOVARY,
    log: [{ txid: 300n, rowId: 'n' }, { txid: 310n, rowId: 'c' }],
    meta: { 'cursor:web': '400' },
  })
  const res = await sluzhba(db).changedSince('200')
  assert.equal(res.full, false)
  assert.deepEqual(db.sprosheno, [200n], 'журнал спросили не с той отметки')
  assert.deepEqual(res.upsert.map((p) => p.id).sort(), ['c', 'n'])
  assert.deepEqual(res.remove, [])
})

test('товар удалили — его номер приходит в remove', async () => {
  const db = fakeDb({
    products: TOVARY,
    log: [{ txid: 300n, rowId: 'udalennyy' }],
    meta: { 'cursor:web': '400' },
  })
  const res = await sluzhba(db).changedSince('200')
  assert.deepEqual(res.upsert, [])
  assert.deepEqual(res.remove, ['udalennyy'])
})

test('отметка старше подчищенного журнала — весь список заново', async () => {
  const db = fakeDb({ products: TOVARY, meta: { 'cursor:web': '400', prunedTxid: '250' } })
  const res = await sluzhba(db).changedSince('200')
  assert.equal(res.full, true, 'досылать было нечем, а сервер промолчал')
  assert.equal(res.upsert.length, 3)
})

test('отметка «из будущего» (базу подняли из копии) — весь список заново', async () => {
  const db = fakeDb({ products: TOVARY, meta: { 'cursor:web': '400' } })
  const res = await sluzhba(db).changedSince('900')
  assert.equal(res.full, true)
})

test('сервер такой отметки не выдавал — весь список заново', async () => {
  const db = fakeDb({ products: TOVARY, log: [{ txid: 300n, rowId: 'n' }] })
  const res = await sluzhba(db).changedSince('200')
  assert.equal(res.full, true, 'приняли отметку, которой не выдавали')
})
