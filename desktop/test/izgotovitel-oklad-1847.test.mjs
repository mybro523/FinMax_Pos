// ── Кто изготовил и оклад за производство на кассе без интернета (1.8.47) ──
//
// Приход торта — это выпуск (1.8.36), и до 1.8.47 он записывался на того, кто провёл
// документ. Но печёт пекарь, а накладную оформляет кассир: бонус за изготовленную штуку
// (1.8.42) уходил не тому. Теперь в приходе выбирают настоящего изготовителя:
//   • сотрудник из списка — выпуск записывается на него, и серверу уходит его номер;
//   • «другой» (подённый помощник) — имя остаётся подписью, выпуск за тем, кто проводит:
//     начислить бонус по подписи не за кем;
//   • сотрудника удалили, пока касса была без связи, — выпуск за тем, кто проводит.
// Список изготовителей — короткий, только имена: его видит и кассир, окладов там нет.
//
// Оклад за производство — постоянная часть за работу в цеху, пара к бонусу за штуку.
// На кассе он хранится дирамами (salaryProdC) и правится без интернета.
//
// Запуск: npm test (в папке desktop)
import test from 'node:test'
import assert from 'node:assert/strict'
import { matchLocal } from '../src/local/api.mjs'
import { createArrival } from '../src/local/ops/arrival.mjs'
import { createProduction } from '../src/local/ops/production.mjs'
import { makersList, staffList, updateUser, usersList } from '../src/local/ops/team.mjs'
import { listDocs } from '../src/local/docs.mjs'
import { pendingOps } from '../src/local/outbox.mjs'
import { applyPull } from '../src/local/snapshot.mjs'
import { ctx, day, NOW, pharmacy, product, row } from '../test-support/pharmacy.mjs'

const TEAM = {
  v: 'v1',
  accounts: [
    { id: 'acc-1', name: 'kassir', role: 'founder', roleId: 'owner', roleName: 'Владелец', active: true, createdAt: '2026-09-01T08:00:00.000Z', userId: 'user-1' },
    { id: 'acc-2', name: 'ali', role: 'cashier', roleId: 'r-cashier', roleName: 'Кассир', active: true, createdAt: '2026-09-02T08:00:00.000Z', userId: 'u-ali' },
  ],
  roles: [
    { id: 'owner', name: 'Владелец', description: '', system: 'owner', permissions: ['pos.sell'], people: 1 },
    { id: 'r-cashier', name: 'Кассир', description: '', system: 'cashier', permissions: ['pos.sell'], people: 1 },
  ],
}
// Пекарь с бонусом за штуку и окладом за цех, уволенный помощник и кассир без цеха
const STAFF = [
  { id: 'user-1', name: 'kassir', fullName: '', role: 'founder', active: true, salary: 0, bonusPercent: 0, salaryDay: 1, createdAt: '2026-09-01T08:00:00.000Z' },
  { id: 'u-ali', name: 'ali', fullName: 'Алиев Али', role: 'cashier', active: true, salary: 3000, bonusPercent: 2.5, bonusMade: 5, salaryProd: 1200, salaryDay: 10, createdAt: '2026-09-02T08:00:00.000Z' },
  { id: 'u-old', name: 'nodir', fullName: 'Нодиров Нодир', role: 'cashier', active: false, salary: 0, bonusPercent: 0, salaryDay: 1, createdAt: '2026-09-03T08:00:00.000Z' },
]

const tortId = 'tort'
const recipe = [{ ingredientId: 'muka', units: 300 }]

// Пекарня со списком сотрудников: торт из 300 г муки, мука в работе двумя килограммами
function pekarnya() {
  const muka = product({ id: 'muka', name: 'Мука', unit: 'кг', unitsPerPack: 1000, cost: 6, price: 9, stock: 0, looseUnits: 0, forSale: false })
  const tort = product({
    id: tortId, name: 'Торт медовый', unit: 'шт', unitsPerPack: 1, cost: 0, price: 300,
    stock: 0, looseUnits: 0, expiryDate: null, recipe, recipeMode: 'production',
  })
  const batches = [{ id: 'b-muka', productId: 'muka', units: 5000, cost: 6, expiryDate: day('2027-03-01'), arrivalId: null, createdAt: '2026-09-01T08:00:00.000Z' }]
  const db = pharmacy({ products: [muka, tort], batches })
  applyPull(db, { full: false, cursor: '1', data: { team: TEAM, staff: { upsert: STAFF, remove: [] } } }, { now: NOW })
  return db
}

const vypusk = (db) => listDocs(db, 'production', {})[0]
const opOf = (db, type) => pendingOps(db, 100).find((o) => o.type === type)

