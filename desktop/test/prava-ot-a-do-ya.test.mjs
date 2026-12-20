// ── Роли и права «от А до Я» на кассе без интернета (1.8.48) ──
//
// Касса обязана судить о правах ровно так же, как сервер: иначе без связи сотрудник
// сделал бы то, чего ему не дали, а при появлении связи сервер правку отверг бы — и
// человек увидел бы «сделано», а потом «отменено». Здесь проверяются двери (кто куда
// пройдёт), запреты на самоповышение и миграция: новые права у уже заведённых ролей.
//
// Запуск: npm test (в папке desktop)
import test from 'node:test'
import assert from 'node:assert/strict'
import { matchLocal } from '../src/local/api.mjs'
import { openDb } from '../src/local/db.mjs'
import { PHARMACY_SCHEMA } from '../src/local/schema.mjs'
import { createRole, createUser, rolesList, TEAM_TEXT, updateRole, updateUser, usersList } from '../src/local/ops/team.mjs'
import { applyPull } from '../src/local/snapshot.mjs'
import { ctx, NOW, pharmacy, refused, rows } from '../test-support/pharmacy.mjs'

const HASH = 's3$16384$8$4$' + 'a'.repeat(32) + '$' + 'b'.repeat(128)

const OWNER = { id: 'owner', name: 'Владелец', description: 'Все права', system: 'owner', permissions: ['pos.sell'], people: 1 }
const CASHIER = { id: 'r-cashier', name: 'Кассир', description: '', system: 'cashier', permissions: ['pos.sell'], people: 1 }
const ZAV = { id: 'r-zav', name: 'Заведующий', description: '', system: null, permissions: ['products.view', 'settings.reset'], people: 0 }
const TEAM = {
  v: 'v1',
  accounts: [
    { id: 'acc-1', name: 'kassir', role: 'founder', roleId: 'owner', roleName: 'Владелец', active: true, createdAt: '2026-09-01T08:00:00.000Z', userId: 'u-owner' },
    { id: 'acc-2', name: 'ali', role: 'cashier', roleId: 'r-cashier', roleName: 'Кассир', active: true, createdAt: '2026-09-02T08:00:00.000Z', userId: 'u-ali' },
  ],
  roles: [OWNER, CASHIER, ZAV],
}
const STAFF = [
  { id: 'u-owner', name: 'kassir', fullName: 'Фарход', role: 'founder', active: true, salary: 0, bonusPercent: 0, salaryDay: 1, createdAt: '2026-09-01T08:00:00.000Z' },
  { id: 'u-ali', name: 'ali', fullName: 'Алиев Али', role: 'cashier', active: true, salary: 3000, bonusPercent: 2.5, bonusMade: 1.5, salaryProd: 700, salaryDay: 10, createdAt: '2026-09-02T08:00:00.000Z' },
]

function shop() {
  const db = pharmacy()
  applyPull(db, { full: false, cursor: '1', data: { team: TEAM, staff: { upsert: STAFF, remove: [] } } }, { now: NOW })
  return db
}
// Кадровик: право работать с людьми есть, ключей от магазина — нет
const kadrovik = (...prava) => ({ accountId: 'acc-2', id: 'u-ali', name: 'ali', role: 'cashier', permissions: ['team.view', 'team.edit', 'roles.view', 'roles.edit', ...prava] })
const kak = (db, user) => ctx(db, { user })

// ── Двери кассы закрыты теми же правами, что и на сервере ──

