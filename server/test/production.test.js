// ── Выпуск продукции (1.8.33) ──
//
// Правила, которые нельзя нарушить молча:
//   • выпускается только товар с техкаркой и признаком «делается заранее — выпуском»;
//   • сырьё уходит оттуда, откуда сказали (склад или магазин), и только годное;
//   • себестоимость готового — сумма СНЯТЫХ партий сырья, а не «цена из карточки × штуки»;
//   • не хватает — отказ до того, как хоть что-то списали, с подсчётом «хватит на N»;
//   • отмена возвращает сырьё туда, откуда его брали, а готовое снимает с полки;
//   • продажа выпущенного товара сырьё второй раз НЕ списывает (loadSaleRecipes);
//   • операции с кассы разбираются строго, права — как на сайте;
//   • выпуск записывается на ИЗГОТОВИТЕЛЯ (1.8.47), а не на того, чей токен: торт печёт
//     пекарь, а приход оформляет кассир — бонус за штуку должен уйти пекарю.
//
// Запуск: npm test (в папке server)
require('reflect-metadata')
const test = require('node:test')
const assert = require('node:assert/strict')
const { Prisma } = require('@prisma/client')

const { ProductionService, proizvestiIn, otmenitVypuskIn, GDE, KUDA_IDTI } = require('../dist/production/production.service')
const { loadSaleRecipes, loadRecipes } = require('../dist/common/recipe')
const { parseProduction, parseProductionDelete, OP_TYPES } = require('../dist/sync/payload')
const { OP_PERMISSIONS, ALL_PERMISSIONS, ROLE_PRESETS } = require('../dist/auth/permissions')
const { MODULES } = require('../dist/common/moduli')

const D = (x) => new Prisma.Decimal(x)
const day = (s) => new Date(s + 'T00:00:00.000Z')

