// ── Удаление ошибочного расхода из закрытой смены (1.8.41) ──
//
// Сотрудник внёс расход из кассы, смену закрыли — и запись застыла: она вошла в отчёт
// смены и больше не менялась. Но ошибочная запись всё равно остаётся ошибочной, и убрать
// её должен кто-то. Правило такое:
//   • кассиру и админу по-прежнему нельзя — отчёт закрытой смены не их дело;
//   • владельцу можно удалить (force) — итоги смены тут же пересчитываются без этого
//     расхода: расходов из кассы стало меньше, ожидаемых наличных — больше;
//   • править сумму в закрытой смене нельзя и владельцу: ошиблись — удалить и внести заново.
//
// Что при этом видит человек — client/test/oshibochnyy-rashod.test.js.
//
// Запуск: npm test (в папке server)
require('reflect-metadata')
const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

const { ExpensesService } = require('../dist/expenses/expenses.service')
const { isOwner } = require('../dist/auth/permissions')

const SRC = (...p) => readFileSync(join(__dirname, '..', 'src', ...p), 'utf8')

// ── База ровно в том объёме, какой трогает удаление расхода ──
// Расход из кассы, смена закрыта. Пустые ответы остальных таблиц — чтобы пересчёт
// итогов смены (shiftTotals) прошёл по-настоящему, а не был подменён заглушкой
function kit({ closed = true, amount = 15 } = {}) {
  const db = {
    expense: { e1: { id: 'e1', amount, fromCash: true, shiftId: 's1', category: 'Зарплата' } },
    shift: { s1: { id: 's1', openingCash: 100, openingCashUsd: 0, closedAt: closed ? new Date('2026-11-16T18:00:00Z') : null, deviceId: null } },
  }
  const calls = []
  const empty = { findMany: async () => [], groupBy: async () => [], aggregate: async () => ({ _sum: {} }), deleteMany: async () => ({ count: 0 }) }
  const tx = {
    $queryRaw: async () => [db.shift.s1],
    expense: {
      findUnique: async ({ where }) => db.expense[where.id] || null,
      delete: async ({ where }) => {
        calls.push(['expense.delete', where.id])
        delete db.expense[where.id]
        return { id: where.id }
      },
      // Сумма расходов из кассы считается по тому, что осталось в базе
      aggregate: async () => ({ _sum: { amount: Object.values(db.expense).filter((e) => e.fromCash && e.shiftId === 's1').reduce((n, e) => n + Number(e.amount), 0) } }),
    },
    shift: {
      findUnique: async ({ where }) => db.shift[where.id] || null,
      update: async ({ where, data }) => {
        calls.push(['shift.update', where.id, data])
        db.shift[where.id] = { ...db.shift[where.id], ...data }
        return db.shift[where.id]
      },
    },
    fieldStamp: { ...empty },
    sale: { ...empty },
    saleReturn: { ...empty },
    debtPayment: { ...empty },
    cashMove: { ...empty },
    supplierPayment: { ...empty },
    supplierReturn: { ...empty },
  }
  const prisma = { $transaction: async (fn) => fn(tx) }
  return { svc: new ExpensesService(prisma), db, calls }
}

const num = (v) => Number(v?.toString?.() ?? v)
const upd = (calls, field) => calls.filter((c) => c[0] === 'shift.update' && c[2] && field in c[2]).map((c) => num(c[2][field]))

async function refused(fn, part) {
  let err = null
  try {
    await fn()
  } catch (e) {
    err = e
  }
  if (!err) throw new Error(`ожидался отказ «${part}», а всё прошло`)
  const text = err?.response?.message || err.message
  assert.ok(String(text).includes(part), `ожидался отказ про «${part}», получен «${text}»`)
}

test('без force расход из закрытой смены не удаляется — так было и остаётся для кассира', async () => {
  const { svc, db } = kit()
  await refused(() => svc.remove('e1'), 'уже закрыта')
  assert.ok(db.expense.e1, 'расход остался на месте')
})

test('владелец (force) убирает ошибочный расход, и запись исчезает', async () => {
  const { svc, db, calls } = kit()
  const r = await svc.remove('e1', { force: true })
  assert.deepEqual(r, { ok: true })
  assert.equal(db.expense.e1, undefined)
  assert.ok(calls.some((c) => c[0] === 'expense.delete' && c[1] === 'e1'))
})

test('итоги закрытой смены пересчитываются: расходов из кассы меньше, ожидаемых наличных больше', async () => {
  const { svc, calls } = kit({ amount: 15 })
  await svc.remove('e1', { force: true })
  // Расходов из кассы больше нет — ни после прямого пересчёта, ни в итогах смены
  const rashod = upd(calls, 'expenseCash')
  assert.ok(rashod.length >= 1, 'сумма расходов из кассы переписана')
  assert.deepEqual([...new Set(rashod)], [0])
  // И сама смена переписывает свои итоги: 100 в ящике на начало, ни одной продажи,
  // расходов больше нет — значит, ожидается ровно размен
  const expected = upd(calls, 'expectedCash')
  assert.equal(expected.length, 1, 'итоги закрытой смены переписаны один раз')
  assert.equal(expected[0], 100)
})

test('у открытой смены force ничего не меняет: удаление и так разрешено, итоги не переписываются', async () => {
  const { svc, calls } = kit({ closed: false })
  await svc.remove('e1')
  assert.deepEqual([...new Set(upd(calls, 'expenseCash'))], [0])
  assert.equal(upd(calls, 'expectedCash').length, 0, 'открытая смена свои итоги не хранит')
})

test('править сумму в закрытой смене нельзя и владельцу — только удалить и внести заново', async () => {
  const { svc } = kit()
  await refused(() => svc.update('e1', { amount: 20 }), 'уже закрыта')
})

test('дверь одна: force даёт только владелец — ни роль админа, ни пустой пользователь', () => {
  const src = SRC('expenses', 'expenses.controller.ts')
  assert.ok(/remove\(id, \{ force: isOwner\(u\) \}\)/.test(src), 'контроллер передаёт force = isOwner(u)')
  assert.equal(isOwner({ role: 'founder' }), true)
  assert.equal(isOwner({ role: 'admin' }), false)
  assert.equal(isOwner({ role: 'cashier' }), false)
  assert.equal(isOwner(null), false)
})

test('история активности убирает такой расход тем же путём, что деньги в кассе', () => {
  const src = SRC('activity', 'docs.service.ts')
  const expense = src.slice(src.indexOf("case 'expense':"))
  assert.ok(/ExpensesService\)\.remove\(id, \{ force: true \}\)/.test(expense.slice(0, 400)), 'docs.service зовёт remove с force')
})
