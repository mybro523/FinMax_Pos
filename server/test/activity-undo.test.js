// ── Удаление любой записи из истории активности (1.8.34) ──
//
// Владелец находит в журнале ошибку и убирает её. Обещание простое: после этого правды
// две не бывает — нет записи в журнале и нет её следа в данных. Здесь проверяется
// развилка, на которой всё держится:
//   • документ передаётся своему разделу (его правила удаления уже написаны там);
//   • «заведено» отменяется удалением заведённого, тем же разделом;
//   • «изменено» возвращает прежние значения из снимка «как было»;
//   • «удалено» возвращает запись вместе с её прежним номером — на номер ссылаются документы;
//   • чего отменить нечем, честно говорит об этом: строку можно убрать из журнала.
//
// Запуск: npm test (в папке server)
require('reflect-metadata')
const test = require('node:test')
const assert = require('node:assert/strict')
const { Prisma } = require('@prisma/client')

const { UndoService } = require('../dist/activity/undo.service')
const { DocsService } = require('../dist/activity/docs.service')
const { ProductsService } = require('../dist/products/products.service')
const { SuppliersService } = require('../dist/suppliers/suppliers.service')

// Отказ с ожидаемым началом текста: текст читает владелец, и он должен объяснять, что делать
async function refused(fn, part) {
  let err = null
  try {
    await fn()
  } catch (e) {
    err = e
  }
  if (!err) throw new Error(`ожидался отказ «${part}», а отмена прошла`)
  const text = err?.response?.message || err.message
  assert.ok(String(text).includes(part), `ожидался отказ про «${part}», получен «${text}»`)
  return err
}

// ── Журнал, база и разделы — ровно то, что трогает отмена ──
function kit({ row = null, est = {} } = {}) {
  const calls = []
  const db = { product: { ...est }, recipe: [] }
  const prisma = {
    activityLog: { deleteMany: async ({ where }) => calls.push(['activityLog.deleteMany', where.id ?? where.docId]) },
    product: {
      findUnique: async ({ where }) => db.product[where.id] ?? null,
      update: async ({ where, data }) => {
        calls.push(['product.update', where.id, data])
        db.product[where.id] = { ...db.product[where.id], ...data }
        return db.product[where.id]
      },
      create: async ({ data }) => {
        calls.push(['product.create', data.id, data])
        db.product[data.id] = { ...data }
        return data
      },
    },
    $transaction: async (fn) =>
      fn({
        recipeItem: {
          deleteMany: async () => (db.recipe = []),
          createMany: async ({ data }) => db.recipe.push(...data),
        },
      }),
  }
  const activity = {
    byId: async () => row,
    drop: async (id) => {
      calls.push(['drop', id])
      return { ok: true, id }
    },
  }
  const docs = { deleteDoc: async (section, id) => calls.push(['deleteDoc', section, id]) }
  const svcs = {
    ProductsService: { remove: async (id) => calls.push(['ProductsService.remove', id]) },
    SuppliersService: { remove: async (id) => calls.push(['SuppliersService.remove', id]) },
  }
  const moduleRef = { get: (type) => svcs[type.name] || {} }
  const undo = new UndoService(prisma, activity, docs, moduleRef)
  return { undo, calls, db, svcs }
}

const ACTOR = { accountId: 'acc1', pharmacyId: 'ph1' }

test('документ: удаление передаётся его разделу — второй копии правил нет', async () => {
  const k = kit({ row: { id: 'z1', section: 'expense', kind: 'expense.create', docId: 'exp1', before: null, title: 'Расход' } })
  const out = await k.undo.undo('z1', ACTOR)
  assert.equal(out.what, 'doc')
  assert.deepEqual(k.calls, [['deleteDoc', 'expense', 'exp1']])
})

test('документ без номера: отменять нечем, и об этом говорят прямо', async () => {
  const k = kit({ row: { id: 'z1', section: 'sale', kind: 'sale.create', docId: null, before: null, title: 'Продажа' } })
  await refused(() => k.undo.undo('z1', ACTOR), 'убрать из журнала')
  assert.deepEqual(k.calls, [], 'ничего не тронуто')
})

