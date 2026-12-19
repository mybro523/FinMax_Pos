// ── Приход товара, который делают сами (1.8.36, источник сырья изменён в 1.8.43) ──
//
// Отдельной накладной «Выпуск продукции» больше нет: торт оформляют обычным приходом, а
// сырьё по техкарте уходит само. Правила, которые нельзя нарушить молча:
//   • сырьё списывается из РАБОЧЕГО ЗАПАСА — раздела меню «Сырьё», а не со склада сырья
//     (решение владельца 19.12.2026); себестоимость торта — сумма снятых партий;
//   • строка торта в сумму накладной и в долг поставщику не идёт: платить за него некому;
//   • не хватает сырья — приход не проводится вовсе, и сказано, чего не хватает и что
//     недостающее переносят со склада сырья;
//   • мешки, лежащие на складе сырья, приход не спасают: их переносят в «Сырьё» руками;
//   • удаление прихода возвращает сырьё теми же партиями и снимает торт с полки;
//   • правка такого прихода не принимается — только удалить и провести заново;
//   • приход своего товара на склад не принимается: готовое встаёт на полку магазина.
//
// Запуск: npm test (в папке server)
require('reflect-metadata')
const test = require('node:test')
const assert = require('node:assert/strict')
const { Prisma } = require('@prisma/client')

const { ArrivalsService, removeArrivalIn, updateArrivalIn, SVOY_NE_NA_SKLAD, SVOY_NE_PRAVITSYA, VYPUSK_KEY } = require('../dist/arrivals/arrivals.service')
const { parseProduction } = require('../dist/sync/payload')

const D = (x) => new Prisma.Decimal(x)
const day = (s) => new Date(s + 'T00:00:00.000Z')

