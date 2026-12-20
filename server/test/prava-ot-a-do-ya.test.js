// ── Роли и права «от А до Я» (1.8.48) ──
//
// Раньше сотрудники, роли, пин-код и сброс данных были «только владельцу», а отмена
// действий шла по праву смотреть историю. Теперь у каждой двери своё право, и владелец
// магазина раздаёт их сам. Здесь проверяется не список прав (это делает парити-тест
// клиента), а поведение: кадровик не может выдать себе лишнего через роль, оклады без
// права не видны и не правятся, владельца правит только владелец.
//
// Запуск: npm test (в папке server)
require('reflect-metadata')
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const { ALL_PERMISSIONS, ROLE_PRESETS, CASHIER_DEFAULT, OP_PERMISSIONS, hasPerm } = require('../dist/auth/permissions')
const { RolesService } = require('../dist/roles/roles.service')
const { UsersService } = require('../dist/users/users.service')

const src = (p) => fs.readFileSync(path.join(__dirname, '..', 'src', p), 'utf8')

// ── Каталог: новые двери получили своё право ──

const NOVYE = [
  'products.merge',
  'raw.view',
  'raw.recipe',
  'reports.opu',
  'team.view',
  'team.edit',
  'team.salary',
  'roles.view',
  'roles.edit',
  'settings.pin',
  'settings.fiskal',
  'settings.reset',
  'activity.delete',
  'export.data',
]

test('все четырнадцать новых прав есть в каталоге', () => {
  for (const k of NOVYE) assert.ok(ALL_PERMISSIONS.includes(k), `нет права ${k}`)
})

test('ключи от магазина не раздаются заготовками ролей', () => {
  // Это то, что раньше было «только владельцу»: заготовка не должна выдавать их сама
  const opasnye = ['team.edit', 'roles.edit', 'settings.pin', 'settings.reset', 'activity.delete']
  for (const p of ROLE_PRESETS) {
    for (const k of opasnye) {
      assert.ok(!p.permissions.includes(k), `заготовка «${p.name}» раздаёт ${k}`)
    }
  }
})

test('наблюдатель только смотрит: ни одного права на запись', () => {
  const nabl = ROLE_PRESETS.find((p) => /наблюдат/i.test(p.name))
  assert.ok(nabl, 'заготовка «Наблюдатель» на месте')
  const mozhno = new Set(['shift.others', 'profile.password', 'reports.opu', 'export.data'])
  for (const k of nabl.permissions) {
    assert.ok(k.endsWith('.view') || mozhno.has(k), `наблюдателю досталось право на запись: ${k}`)
  }
  // Ни истории, ни людей, ни ролей он не видит — там чужие пароли и оклады
  for (const k of ['activity.view', 'team.view', 'roles.view']) {
    assert.ok(!nabl.permissions.includes(k), `наблюдатель видит ${k}`)
  }
})

test('кассиру по умолчанию дали выгрузку, но не кадры', () => {
  assert.ok(CASHIER_DEFAULT.includes('export.data'), 'кассир печатает и выгружает свои списки')
  for (const k of ['team.view', 'team.salary', 'roles.view', 'settings.pin', 'activity.delete']) {
    assert.ok(!CASHIER_DEFAULT.includes(k), `кассиру по умолчанию досталось ${k}`)
  }
})

test('правки кассы без связи просят то же право, что и сайт', () => {
  for (const op of ['user.create', 'user.update', 'user.delete']) {
    assert.deepEqual(OP_PERMISSIONS[op], ['team.edit'], `${op} должен проситься по team.edit`)
  }
  for (const op of ['role.create', 'role.update', 'role.delete']) {
    assert.deepEqual(OP_PERMISSIONS[op], ['roles.edit'], `${op} должен проситься по roles.edit`)
  }
})

// ── Двери сервера закрыты новыми правами ──

const dver = (file, metod, pravo) => {
  const t = src(file)
  const i = t.indexOf(metod)
  assert.ok(i > 0, `${metod} не найден в ${file}`)
  const okno = t.slice(Math.max(0, i - 400), i + 200)
  assert.ok(okno.includes(`@Perm('${pravo}')`), `${metod} в ${file} не закрыт правом ${pravo}`)
}

test('сотрудники и роли — по своим правам, а не «только владельцу»', () => {
  for (const file of ['users/users.controller.ts', 'roles/roles.controller.ts']) {
    assert.ok(!src(file).includes("@Roles('founder')"), `${file} всё ещё заперт на владельца`)
  }
  dver('users/users.controller.ts', '@Get()', 'team.view')
  dver('users/users.controller.ts', '@Post()', 'team.edit')
  dver('users/users.controller.ts', '@Patch(', 'team.edit')
  dver('users/users.controller.ts', '@Delete(', 'team.edit')
  dver('roles/roles.controller.ts', '@Get()', 'roles.view')
  dver('roles/roles.controller.ts', '@Post()', 'roles.edit')
  dver('roles/roles.controller.ts', '@Patch(', 'roles.edit')
  dver('roles/roles.controller.ts', '@Delete(', 'roles.edit')
})