test('«заведено» отменяется удалением заведённого — тем же разделом, со всеми его проверками', async () => {
  const k = kit({ row: { id: 'z1', section: 'product', kind: 'product.create', docId: 'p1', before: null, title: 'Товар «Х» — заведено' } })
  const out = await k.undo.undo('z1', ACTOR)
  assert.equal(out.what, 'ref')
  assert.deepEqual(k.calls, [
    ['ProductsService.remove', 'p1'],
    ['activityLog.deleteMany', 'z1'],
  ])
})

test('на запись уже ссылаются документы — отказ понятными словами, а не ошибкой базы', async () => {
  const k = kit({ row: { id: 'z1', section: 'supplier', kind: 'supplier.create', docId: 's1', before: null, title: 'Поставщик' } })
  k.svcs.SuppliersService.remove = async () => {
    throw new Prisma.PrismaClientKnownRequestError('FK', { code: 'P2003', clientVersion: '5' })
  }
  await refused(() => k.undo.undo('z1', ACTOR), 'на неё уже ссылаются документы')
})

test('«изменено»: возвращаются прежние значения и прежняя техкарта, строка журнала снимается', async () => {
  const before = { id: 'p1', name: 'Нурофен', price: 150, cost: 100, createdAt: 'вчера', recipe: [{ ingredientId: 'nur', units: 2 }], batches: [{ id: 'b1' }], _count: { sales: 3 } }
  const k = kit({ row: { id: 'z1', section: 'product', kind: 'product.update', docId: 'p1', before, title: 'Товар' }, est: { p1: { id: 'p1', name: 'Нурофен', price: 999 } } })
  await k.undo.undo('z1', ACTOR)
  const upd = k.calls.find((c) => c[0] === 'product.update')
  assert.ok(upd, 'карточка возвращена')
  assert.deepEqual(upd[2], { name: 'Нурофен', price: 150, cost: 100, createdAt: 'вчера' }, 'номер и связи в данные не идут')
  assert.deepEqual(k.db.recipe, [{ productId: 'p1', ingredientId: 'nur', units: 2 }], 'техкарта вернулась')
  assert.ok(k.calls.some((c) => c[0] === 'activityLog.deleteMany' && c[1] === 'z1'), 'строка журнала снята')
})

test('«изменено» без снимка «как было»: вернуть нечем — честный отказ, данные целы', async () => {
  const k = kit({ row: { id: 'z1', section: 'product', kind: 'product.update', docId: 'p1', before: null, title: 'Товар' }, est: { p1: { id: 'p1', price: 999 } } })
  await refused(() => k.undo.undo('z1', ACTOR), 'прежние значения этой записи не сохранены')
  assert.equal(k.db.product.p1.price, 999, 'цена не угадывалась')
})

test('«удалено»: запись возвращается с тем же номером — документы его не потеряют', async () => {
  const before = { id: 'p1', name: 'Нурофен', price: 150, recipe: [{ ingredientId: 'nur', units: 1 }] }
  const k = kit({ row: { id: 'z1', section: 'product', kind: 'product.delete', docId: 'p1', before, title: 'Товар' } })
  await k.undo.undo('z1', ACTOR)
  const made = k.calls.find((c) => c[0] === 'product.create')
  assert.ok(made, 'товар заведён заново')
  assert.equal(made[1], 'p1', 'номер тот же')
  assert.deepEqual(made[2], { name: 'Нурофен', price: 150, id: 'p1' })
  assert.deepEqual(k.db.recipe, [{ productId: 'p1', ingredientId: 'nur', units: 1 }])
})

test('отменять дважды нечего: запись уже на месте или её уже нет', async () => {
  const before = { id: 'p1', name: 'Нурофен' }
  const est = { p1: { id: 'p1', name: 'Нурофен' } }
  await refused(() => kit({ row: { id: 'z1', section: 'product', kind: 'product.delete', docId: 'p1', before, title: 'Т' }, est }).undo.undo('z1', ACTOR), 'уже на месте')
  await refused(() => kit({ row: { id: 'z1', section: 'product', kind: 'product.update', docId: 'p1', before, title: 'Т' } }).undo.undo('z1', ACTOR), 'записи больше нет')
})