// ── База в памяти: ровно то, что трогает выпуск ──
function fakeDb({ products = [], batches = [], sklad = [], recipe = [], productions = [], users = [] } = {}) {
  let n = 0
  const nid = (p) => `${p}${++n}`
  const db = {
    products: products.map((p) => ({
      unitsPerPack: 1, looseUnits: 0, stock: 0, cost: D(0), price: D(0), expiryDate: null, expiredUnits: 0, unit: 'шт', recipeMode: 'sale', ...p,
    })),
    batches: batches.map((b) => ({ id: nid('b'), arrivalId: null, note: '', createdAt: new Date(2026, 0, 1), expiryDate: null, ...b })),
    sklad: sklad.map((b, i) => ({ id: nid('s'), arrivalId: null, createdAt: new Date(2026, 0, 1 + i), expiryDate: null, ...b })),
    recipe: recipe.map((r, i) => ({ ord: i, ...r })),
    productions: productions.slice(),
    // Сотрудники магазина: по ним проверяется выбранный изготовитель (1.8.47)
    users: users.map((u) => ({ active: true, fullName: '', ...u })),
    stamps: [],
  }
  const byWhere = (rows, where = {}) =>
    rows.filter((r) =>
      Object.entries(where).every(([k, v]) => {
        if (v && typeof v === 'object' && 'in' in v) return v.in.includes(r[k])
        if (v && typeof v === 'object' && 'gt' in v) return r[k] > v.gt
        return r[k] === v
      }),
    )
  const tx = {
    $queryRaw: async () => [],
    $executeRaw: async () => {
      db.stamps.push(1)
      return 1
    },
    product: {
      findMany: async ({ where } = {}) => byWhere(db.products, where).map((p) => ({ ...p })),
      findUnique: async ({ where, include }) => {
        const p = db.products.find((x) => x.id === where.id)
        if (!p) return null
        return include?.batches ? { ...p, batches: db.batches.filter((b) => b.productId === p.id).map((b) => ({ ...b })) } : { ...p }
      },
      update: async ({ where, data }) => {
        const p = db.products.find((x) => x.id === where.id)
        Object.assign(p, data)
        return { ...p }
      },
    },
    batch: {
      count: async ({ where } = {}) => byWhere(db.batches, where).length,
      create: async ({ data }) => {
        const b = { id: nid('b'), arrivalId: null, note: '', createdAt: new Date(), expiryDate: null, ...data, cost: D(data.cost) }
        db.batches.push(b)
        return { ...b }
      },
      update: async ({ where, data }) => {
        const b = db.batches.find((x) => x.id === where.id)
        Object.assign(b, data)
        return { ...b }
      },
    },
    skladBatch: {
      findMany: async ({ where } = {}) => byWhere(db.sklad, where).map((b) => ({ ...b })),
      create: async ({ data }) => {
        const b = { id: nid('s'), arrivalId: null, createdAt: new Date(), expiryDate: null, ...data, cost: D(data.cost) }
        db.sklad.push(b)
        return { ...b }
      },
      update: async ({ where, data }) => {
        const b = db.sklad.find((x) => x.id === where.id)
        Object.assign(b, data)
        return { ...b }
      },
      delete: async ({ where }) => {
        db.sklad = db.sklad.filter((x) => x.id !== where.id)
      },
    },
    recipeItem: {
      findMany: async ({ where } = {}) =>
        byWhere(db.recipe, where)
          .slice()
          .sort((a, b) => a.ord - b.ord)
          .map((r) => ({ ...r })),
    },
    production: {
      findUnique: async ({ where }) =>
        db.productions.find((p) => (where.clientId !== undefined ? p.clientId === where.clientId : p.id === where.id)) || null,
      create: async ({ data }) => {
        const p = { id: data.id || nid('vyp'), ...data, user: null }
        db.productions.push(p)
        return p
      },
      delete: async ({ where }) => {
        db.productions = db.productions.filter((p) => p.id !== where.id)
      },
    },
    user: {
      findUnique: async ({ where }) => db.users.find((u) => u.id === where.id) || null,
      findMany: async ({ where } = {}) => byWhere(db.users, where).map((u) => ({ ...u })),
    },
  }
  return { db, tx }
}

const skladUnits = (db, pid) => db.sklad.filter((b) => b.productId === pid).reduce((s, b) => s + b.units, 0)
const shopUnits = (db, pid) => db.batches.filter((b) => b.productId === pid).reduce((s, b) => s + b.units, 0)
const tovar = (db, pid) => db.products.find((p) => p.id === pid)

// Торт из 300 г муки и 4 яиц. Делается заранее — выпуском
const TEHKARTA = [
  { productId: 'tort', ingredientId: 'muka', units: 300 },
  { productId: 'tort', ingredientId: 'yaico', units: 4 },
]
// Сырьё на складе: мука двумя партиями (ближний срок — дороже), яйца одной
const NA_SKLADE = [
  { productId: 'muka', units: 2000, cost: D(6), expiryDate: day('2027-03-01') },
  { productId: 'muka', units: 5000, cost: D(5), expiryDate: null },
  { productId: 'yaico', units: 30, cost: D(2), expiryDate: null },
]

// Пекарь с бонусом за штуку, кассир за прилавком и уволенный помощник
const LYUDI = [
  { id: 'u1', name: 'kassir', fullName: '' },
  { id: 'u-pekar', name: 'ali', fullName: 'Алиев Али' },
  { id: 'u-uvolen', name: 'nodir', fullName: 'Нодиров Нодир', active: false },
]

function pekarnya({ mode = 'production', recipe = TEHKARTA, sklad = NA_SKLADE, batches = [], users = LYUDI } = {}) {
  return fakeDb({
    users,
    products: [
      { id: 'muka', name: 'Мука', unit: 'кг', unitsPerPack: 1000, cost: D(6) },
      { id: 'yaico', name: 'Яйцо', unit: 'шт', unitsPerPack: 1, cost: D(2) },
      { id: 'tort', name: 'Торт медовый', unit: 'шт', unitsPerPack: 1, cost: D(0), price: D(300), recipeMode: mode },
    ],
    sklad,
    batches,
    recipe,
  })
}