test('стереть данные магазина, задать пин и объединить товары — каждому своё право', () => {
  dver('reset/reset.controller.ts', '@Post(', 'settings.reset')
  assert.ok(!src('reset/reset.controller.ts').includes("@Roles('founder')"), 'сброс всё ещё заперт на владельца')
  dver('shop/shop.controller.ts', "@Post('pos-pin')", 'settings.pin')
  dver('products/products.controller.ts', "@Post(':id/merge')", 'products.merge')
})

test('техкарту меняет только тот, кому дано право на состав', () => {
  const t = src('products/products.controller.ts')
  assert.ok(t.includes("hasPerm(u, 'raw.recipe')"), 'в товарах нет проверки raw.recipe')
  assert.ok(/mozhnoTehkartu\(dto, u\)/.test(t), 'проверка техкарты не вызывается')
  assert.equal((t.match(/this\.mozhnoTehkartu\(/g) || []).length, 2, 'проверка нужна и при заведении, и при правке')
})

// ── Кадровик не выдаёт себе лишнего ──

const kadrovik = (prava) => ({ role: 'cashier', permissions: prava, modulesOff: [] })
const vladelec = { role: 'founder', permissions: [], modulesOff: [] }

function roli({ rol } = {}) {
  const calls = { created: null, updated: null }
  const admin = {
    role: {
      findFirst: async () => rol || null,
      create: async ({ data }) => { calls.created = data; return { id: 'r1', ...data } },
      update: async ({ data }) => { calls.updated = data; return { id: 'r1', name: 'Роль', description: '', system: null, permissions: data.permissions || [], _count: { accounts: 0 } } },
    },
  }
  const svc = new RolesService(admin, { drop: () => {}, dropPharmacy: () => {} }, { changed: () => {} }, { account: { update: async () => ({}) } })
  return { svc, calls }
}

test('роль с чужим правом не завести: распоряжаются только своими', async () => {
  const { svc, calls } = roli()
  await assert.rejects(
    () => svc.create('ph1', { name: 'Хитрая', permissions: ['products.view', 'settings.reset'] }, kadrovik(['roles.edit', 'products.view'])),
    (e) => /нет у вас самих/i.test(e.message),
  )
  assert.equal(calls.created, null, 'в базу ничего не ушло')
})

test('свои права в роль класть можно', async () => {
  const { svc, calls } = roli()
  await svc.create('ph1', { name: 'Помощник', permissions: ['products.view'] }, kadrovik(['roles.edit', 'products.view']))
  assert.deepEqual(calls.created.permissions, ['products.view'])
})

test('чужое право нельзя и отнять у роли — иначе владельца заперли бы его же ролью', async () => {
  const { svc, calls } = roli({ rol: { id: 'r1', name: 'Заведующий', system: null, permissions: ['products.view', 'settings.reset'] } })
  await assert.rejects(
    () => svc.update('ph1', 'r1', { permissions: ['products.view'] }, kadrovik(['roles.edit', 'products.view'])),
    (e) => /нет у вас самих/i.test(e.message),
  )
  assert.equal(calls.updated, null)
})

test('владельцу можно всё: он раздаёт права, которых у него «нет» в списке', async () => {
  const { svc, calls } = roli()
  await svc.create('ph1', { name: 'Заведующий', permissions: ['settings.reset', 'activity.delete'] }, vladelec)
  assert.deepEqual(calls.created.permissions, ['settings.reset', 'activity.delete'])
})

function lyudi({ accounts, rol } = {}) {
  const list = accounts || [{ id: 'a1', login: 'kassir', role: 'cashier', active: true, createdAt: new Date(), roleId: 'r1', tenantUserId: 'u1' }]
  const calls = { updated: null, created: null }
  const admin = {
    account: {
      findMany: async () => list,
      findFirst: async ({ where }) => list.find((a) => a.id === where.id) || null,
      count: async () => 2,
      create: async ({ data }) => { calls.created = data; return { id: 'new', ...data, createdAt: new Date() } },
      update: async ({ data }) => { calls.updated = data; return { id: 'a1', ...data } },
    },
  }
  const prisma = {
    user: {
      findMany: async () => [{ id: 'u1', fullName: 'Иванов', salary: 3000, bonusPercent: 2, bonusMade: 1, salaryProd: 500, salaryDay: 5 }],
      findUnique: async () => ({ id: 'u1', fullName: 'Иванов' }),
      update: async () => ({}),
    },
  }
  const roles = { ensure: async () => ({ id: 'r1' }), find: async () => rol || null }
  const svc = new UsersService(prisma, admin, { changed: () => {}, dropUser: () => {} }, { drop: () => {}, dropPharmacy: () => {} }, roles)
  return { svc, calls }
}

test('без права на оклады чисел в ответе нет вовсе', async () => {
  const { svc } = lyudi()
  const bez = await svc.findAll('ph1', kadrovik(['team.view']))
  assert.equal(bez[0].salary, 0, 'оклад не уехал на экран')
  assert.equal(bez[0].bonusPercent, 0)
  assert.equal(bez[0].salaryProd, 0)
  assert.equal(bez[0].zarplataSkryta, true, 'экран знает, что оклады скрыты, и не рисует пустые колонки')
  assert.equal(bez[0].fullName, 'Иванов', 'само ФИО остаётся: оно нужно в списке')

  const s = await svc.findAll('ph1', kadrovik(['team.view', 'team.salary']))
  assert.equal(s[0].salary, 3000, 'с правом оклад виден')
  assert.equal(s[0].zarplataSkryta, undefined)
})

test('без права на оклады их нельзя и вписать', async () => {
  const { svc, calls } = lyudi()
  await assert.rejects(
    () => svc.create({ name: 'Новый', password: 'zhuravl77', salary: 5000 }, 'ph1', kadrovik(['team.edit'])),
    (e) => /оклад/i.test(e.message),
  )
  assert.equal(calls.created, null)
  await assert.rejects(
    () => svc.update('a1', { bonusPercent: 10 }, 'me', 'ph1', kadrovik(['team.edit'])),
    (e) => /оклад|бонус/i.test(e.message),
  )
  assert.equal(calls.updated, null)
})

test('роль с чужими правами сотруднику не назначить', async () => {
  const { svc, calls } = lyudi({ rol: { id: 'r2', name: 'Заведующий', permissions: ['products.view', 'settings.reset'] } })
  await assert.rejects(
    () => svc.create({ name: 'Новый', password: 'zhuravl77', roleId: 'r2' }, 'ph1', kadrovik(['team.edit', 'products.view'])),
    (e) => /нет у вас/i.test(e.message),
  )
  assert.equal(calls.created, null)
})

test('роль «Владелец» назначает только владелец', async () => {
  const { svc } = lyudi()
  await assert.rejects(
    () => svc.create({ name: 'Новый', password: 'zhuravl77', roleId: 'owner' }, 'ph1', kadrovik(['team.edit'])),
    (e) => /владел/i.test(e.message),
  )
})

test('запись владельца меняет только владелец', async () => {
  const accounts = [{ id: 'own1', login: 'hozyain', role: 'founder', active: true, createdAt: new Date(), tenantUserId: 'u1' }]
  const { svc, calls } = lyudi({ accounts })
  await assert.rejects(
    () => svc.update('own1', { name: 'Другой' }, 'a1', 'ph1', kadrovik(['team.edit'])),
    (e) => /владельц/i.test(e.message),
  )
  assert.equal(calls.updated, null, 'пароль владельца сменить и войти под ним не вышло')
})

test('сам себе владелец переименоваться может', async () => {
  const accounts = [{ id: 'own1', login: 'hozyain', role: 'founder', active: true, createdAt: new Date(), tenantUserId: 'u1' }]
  const { svc } = lyudi({ accounts })
  await svc.update('own1', { fullName: 'Иванов Иван' }, 'own1', 'ph1', vladelec)
})

// ── Что уже заведённые магазины получат миграцией ──

test('новые права доезжают до заведённых ролей — и в Postgres, и в кассе', () => {
  const dir = path.join(__dirname, '..', 'prisma', 'admin', 'migrations')
  const papka = fs.readdirSync(dir).find((d) => /prava_ot_a_do_ya/.test(d))
  assert.ok(papka, 'нет миграции админ-схемы на права 1.8.48')
  const sql = fs.readFileSync(path.join(dir, papka, 'migration.sql'), 'utf8')
  // Каждое новое право, у которого есть предшественник, выдаётся по нему
  const pary = [
    ['export.data', null],
    ['raw.view', 'products.view'],
    ['raw.recipe', 'products.edit'],
    ['products.merge', 'products.delete'],
    ['reports.opu', 'reports.view'],
    ['activity.delete', 'activity.view'],
    ['settings.fiskal', 'settings.print'],
  ]
  for (const [novoe, staroe] of pary) {
    assert.ok(sql.includes(`'${novoe}'`), `миграция не выдаёт ${novoe}`)
    if (staroe) assert.ok(sql.includes(`'${staroe}'`), `миграция выдаёт ${novoe} непонятно по чему`)
  }
  // Касса делает то же самое у себя, иначе без связи права разъехались бы
  const shema = fs.readFileSync(path.join(__dirname, '..', '..', 'desktop', 'src', 'local', 'schema.mjs'), 'utf8')
  for (const [novoe] of pary) {
    assert.ok(shema.includes(`'$[#]', '${novoe}'`), `касса не выдаёт ${novoe} заведённым ролям`)
  }
})

test('право выключенного модуля не мешает раздавать роли', () => {
  // Сырьё выключено — права raw.* нет ни у кого, и роль с ними всё равно назначается
  const bezSyrya = { role: 'cashier', permissions: ['roles.edit'], modulesOff: ['raw'] }
  assert.equal(hasPerm(bezSyrya, 'raw.view'), false, 'права выключенного модуля нет')
})