test('кадры, роли и отмена действий — каждая дверь по своему праву', () => {
  const db = shop()
  const dveri = [
    ['GET', '/users', 'team.view'],
    ['POST', '/users', 'team.edit'],
    ['PATCH', '/users/acc-2', 'team.edit'],
    ['DELETE', '/users/acc-2', 'team.edit'],
    ['GET', '/roles', 'roles.view'],
    ['POST', '/roles', 'roles.edit'],
    ['PATCH', '/roles/r-zav', 'roles.edit'],
    ['DELETE', '/roles/r-zav', 'roles.edit'],
    ['DELETE', '/activity/a1', 'activity.delete'],
    ['DELETE', '/sales/s1', 'activity.delete'],
    ['DELETE', '/returns/v1', 'activity.delete'],
  ]
  for (const [method, path, pravo] of dveri) {
    const m = matchLocal(method, path)
    assert.ok(m, `${method} ${path} должен обслуживаться кассой`)
    const bez = { accountId: 'acc-2', id: 'u-ali', name: 'ali', role: 'cashier', permissions: [] }
    assert.throws(
      () => m.handler({ db, now: NOW, deviceId: 'kassa-1', user: bez, params: m.params, body: {} }),
      (e) => e.status === 403,
      `${method} ${path} пускает без права ${pravo}`,
    )
    // С нужным правом дверь открыта: до самой работы дело может не дойти (нет такой записи),
    // но отказа «недостаточно прав» уже нет
    const s = { accountId: 'acc-2', id: 'u-ali', name: 'ali', role: 'cashier', permissions: [pravo] }
    let err = null
    try {
      m.handler({ db, now: NOW, deviceId: 'kassa-1', user: s, params: m.params, body: {} })
    } catch (e) {
      err = e
    }
    assert.notEqual(err?.status, 403, `${method} ${path} не пускает даже с правом ${pravo}: ${err?.message}`)
  }
})

// ── Оклады — отдельное право ──

test('без права на оклады их нет в ответе кассы', () => {
  const db = shop()
  const bez = usersList(db, kadrovik())
  const ali = bez.find((u) => u.id === 'acc-2')
  assert.equal(ali.salary, 0, 'оклад не уехал на экран')
  assert.equal(ali.bonusPercent, 0)
  assert.equal(ali.bonusMade, 0)
  assert.equal(ali.salaryProd, 0)
  assert.equal(ali.zarplataSkryta, true)
  assert.equal(ali.fullName, 'Алиев Али', 'ФИО остаётся: оно нужно в списке')

  const s = usersList(db, kadrovik('team.salary')).find((u) => u.id === 'acc-2')
  assert.deepEqual([s.salary, s.bonusPercent, s.bonusMade, s.salaryProd], [3000, 2.5, 1.5, 700])
  assert.equal(s.zarplataSkryta, undefined)
  // Владелец видит всё и без перечисления прав
  assert.equal(usersList(db, ctx(db).user).find((u) => u.id === 'acc-2').salary, 3000)
})

test('без права на оклады их нельзя и вписать — ни новому, ни своему', () => {
  const db = shop()
  const k = kak(db, kadrovik())
  refused(() => createUser(k, { name: 'vali', passwordSealed: HASH, salary: 2500 }), 400, TEAM_TEXT.chuzhayaZarplata)
  refused(() => updateUser(k, 'acc-2', { bonusPercent: 10 }), 400, TEAM_TEXT.chuzhayaZarplata)
  refused(() => updateUser(k, 'acc-2', { salaryProd: 900 }), 400, TEAM_TEXT.chuzhayaZarplata)
  // Имя поменять можно: запрет только на деньги
  assert.equal(updateUser(k, 'acc-2', { fullName: 'Алиев А.' }).fullName, 'Алиев А.')
  // А с правом — и оклад
  assert.equal(updateUser(kak(db, kadrovik('team.salary')), 'acc-2', { salary: 3500 }).salary, 3500)
})

// ── Кадровик не выдаёт себе лишнего ──

test('роль с чужими правами сотруднику не назначить, владельца — не тронуть', () => {
  const db = shop()
  const k = kak(db, kadrovik('products.view'))
  // В роли «Заведующий» есть settings.reset, которого у кадровика нет
  refused(() => createUser(k, { name: 'vali', passwordSealed: HASH, roleId: 'r-zav' }), 400, TEAM_TEXT.chuzhiePrava)
  refused(() => updateUser(k, 'acc-2', { roleId: 'r-zav' }), 400, TEAM_TEXT.chuzhiePrava)
  refused(() => createUser(k, { name: 'vali', passwordSealed: HASH, roleId: 'owner' }), 400, TEAM_TEXT.ownerAssign)
  refused(() => updateUser(k, 'acc-1', { fullName: 'Другой' }), 400, TEAM_TEXT.ownerEdit)
  // Кассиром — можно: все права этой роли у кадровика есть
  assert.equal(createUser(kak(db, kadrovik('pos.sell')), { name: 'vali', passwordSealed: HASH, roleId: 'r-cashier' }).roleId, 'r-cashier')
})