test('выпуск со склада: сырьё по техкарте, себестоимость — из снятых партий', async () => {
  const { db, tx } = pekarnya()
  const doc = await proizvestiIn(tx, { productId: 'tort', units: 5, src: 'sklad' }, 'u1')

  // Мука: 5 × 300 г = 1500 г из партии с ближним сроком (6 за кг) → 9.
  // Яйца: 5 × 4 = 20 шт по 2 → 40. Итого 49
  assert.equal(doc.cost.toString(), '49')
  assert.equal(doc.units, 5)
  assert.equal(doc.src, 'sklad')
  assert.equal(doc.name, 'Торт медовый')
  assert.equal(doc.userId, 'u1')
  assert.deepEqual(doc.items.map((l) => [l.productId, l.units, l.cost]), [['muka', 1500, 6], ['yaico', 20, 2]])

  // Готовое — на полке, своей партией по 9,80 за упаковку (упаковка = 1 шт)
  assert.equal(shopUnits(db, 'tort'), 5)
  assert.equal(tovar(db, 'tort').stock, 5)
  assert.equal(db.batches.find((b) => b.productId === 'tort').cost.toString(), '9.8')
  // Средняя закупочная торта — от остатка ДО выпуска (его не было) → та же 9,80
  assert.equal(tovar(db, 'tort').cost.toString(), '9.8')

  // Со склада ушло ровно нужное; партия с ближним сроком стала 500 г
  assert.equal(skladUnits(db, 'muka'), 5500)
  assert.equal(skladUnits(db, 'yaico'), 10)
  // Полка сырья не тронута: брали со склада
  assert.equal(shopUnits(db, 'muka'), 0)
})

test('средняя закупочная сдвигается, как от прихода', async () => {
  // На полке уже лежат 5 тортов по 12 — выпуск добавляет 5 по 9,80
  const { db, tx } = pekarnya({ batches: [{ productId: 'tort', units: 5, cost: D(12) }] })
  tovar(db, 'tort').stock = 5
  tovar(db, 'tort').cost = D(12)
  await proizvestiIn(tx, { productId: 'tort', units: 5, src: 'sklad' }, null)
  // (5 × 12 + 49) / 10 = 10,90
  assert.equal(tovar(db, 'tort').cost.toString(), '10.9')
  assert.equal(shopUnits(db, 'tort'), 10)
})

test('не хватает сырья — отказ до списания, с подсчётом «хватит на»', async () => {
  const { db, tx } = pekarnya()
  // Яиц 30 — хватит на 7 тортов; просим 10
  await assert.rejects(
    proizvestiIn(tx, { productId: 'tort', units: 10, src: 'sklad' }, null),
    (e) => e.message === 'Не хватает сырья на складе сырья на 10 шт.\nЯйцо: нужно 40 шт, есть 30 шт\nХватит на 7 шт',
  )
  assert.equal(skladUnits(db, 'muka'), 7000)
  assert.equal(skladUnits(db, 'yaico'), 30)
  assert.equal(shopUnits(db, 'tort'), 0)
  assert.equal(db.productions.length, 0)
})

test('техкарта «собирается при продаже» и товар без техкарты — выпускать нечего', async () => {
  const a = pekarnya({ mode: 'sale' })
  await assert.rejects(
    proizvestiIn(a.tx, { productId: 'tort', units: 1, src: 'sklad' }, null),
    /собирается при продаже — выпускать его не нужно/,
  )
  assert.equal(skladUnits(a.db, 'muka'), 7000)

  const b = pekarnya({ recipe: [] })
  await assert.rejects(proizvestiIn(b.tx, { productId: 'tort', units: 1, src: 'sklad' }, null), /нет техкарты/)
  // Товара вообще нет
  const c = pekarnya()
  await assert.rejects(proizvestiIn(c.tx, { productId: 'net', units: 1 }, null), /Товар не найден/)
})