test('строку можно убрать, ничего не меняя в данных', async () => {
  const k = kit({ row: { id: 'z1', section: 'user', kind: 'user.update', docId: 'u1', before: null, title: 'Сотрудник' } })
  assert.deepEqual(await k.undo.dropRow('z1'), { ok: true, id: 'z1' })
  assert.deepEqual(k.calls, [['drop', 'z1']])
})

test('нет такой строки — 404, а не тихое «всё хорошо»', async () => {
  const k = kit({ row: null })
  const e = await refused(() => k.undo.undo('net', ACTOR), 'Запись не найдена')
  assert.equal(e.status, 404)
  await refused(() => k.undo.dropRow('net'), 'Запись не найдена')
})

// ── Удаление смены со всем, что в ней лежит ──
// Владелец выбрал именно такое поведение: смена уходит вместе с чеками. Порядок важен:
// возврат ссылается на чек, поэтому возвраты удаляются первыми — иначе чек отказался бы
// удаляться («по нему оформлен возврат»), и смена осталась бы наполовину

function shiftKit() {
  const removed = []
  const db = {
    shift: { id: 'sh1' },
    sales: [{ id: 'sale1' }, { id: 'sale2' }],
    returns: [{ id: 'ret1' }],
    expenses: [{ id: 'exp1' }],
    moves: [{ id: 'cm1' }],
    debts: [{ id: 'dp1' }],
    payments: [{ id: 'sp1' }],
    supplierReturns: [{ id: 'sr1' }],
  }
  const prisma = {
    shift: { findUnique: async () => db.shift, delete: async ({ where }) => removed.push(['shift', where.id]) },
    sale: { findMany: async () => db.sales, aggregate: async () => ({ _count: { _all: 2 }, _sum: { total: 500 } }) },
    saleReturn: { findMany: async () => db.returns, count: async () => 1 },
    expense: { findMany: async () => db.expenses, count: async () => 1 },
    cashMove: { findMany: async () => db.moves, count: async () => 1 },
    debtPayment: { findMany: async () => db.debts, count: async () => 1 },
    supplierPayment: { findMany: async () => db.payments, count: async () => 1 },
    supplierReturn: { findMany: async () => db.supplierReturns },
  }
  const docs = new DocsService(prisma, { dropDoc: async () => {} }, { get: () => ({}) })
  docs.deleteDoc = async (section, id) => removed.push([section, id])
  return { docs, removed, db, prisma }
}

test('смена удаляется со всем содержимым: возвраты раньше чеков, и ничего не забыто', async () => {
  const k = shiftKit()
  const out = await k.docs.removeShift('sh1')
  assert.deepEqual(out, { ok: true, id: 'sh1' })
  assert.deepEqual(k.removed, [
    ['return', 'ret1'],
    ['sale', 'sale1'],
    ['sale', 'sale2'],
    ['expense', 'exp1'],
    ['cashmove', 'cm1'],
    ['debtpay', 'dp1'],
    ['supplierpayment', 'sp1'],
    ['supplierreturn', 'sr1'],
    ['shift', 'sh1'],
  ])
})

test('смены нет — 404; содержимое смены считается до нажатия, чтобы владелец видел цену', async () => {
  const k = shiftKit()
  k.prisma.shift.findUnique = async () => null
  await refused(() => k.docs.removeShift('sh1'), 'Смена не найдена')

  const what = await shiftKit().docs.shiftContents('sh1')
  assert.deepEqual(what, { sales: 2, salesTotal: 500, returns: 1, expenses: 1, cashMoves: 1, debtPayments: 1, supplierPayments: 1 })
})

test('раздел, которого мы не умеем удалять, не делает вид, что удалил', async () => {
  const k = shiftKit()
  const docs = new DocsService(k.prisma, { dropDoc: async () => {} }, { get: () => ({}) })
  await refused(() => docs.deleteDoc('shop', 'x1'), 'Этот раздел удалять нельзя')
})