// ── База в памяти: ровно то, что трогает приход ──
function fakeDb({ products = [], batches = [], sklad = [], recipe = [], suppliers = [] } = {}) {
  let n = 0
  const nid = (p) => `${p}${++n}`
  const db = {
    products: products.map((p) => ({
      unitsPerPack: 1, looseUnits: 0, stock: 0, cost: D(0), price: D(0), piecePrice: null,
      expiryDate: null, expiredUnits: 0, unit: 'шт', recipeMode: 'sale', ...p,
    })),
    batches: batches.map((b) => ({ id: nid('b'), arrivalId: null, note: '', createdAt: new Date(2026, 0, 1), expiryDate: null, ...b })),
    sklad: sklad.map((b, i) => ({ id: nid('s'), arrivalId: null, createdAt: new Date(2026, 0, 1 + i), expiryDate: null, ...b })),
    recipe: recipe.map((r, i) => ({ ord: i, ...r })),
    suppliers: suppliers.map((s) => ({ debt: D(0), ...s })),
    arrivals: [],
    items: [],
    productions: [],
    stamps: 0,
  }
  const byWhere = (rows, where = {}) =>
    rows.filter((r) =>
      Object.entries(where).every(([k, v]) => {
        if (v && typeof v === 'object' && 'in' in v) return v.in.includes(r[k])
        if (v && typeof v === 'object' && 'gt' in v) return r[k] > v.gt
        if (v && typeof v === 'object' && 'startsWith' in v) return typeof r[k] === 'string' && r[k].startsWith(v.startsWith)
        return r[k] === v
      }),
    )
  const tx = {
    // Замки: товары отдают пустой список (их читают отдельно), поставщик — свою строку
    $queryRaw: async (strings, ...values) => {
      const sql = Array.isArray(strings) ? strings.join('?') : String(strings)
      if (/FROM "Supplier"/.test(sql)) {
        const s = db.suppliers.find((x) => x.id === values[0])
        return s ? [{ id: s.id, name: s.name, debt: s.debt }] : []
      }
      return []
    },
    $executeRaw: async () => {
      db.stamps++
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
      findMany: async ({ where } = {}) => byWhere(db.batches, where).map((b) => ({ ...b })),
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
      delete: async ({ where }) => {
        db.batches = db.batches.filter((x) => x.id !== where.id)
      },
      deleteMany: async ({ where } = {}) => {
        const gone = byWhere(db.batches, where)
        db.batches = db.batches.filter((b) => !gone.includes(b))
        return { count: gone.length }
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
      deleteMany: async ({ where } = {}) => {
        const gone = byWhere(db.sklad, where)
        db.sklad = db.sklad.filter((b) => !gone.includes(b))
        return { count: gone.length }
      },
    },
    recipeItem: {
      findMany: async ({ where } = {}) =>
        byWhere(db.recipe, where).slice().sort((a, b) => a.ord - b.ord).map((r) => ({ ...r })),
    },
    production: {
      findUnique: async ({ where }) =>
        db.productions.find((p) => (where.clientId !== undefined ? p.clientId === where.clientId : p.id === where.id)) || null,
      findFirst: async ({ where } = {}) => byWhere(db.productions, where)[0] || null,
      findMany: async ({ where } = {}) => byWhere(db.productions, where).map((p) => ({ ...p })),
      create: async ({ data }) => {
        const p = { id: data.id || nid('vyp'), ...data, user: null }
        db.productions.push(p)
        return p
      },
      update: async ({ where, data }) => {
        const p = db.productions.find((x) => x.id === where.id)
        Object.assign(p, data)
        return { ...p }
      },
      delete: async ({ where }) => {
        db.productions = db.productions.filter((p) => p.id !== where.id)
      },
    },
    arrival: {
      create: async ({ data }) => {
        const id = data.id || nid('arr')
        const rows = (data.items?.create || []).map((it) => ({ id: nid('it'), arrivalId: id, ...it }))
        db.items.push(...rows)
        const a = { id, date: data.date || new Date(), ...data, items: undefined }
        delete a.items
        db.arrivals.push(a)
        return { ...a, items: rows.map((r) => ({ ...r })) }
      },
      findUnique: async ({ where }) => {
        const a = db.arrivals.find((x) => x.id === where.id)
        return a ? { ...a, items: db.items.filter((i) => i.arrivalId === a.id).map((i) => ({ ...i })) } : null
      },
      delete: async ({ where }) => {
        db.arrivals = db.arrivals.filter((a) => a.id !== where.id)
        db.items = db.items.filter((i) => i.arrivalId !== where.id)
      },
    },
    arrivalItem: {
      update: async ({ where, data }) => {
        const it = db.items.find((x) => x.id === where.id)
        Object.assign(it, data)
        return { ...it }
      },
    },
    supplier: {
      update: async ({ where, data }) => {
        const s = db.suppliers.find((x) => x.id === where.id)
        if (data.debt?.increment !== undefined) s.debt = D(s.debt).plus(D(data.debt.increment))
        return { ...s }
      },
    },
    fieldStamp: {
      deleteMany: async () => ({ count: 0 }),
      findMany: async () => [],
      upsert: async () => ({}),
    },
  }
  const prisma = { $transaction: (fn) => fn(tx) }
  return { db, tx, prisma, service: new ArrivalsService(prisma) }
}

const skladUnits = (db, pid) => db.sklad.filter((b) => b.productId === pid).reduce((s, b) => s + b.units, 0)
const shopUnits = (db, pid) => db.batches.filter((b) => b.productId === pid).reduce((s, b) => s + b.units, 0)
const tovar = (db, pid) => db.products.find((p) => p.id === pid)

// Торт из 300 г муки и 4 яиц, делается заранее. Сырьё — В РАБОТЕ (раздел «Сырьё»),
// мука двумя партиями: с 1.8.43 приход торта берёт сырьё оттуда, а не со склада
const TEHKARTA = [
  { productId: 'tort', ingredientId: 'muka', units: 300 },
  { productId: 'tort', ingredientId: 'yaico', units: 4 },
]
const V_RABOTE = [
  { productId: 'muka', units: 2000, cost: D(6), expiryDate: day('2027-03-01') },
  { productId: 'muka', units: 5000, cost: D(5), expiryDate: null },
  { productId: 'yaico', units: 30, cost: D(2), expiryDate: null },
]
const UPP = { muka: 1000, yaico: 1 }

// Остаток карточки — по её партиям: его читает проверка «хватит ли сырья» (haveUnits)
function pekarnya({ mode = 'production', syrio = V_RABOTE, sklad = [], suppliers = [] } = {}) {
  const est = (id) => syrio.filter((b) => b.productId === id).reduce((s, b) => s + b.units, 0)
  const ostatok = (id) => ({ stock: Math.floor(est(id) / UPP[id]), looseUnits: est(id) % UPP[id] })
  return fakeDb({
    products: [
      { id: 'muka', name: 'Мука', unit: 'кг', unitsPerPack: 1000, cost: D(6), ...ostatok('muka') },
      { id: 'yaico', name: 'Яйцо', unit: 'шт', unitsPerPack: 1, cost: D(2), ...ostatok('yaico') },
      { id: 'tort', name: 'Торт медовый', unit: 'шт', unitsPerPack: 1, cost: D(0), price: D(300), recipeMode: mode },
      { id: 'soda', name: 'Сода', unit: 'шт', unitsPerPack: 1, cost: D(3), price: D(5) },
    ],
    batches: syrio,
    sklad,
    recipe: TEHKARTA,
    suppliers,
  })
}

const stroka = (over = {}) => ({ productId: 'tort', qty: 5, pieces: 0, cost: 0, discount: 0, ...over })

test('приход торта: сырьё ушло из «Сырья», себестоимость — из снятых партий', async () => {
  const { db, service } = pekarnya()
  const arrival = await service.create({ items: [stroka()] }, 'u1')

  // Мука: 5 × 300 г = 1500 г из партии с ближним сроком (6 за кг) → 9.
  // Яйца: 5 × 4 = 20 шт по 2 → 40. Итого 49 на пять тортов — по 9,80 за штуку
  assert.equal(shopUnits(db, 'muka'), 5500)
  assert.equal(shopUnits(db, 'yaico'), 10)
  assert.equal(shopUnits(db, 'tort'), 5)
  assert.equal(tovar(db, 'tort').cost.toString(), '9.8')

  // Деньги поставщику за свой торт не идут — накладная на нуль
  assert.equal(arrival.total.toString(), '0')
  // А себестоимость в строке есть: по ней считаются отчёты
  assert.equal(arrival.items.length, 1)
  assert.equal(db.items[0].cost.toString(), '9.8')

  // Выпуск записан и подписан этим приходом — по нему приход и отменят
  assert.equal(db.productions.length, 1)
  assert.equal(db.productions[0].clientId, `${arrival.id}:v0`)
  assert.equal(db.productions[0].units, 5)
  assert.equal(db.productions[0].cost.toString(), '49')
})

test('смешанная накладная: в сумму и долг идёт только купленное', async () => {
  const { db, service } = pekarnya({ suppliers: [{ id: 'sup1', name: 'Бакалея' }] })
  const arrival = await service.create(
    { supplierId: 'sup1', debt: 100, items: [stroka(), stroka({ productId: 'soda', qty: 10, cost: 4 })] },
    'u1',
  )

  // 10 сод по 4 = 40; торт в сумму не идёт
  assert.equal(arrival.total.toString(), '40')
  assert.equal(arrival.debt.toString(), '40')
  assert.equal(db.suppliers[0].debt.toString(), '40')
  // Сода встала партией ЭТОГО прихода, торт — своей, от выпуска
  assert.equal(shopUnits(db, 'soda'), 10)
  assert.equal(db.batches.filter((b) => b.arrivalId === arrival.id).map((b) => b.productId).join(), 'soda')
  assert.equal(shopUnits(db, 'tort'), 5)
})

test('не хватает сырья — приход не проводится, и сказано, чего не хватает', async () => {
  const { db, service } = pekarnya({ syrio: [{ productId: 'muka', units: 1000, cost: D(6) }, { productId: 'yaico', units: 30, cost: D(2) }] })
  await assert.rejects(() => service.create({ items: [stroka()] }, 'u1'), (e) => {
    assert.match(e.message, /Не хватает сырья в «Сырье»/)
    assert.match(e.message, /Мука: нужно 1,5 кг, есть 1 кг/)
    assert.match(e.message, /Хватит на 3 шт/)
    // И сказано, что делать: недостающее переносят со склада сырья
    assert.match(e.message, /Перенесите недостающее со склада сырья в «Сырьё»\./)
    return true
  })
  // Отказ — ДО первого списания: сырьё не тронуто, торта на полке нет
  assert.equal(shopUnits(db, 'muka'), 1000)
  assert.equal(shopUnits(db, 'yaico'), 30)
  assert.equal(shopUnits(db, 'tort'), 0)
  assert.equal(db.productions.length, 0)
})

test('мешки на складе сырья приход не спасают — их переносят в «Сырьё» руками', async () => {
  // В работе пусто, зато на складе сырья его вдоволь: приход всё равно откажет —
  // ровно эту путаницу и разводит отдельный раздел «Склад сырья» (1.8.43)
  const { db, service } = pekarnya({ syrio: [], sklad: V_RABOTE })
  await assert.rejects(() => service.create({ items: [stroka()] }, 'u1'), (e) => {
    assert.match(e.message, /Не хватает сырья в «Сырье»/)
    assert.match(e.message, /Перенесите недостающее со склада сырья в «Сырьё»\./)
    return true
  })
  // Запас на складе сырья не тронут — его переносят отдельным действием
  assert.equal(skladUnits(db, 'muka'), 7000)
  assert.equal(shopUnits(db, 'tort'), 0)
})

test('удаление прихода: торт снят с полки, сырьё вернулось в «Сырьё»', async () => {
  const { db, tx, service } = pekarnya()
  const arrival = await service.create({ items: [stroka()] }, 'u1')
  assert.equal(await removeArrivalIn(tx, arrival.id), true)

  assert.equal(shopUnits(db, 'tort'), 0)
  // Сырьё вернулось теми же партиями и с их ценой — туда же, откуда его брали
  assert.equal(shopUnits(db, 'muka'), 7000)
  assert.equal(shopUnits(db, 'yaico'), 30)
  // Возврат ложится отдельной партией с ценой той, из которой брали: по 6 за кг снова 2 кг
  const mukaPoCene = db.batches
    .filter((b) => b.productId === 'muka')
    .reduce((m, b) => m.set(b.cost.toString(), (m.get(b.cost.toString()) || 0) + b.units), new Map())
  assert.deepEqual([...mukaPoCene.entries()].sort(), [['5', 5000], ['6', 2000]])
  // Ни прихода, ни выпуска больше нет
  assert.equal(db.arrivals.length, 0)
  assert.equal(db.productions.length, 0)
})

test('приход своего товара не правится — только удалить и провести заново', async () => {
  const { tx, service } = pekarnya()
  const arrival = await service.create({ items: [stroka()] }, 'u1')
  await assert.rejects(
    () => updateArrivalIn(tx, arrival.id, { items: [{ id: 'it1', qty: 3, pieces: 0, cost: 0, discount: 0 }] }),
    (e) => {
      assert.equal(e.message, SVOY_NE_PRAVITSYA)
      return true
    },
  )
})

test('свой товар на склад не приходит: готовое встаёт на полку магазина', async () => {
  const { db, service } = pekarnya()
  await assert.rejects(() => service.create({ place: 'sklad', items: [stroka()] }, 'u1'), (e) => {
    assert.equal(e.message, SVOY_NE_NA_SKLAD)
    return true
  })
  assert.equal(shopUnits(db, 'muka'), 7000)
})

test('собираемый в чеке товар приход не трогает: сырьё спишет продажа', async () => {
  const { db, service } = pekarnya({ mode: 'sale' })
  const arrival = await service.create({ items: [stroka({ cost: 100 })] }, 'u1')

  // Это обычная строка прихода: деньги в накладной, партия от прихода, сырьё на месте
  assert.equal(arrival.total.toString(), '500')
  assert.equal(shopUnits(db, 'tort'), 5)
  assert.equal(shopUnits(db, 'muka'), 7000)
  assert.equal(db.productions.length, 0)
})

// Выключенный модуль (1.8.44): окно техкарту не показывает и спрашивает цену поставщика —
// значит и сервер обязан считать торт обычным покупным товаром, а не списывать сырьё молча
test('модуль «Сырьё и состав» выключен: торт приходуется как покупной, сырьё на месте', async () => {
  const { db, service } = pekarnya()
  const arrival = await service.create({ items: [stroka({ cost: 100 })] }, 'u1', false)

  // Деньги в накладной есть, торт на полке, а мука и яйца не тронуты
  assert.equal(arrival.total.toString(), '500')
  assert.equal(shopUnits(db, 'tort'), 5)
  assert.equal(shopUnits(db, 'muka'), 7000)
  assert.equal(shopUnits(db, 'yaico'), 30)
  assert.equal(db.productions.length, 0)
  // И себестоимость — из накладной, а не из снятых партий
  assert.equal(db.items[0].cost.toString(), '100')
})

// Тот же приход на склад: при выключенном модуле запрета быть не должно —
// это уже не «свой товар», а обычный товар, и склад ему разрешён
test('модуль выключен: такой торт можно оприходовать и на склад', async () => {
  const { db, service } = pekarnya()
  const arrival = await service.create({ place: 'sklad', items: [stroka({ cost: 100 })] }, 'u1', false)
  assert.equal(arrival.total.toString(), '500')
  assert.equal(db.sklad.filter((b) => b.productId === 'tort').length, 1)
  assert.equal(db.productions.length, 0)
})

test('выпуск с кассы помнит свой ключ повтора: по нему приход и отменят', () => {
  const now = new Date('2026-12-11T10:00:00.000Z')
  // Касса подписывает выпуск приходом, который сама же и завела
  const p = parseProduction({ id: 'v1', clientId: VYPUSK_KEY('arr77', 0), productId: 'tort', units: 5 }, now)
  assert.equal(p.clientId, 'arr77:v0')
  assert.equal(VYPUSK_KEY('arr77', 0), 'arr77:v0')
  // Касса прежней версии ключа не присылает — сервер возьмёт её номер документа
  assert.equal(parseProduction({ id: 'v2', productId: 'tort', units: 1 }, now).clientId, null)
})