test('просроченное сырьё не берётся — даже когда его хватает', async () => {
  const { db, tx } = pekarnya({
    sklad: [
      { productId: 'muka', units: 9000, cost: D(4), expiryDate: day('2020-01-01') },
      { productId: 'muka', units: 2000, cost: D(6), expiryDate: null },
      { productId: 'yaico', units: 30, cost: D(2), expiryDate: null },
    ],
  })
  // Годной муки 2000 г — хватит на 6 тортов, а не на 36
  await assert.rejects(proizvestiIn(tx, { productId: 'tort', units: 10, src: 'sklad' }, null), /Мука: нужно 3 кг, есть 2 кг/)
  const doc = await proizvestiIn(tx, { productId: 'tort', units: 6, src: 'sklad' }, null)
  // Взяли только из годной партии: 1800 г по 6 → 10,80 плюс яйца 24 × 2 = 48
  assert.deepEqual(doc.items.map((l) => [l.productId, l.units, l.cost]), [['muka', 1800, 6], ['yaico', 24, 2]])
  assert.equal(doc.cost.toString(), '58.8')
  assert.equal(db.sklad.find((b) => b.expiryDate && b.expiryDate.getTime() === day('2020-01-01').getTime()).units, 9000)
})

test('сырьё из магазина: «Откуда» — магазин, со склада ничего не уходит', async () => {
  const { db, tx } = pekarnya({
    batches: [
      { productId: 'muka', units: 3000, cost: D(7) },
      { productId: 'yaico', units: 24, cost: D(3) },
    ],
  })
  tovar(db, 'muka').stock = 3
  tovar(db, 'yaico').stock = 24
  const doc = await proizvestiIn(tx, { productId: 'tort', units: 5, src: 'shop' }, null)
  assert.equal(doc.src, 'shop')
  // 1500 г по 7 за кг = 10,50 плюс 20 яиц по 3 = 60
  assert.equal(doc.cost.toString(), '70.5')
  assert.equal(shopUnits(db, 'muka'), 1500)
  assert.equal(shopUnits(db, 'yaico'), 4)
  // Склад не тронут
  assert.equal(skladUnits(db, 'muka'), 7000)
  assert.equal(skladUnits(db, 'yaico'), 30)
  assert.equal(shopUnits(db, 'tort'), 5)
})

test('срок годности выпущенного — на его партии', async () => {
  const { db, tx } = pekarnya()
  const doc = await proizvestiIn(tx, { productId: 'tort', units: 2, src: 'sklad', expiryDate: '2027-01-15', note: 'утренняя партия' }, null)
  assert.equal(doc.expiryDate.getTime(), day('2027-01-15').getTime())
  assert.equal(doc.note, 'утренняя партия')
  assert.equal(db.batches.find((b) => b.productId === 'tort').expiryDate.getTime(), day('2027-01-15').getTime())
  assert.equal(tovar(db, 'tort').expiryDate.getTime(), day('2027-01-15').getTime())
})

test('повтор по ключу — второй раз не выпускаем', async () => {
  const { db, tx } = pekarnya()
  const a = await proizvestiIn(tx, { clientId: 'vyp-1', productId: 'tort', units: 5, src: 'sklad' }, null)
  const b = await proizvestiIn(tx, { clientId: 'vyp-1', productId: 'tort', units: 5, src: 'sklad' }, null)
  assert.equal(b.id, a.id)
  assert.equal(db.productions.length, 1)
  assert.equal(skladUnits(db, 'yaico'), 10)
  assert.equal(shopUnits(db, 'tort'), 5)
})