test('в роль кладут только свои права — и отнимают только свои', () => {
  const db = shop()
  const k = kak(db, kadrovik('products.view'))
  refused(() => createRole(k, { name: 'Хитрая', permissions: ['products.view', 'settings.reset'] }), 400, TEAM_TEXT.chuzhiePrava)
  refused(() => updateRole(k, 'r-zav', { permissions: ['products.view'] }), 400, TEAM_TEXT.chuzhiePrava)
  assert.deepEqual(createRole(k, { name: 'Помощник', permissions: ['products.view'] }).permissions, ['products.view'])
  // Владельцу можно всё
  const vl = ctx(db)
  assert.deepEqual(createRole(vl, { name: 'Старший', permissions: ['settings.reset'] }).permissions, ['settings.reset'])
  assert.ok(rolesList(db).some((r) => r.name === 'Старший'))
})

// ── Что получат уже заведённые роли ──

test('миграция выдаёт новые права по прежним — и не трогает испорченную запись', () => {
  // База, какой она была до 1.8.48: все шаги, кроме последнего
  const db = openDb(':memory:', PHARMACY_SCHEMA.slice(0, -1))
  const put = (id, perms) => db
    .prepare("INSERT INTO team_roles (id, name, description, system, permissions, createdAt, ord) VALUES (?, ?, '', NULL, ?, '2026-09-01T08:00:00.000Z', 1)")
    .run(id, 'Роль ' + id, perms)
  put('r1', JSON.stringify(['products.view', 'products.edit', 'products.delete', 'reports.view', 'activity.view', 'settings.print']))
  put('r2', JSON.stringify(['pos.sell']))
  put('r3', JSON.stringify(['export.data', 'products.view', 'raw.view']))
  put('r4', 'broken')

  // Последний шаг — сама миграция прав (так её применит openDb у работающего магазина)
  db.exec(PHARMACY_SCHEMA[PHARMACY_SCHEMA.length - 1])

  const perms = (id) => JSON.parse(rows(db, 'SELECT permissions FROM team_roles WHERE id = ?', id)[0].permissions)
  const r1 = perms('r1')
  for (const k of ['export.data', 'raw.view', 'raw.recipe', 'products.merge', 'reports.opu', 'activity.delete', 'settings.fiskal']) {
    assert.ok(r1.includes(k), `роль с прежними правами не получила ${k}`)
  }
  // Ключи от магазина не раздаём: их владелец раздаст сам
  for (const k of ['team.edit', 'roles.edit', 'settings.pin', 'settings.reset']) {
    assert.ok(!r1.includes(k), `миграция раздала ${k}`)
  }
  // Кассиру — только выгрузка: прежних прав, по которым выдаются остальные, у него нет
  assert.deepEqual(perms('r2'), ['pos.sell', 'export.data'])
  // Повторно права не добавляются
  assert.deepEqual(perms('r3'), ['export.data', 'products.view', 'raw.view'])
  assert.equal(rows(db, 'SELECT permissions FROM team_roles WHERE id = ?', 'r4')[0].permissions, 'broken', 'испорченную запись не трогаем')
  db.close()
})

test('объединение дублей — только тем, у кого были и правка, и удаление', () => {
  const db = openDb(':memory:', PHARMACY_SCHEMA.slice(0, -1))
  const put = (id, perms) => db
    .prepare("INSERT INTO team_roles (id, name, description, system, permissions, createdAt, ord) VALUES (?, ?, '', NULL, ?, '2026-09-01T08:00:00.000Z', 1)")
    .run(id, 'Роль ' + id, JSON.stringify(perms))
  put('only-edit', ['products.view', 'products.edit'])
  put('only-delete', ['products.view', 'products.delete'])
  db.exec(PHARMACY_SCHEMA[PHARMACY_SCHEMA.length - 1])
  const perms = (id) => JSON.parse(rows(db, 'SELECT permissions FROM team_roles WHERE id = ?', id)[0].permissions)
  assert.ok(!perms('only-edit').includes('products.merge'), 'одной правки мало: объединение удаляет карточку')
  assert.ok(!perms('only-delete').includes('products.merge'))
  // А техкарту получает тот, кто правит товары
  assert.ok(perms('only-edit').includes('raw.recipe'))
  db.close()
})