test('приход торта с выбранным изготовителем: выпуск записан на него, а не на кассира', () => {
  const db = pekarnya()
  createArrival(ctx(db), { items: [{ productId: tortId, qty: 2, cost: 0 }], madeById: 'u-ali' })

  const v = vypusk(db)
  assert.equal(v.userId, 'u-ali')
  // Имя в документе — полное, как в списке: его читают в истории выпусков
  assert.deepEqual(v.user, { id: 'u-ali', name: 'Алиев Али' })
  // Сотрудник из списка — подписи именем не нужно: бонус начислится по номеру
  assert.equal(v.madeName, '')

  // Серверу уходит номер изготовителя, а не того, чей токен
  assert.equal(opOf(db, 'production').payload.madeById, 'u-ali')
  assert.equal(opOf(db, 'production').payload.madeName, '')
})

test('«другой»: имя остаётся подписью, а выпуск — за тем, кто проводит приход', () => {
  const db = pekarnya()
  createArrival(ctx(db), { items: [{ productId: tortId, qty: 2, cost: 0 }], madeByName: 'Шариф, помощник' })

  const v = vypusk(db)
  assert.equal(v.userId, 'user-1')
  assert.equal(v.madeName, 'Шариф, помощник')
  // Номер серверу не шлём: начислить бонус по подписи не за кем, и выпуск остаётся
  // за тем, кто его провёл — иначе сервер записал бы его на кассира как изготовителя
  assert.equal(opOf(db, 'production').payload.madeById, '')
  assert.equal(opOf(db, 'production').payload.madeName, 'Шариф, помощник')
})

test('сотрудника уже нет в списке — выпуск за тем, кто проводит, приход всё равно проходит', () => {
  const db = pekarnya()
  const doc = createArrival(ctx(db), { items: [{ productId: tortId, qty: 1, cost: 0 }], madeById: 'u-udalili' })

  assert.equal(doc.items.length, 1)
  assert.equal(vypusk(db).userId, 'user-1')
  assert.equal(vypusk(db).madeName, '')
})

test('без выбора всё как было до 1.8.47: выпуск на том, кто провёл приход', () => {
  const db = pekarnya()
  createArrival(ctx(db), { items: [{ productId: tortId, qty: 1, cost: 0 }] })
  assert.equal(vypusk(db).userId, 'user-1')
  assert.deepEqual(vypusk(db).user, { id: 'user-1', name: 'kassir' })
})

test('отдельный выпуск (не из прихода) тоже спрашивает изготовителя', () => {
  const db = pekarnya()
  const podpis = createProduction(ctx(db), { productId: tortId, units: 1, src: 'shop', madeByName: 'Шариф' })
  assert.equal(podpis.madeName, 'Шариф')
  assert.equal(podpis.userId, 'user-1')
  const vybran = createProduction(ctx(db), { productId: tortId, units: 1, src: 'shop', madeById: 'u-ali' })
  assert.equal(vybran.userId, 'u-ali')
  assert.equal(vybran.madeName, '')
})

test('длинное имя обрезается до 120 знаков — как на сервере', () => {
  const db = pekarnya()
  createArrival(ctx(db), { items: [{ productId: tortId, qty: 1, cost: 0 }], madeByName: 'Я'.repeat(200) })
  assert.equal(vypusk(db).madeName.length, 120)
})

test('список изготовителей: только работающие, только имена — окладов в нём нет', () => {
  const db = pekarnya()
  const list = makersList(db)
  // Уволенного в списке нет: на него выпуск не запишешь
  assert.deepEqual(list, [
    { id: 'u-ali', name: 'ali', fullName: 'Алиев Али' },
    { id: 'user-1', name: 'kassir', fullName: '' },
  ])
  // Ни оклада, ни бонуса: список видит и кассир, а чужие деньги не его дело
  for (const u of list) assert.deepEqual(Object.keys(u).sort(), ['fullName', 'id', 'name'])
  // Списка сервера ещё нет — за ним к серверу, как и за самими сотрудниками
  assert.deepEqual(makersList(pharmacy()), { __remote: true })
})

test('адрес /production/makers касса обслуживает сама', () => {
  assert.ok(matchLocal('GET', '/production/makers'))
})

test('оклад за производство: хранится дирамами, правится и уходит на сервер', () => {
  const db = pekarnya()
  assert.equal(row(db, 'SELECT salaryProdC FROM staff WHERE id = ?', 'u-ali').salaryProdC, 120000)
  assert.equal(usersList(db).find((u) => u.userId === 'u-ali').salaryProd, 1200)
  assert.equal(staffList(db).find((u) => u.id === 'u-ali').salaryProd, 1200)

  updateUser(ctx(db), 'acc-2', { salaryProd: 1500 })
  assert.equal(usersList(db).find((u) => u.userId === 'u-ali').salaryProd, 1500)
  // Серверу уходит и новое значение, и «как было» — чтобы он не записал поверх чужой правки
  assert.equal(opOf(db, 'user.update').payload.set.salaryProd, 1500)
  assert.equal(opOf(db, 'user.update').payload.base.salaryProd, 1200)
})

test('оклада за производство нет — ноль, а не пусто', () => {
  const db = pekarnya()
  assert.equal(usersList(db).find((u) => u.userId === 'user-1').salaryProd, 0)
})