test('отмена выпуска: готовое с полки, сырьё — обратно на склад', async () => {
  const { db, tx } = pekarnya()
  const doc = await proizvestiIn(tx, { productId: 'tort', units: 5, src: 'sklad' }, null)
  const res = await otmenitVypuskIn(tx, doc.id)
  assert.deepEqual(res, { ok: true, id: doc.id })
  assert.equal(shopUnits(db, 'tort'), 0)
  assert.equal(tovar(db, 'tort').stock, 0)
  assert.equal(skladUnits(db, 'muka'), 7000)
  assert.equal(skladUnits(db, 'yaico'), 30)
  assert.equal(db.productions.length, 0)
  // Нет такого выпуска — отказ
  await assert.rejects(otmenitVypuskIn(tx, 'net'), /Выпуск не найден/)
})

test('отмена выпуска «из магазина» возвращает сырьё на полку', async () => {
  const { db, tx } = pekarnya({
    batches: [
      { productId: 'muka', units: 3000, cost: D(7) },
      { productId: 'yaico', units: 24, cost: D(3) },
    ],
  })
  tovar(db, 'muka').stock = 3
  tovar(db, 'yaico').stock = 24
  const doc = await proizvestiIn(tx, { productId: 'tort', units: 5, src: 'shop' }, null)
  await otmenitVypuskIn(tx, doc.id)
  assert.equal(shopUnits(db, 'muka'), 3000)
  assert.equal(shopUnits(db, 'yaico'), 24)
  assert.equal(skladUnits(db, 'muka'), 7000, 'на склад сырьё не кладём: брали не оттуда')
  assert.equal(shopUnits(db, 'tort'), 0)
})

test('выпущенное уже продали — отменить выпуск нельзя', async () => {
  const { db, tx } = pekarnya()
  const doc = await proizvestiIn(tx, { productId: 'tort', units: 5, src: 'sklad' }, null)
  // Два торта ушли покупателю: на полке три
  const b = db.batches.find((x) => x.productId === 'tort')
  b.units = 3
  tovar(db, 'tort').stock = 3
  await assert.rejects(
    otmenitVypuskIn(tx, doc.id),
    (e) => e.message === 'Выпущенного уже нет на полке: было 5 шт, осталось 3 шт. Отменить выпуск нельзя — спишите или оформите возврат',
  )
  assert.equal(skladUnits(db, 'muka'), 5500, 'сырьё осталось списанным')
  assert.equal(db.productions.length, 1)
})

test('продажа выпущенного товара сырьё второй раз не списывает', async () => {
  const { tx } = pekarnya()
  // Техкарта у торта есть…
  const vsya = await loadRecipes(tx, ['tort'])
  assert.equal(vsya.get('tort').length, 2)
  // …но для ПРОДАЖИ её нет: сырьё ушло при выпуске
  const dlyaProdazhi = await loadSaleRecipes(tx, ['tort'])
  assert.equal(dlyaProdazhi.size, 0)

  // А у товара, который собирается в чеке, — есть, как было с 1.8.5
  const { tx: tx2 } = pekarnya({ mode: 'sale' })
  const vChek = await loadSaleRecipes(tx2, ['tort'])
  assert.deepEqual(vChek.get('tort'), [{ ingredientId: 'muka', units: 300 }, { ingredientId: 'yaico', units: 4 }])
})

test('операция с кассы разбирается строго', () => {
  const now = new Date('2026-12-09T10:00:00.000Z')
  const p = parseProduction(
    { id: 'v1', clientId: 'c1', productId: 'tort', units: 5, src: 'shop', expiryDate: '2027-01-15', note: ' утро ', date: '2026-12-09T09:00:00.000Z' },
    now,
  )
  assert.equal(p.productId, 'tort')
  assert.equal(p.units, 5)
  assert.equal(p.src, 'shop')
  // Пробелы по краям срезает сам выпуск (production.service), как у склада и расхода
  assert.equal(p.note, ' утро ')
  // Мусор в «откуда» — склад по умолчанию; количества нет — отказ
  assert.equal(parseProduction({ id: 'v2', productId: 'tort', units: 1, src: 'луна' }, now).src, 'sklad')
  assert.throws(() => parseProduction({ id: 'v3', productId: 'tort', units: 0 }, now))
  assert.throws(() => parseProduction({ id: 'v3', productId: 'tort', units: '5' }, now), /количество/)
  assert.throws(() => parseProduction({ id: 'v4', units: 2 }, now))
  assert.equal(parseProductionDelete({ id: 'v1' }).id, 'v1')
  assert.throws(() => parseProductionDelete({}))
  // Очередь знает оба вида операции
  assert.ok(OP_TYPES.includes('production'))
  assert.ok(OP_TYPES.includes('production.delete'))
})

test('права выпуска: есть в списке, готовые роли и модуль их называют', () => {
  for (const perm of ['production.view', 'production.create', 'production.delete']) {
    assert.ok(ALL_PERMISSIONS.includes(perm), `право ${perm} должно быть в общем списке`)
  }
  // С 1.8.36 выпуск — часть прихода: права прихода тоже достаточно, иначе касса списала
  // бы сырьё у себя, а сервер отверг бы выпуск (см. prihod-svoy-tovar.test.js)
  assert.deepEqual(OP_PERMISSIONS.production, ['production.create', 'arrivals.create'])
  assert.deepEqual(OP_PERMISSIONS['production.delete'], ['production.delete'])
  // Готовые роли: заведующий выпускает, наблюдатель только смотрит
  const zav = ROLE_PRESETS.find((r) => r.name === 'Заведующий')
  const nabl = ROLE_PRESETS.find((r) => r.name === 'Наблюдатель')
  assert.ok(zav && nabl, 'готовые роли должны найтись по названию')
  for (const perm of ['production.view', 'production.create', 'production.delete']) {
    assert.ok(zav.permissions.includes(perm), `заведующему ${perm} положено`)
  }
  assert.ok(nabl.permissions.includes('production.view'))
  for (const perm of ['production.create', 'production.delete']) {
    assert.ok(!nabl.permissions.includes(perm), `наблюдателю ${perm} не положено`)
  }
  // Модуль «Производство» называет все три права — иначе выключить его было бы нечем
  const mod = MODULES.find((m) => m.key === 'proizvodstvo')
  assert.ok(mod, 'модуль «Производство» должен быть в списке')
  assert.deepEqual(mod.perms, ['production.view', 'production.create', 'production.delete'])
})

test('подпись «откуда» — словами владельца', () => {
  // 1.8.43: два склада. Выпуск со склада говорит «на складе сырья», а из рабочего
  // запаса — «в «Сырье»»: именно так называется раздел меню, куда владельцу идти
  assert.equal(GDE('sklad'), 'на складе сырья')
  assert.equal(GDE('shop'), 'в «Сырье»')
})

test('не хватило в работе — сказано, что перенести со склада сырья; со склада такой подсказки нет', async () => {
  const { tx } = pekarnya()
  // В рабочем запасе сырья нет вовсе (оно всё на складе) — выпуск «из «Сырья»» откажет
  await assert.rejects(
    proizvestiIn(tx, { productId: 'tort', units: 1, src: 'shop' }, null),
    (e) => e.message.includes(KUDA_IDTI) && e.message.includes('в «Сырье»'),
  )
  // А выпуск со склада сырья никуда не посылает: оно там и лежит
  await assert.rejects(
    proizvestiIn(tx, { productId: 'tort', units: 100, src: 'sklad' }, null),
    (e) => !e.message.includes(KUDA_IDTI) && e.message.includes('на складе сырья'),
  )
})

// ── Кто изготовил (1.8.47) ──
// Бонус за изготовленную штуку (1.8.42) считается по выпускам сотрудника. Пока выпуск
// записывался на того, чей токен, бонус уходил кассиру, оформившему накладную. Теперь
// изготовителя выбирают в приходе, а сервер записывает выпуск именно на него
test('выпуск записывается на выбранного изготовителя, а не на того, чей токен', async () => {
  const { db, tx } = pekarnya()
  const doc = await proizvestiIn(tx, { productId: 'tort', units: 5, src: 'sklad', madeById: 'u-pekar' }, 'u1')

  assert.equal(doc.userId, 'u-pekar')
  // Сотрудник из списка — подпись именем не нужна: бонус начислится по номеру
  assert.equal(doc.madeName, '')
  assert.equal(db.productions[0].userId, 'u-pekar')
})

test('вписанное имя остаётся подписью, а выпуск — за тем, кто провёл', async () => {
  const { tx } = pekarnya()
  const doc = await proizvestiIn(tx, { productId: 'tort', units: 1, src: 'sklad', madeName: '  Шариф, помощник  ' }, 'u1')

  // По подписи бонус начислить не за кем: такого сотрудника в магазине не завели
  assert.equal(doc.userId, 'u1')
  assert.equal(doc.madeName, 'Шариф, помощник')
})

test('сотрудника нет в магазине — выпуск за тем, кто провёл, и выпуск не срывается', async () => {
  const { tx } = pekarnya()
  const doc = await proizvestiIn(tx, { productId: 'tort', units: 1, src: 'sklad', madeById: 'u-net-takogo' }, 'u1')
  assert.equal(doc.userId, 'u1')
  assert.equal(doc.madeName, '')
})

test('выбран сотрудник — вписанное имя не сохраняется: двух изготовителей у выпуска нет', async () => {
  const { tx } = pekarnya()
  const doc = await proizvestiIn(tx, { productId: 'tort', units: 1, src: 'sklad', madeById: 'u-pekar', madeName: 'Шариф' }, 'u1')
  assert.equal(doc.userId, 'u-pekar')
  assert.equal(doc.madeName, '')
})

test('длинное имя обрезается до 120 знаков — как на кассе', async () => {
  const { tx } = pekarnya()
  const doc = await proizvestiIn(tx, { productId: 'tort', units: 1, src: 'sklad', madeName: 'Я'.repeat(200) }, 'u1')
  assert.equal(doc.madeName.length, 120)
})

test('изготовитель приходит с кассы операцией выпуска', () => {
  const now = new Date('2026-12-20T10:00:00.000Z')
  const p = parseProduction({ id: 'v1', productId: 'tort', units: 1, madeById: 'u-pekar', madeName: '' }, now)
  assert.equal(p.madeById, 'u-pekar')
  assert.equal(p.madeName, '')
  const podpis = parseProduction({ id: 'v2', productId: 'tort', units: 1, madeName: 'Шариф' }, now)
  assert.equal(podpis.madeById, null)
  assert.equal(podpis.madeName, 'Шариф')
  // Мусор вместо номера — отказ, а не молчаливая запись на кассира
  assert.throws(() => parseProduction({ id: 'v3', productId: 'tort', units: 1, madeById: 7 }, now), /изготовител/)
})

test('список изготовителей: только работающие, только имена, по видимому имени', async () => {
  const { tx } = pekarnya()
  const service = new ProductionService({ production: tx.production, user: tx.user })
  const list = await service.makers()

  // Уволенного нет; у кого полного имени нет — стоит по логину, а не первым
  assert.deepEqual(list, [
    { id: 'u-pekar', name: 'ali', fullName: 'Алиев Али' },
    { id: 'u1', name: 'kassir', fullName: '' },
  ])
  // Ни окладов, ни бонусов: список видит и кассир, а чужие деньги не его дело
  for (const u of list) assert.deepEqual(Object.keys(u).sort(), ['fullName', 'id', 'name'])
})
