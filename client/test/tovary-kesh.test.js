// ── Сохранённые товары переживают открытие сайта заново (1.8.38) ──
//
// Жалоба магазина: «иногда список товаров показывает, а иногда просто идёт загрузка».
// Нашли замером: ключ входа живёт во вкладке, и в НОВОЙ вкладке его ещё нет — код
// магазина до входа равен 'net'. Слой данных читал кэш под этим кодом, видел на диске
// «чужой» магазин и СТИРАЛ все товары. Отметка (до какого изменения товары получены)
// при этом лежала отдельно, в localStorage, и переживала стирание. После входа сайт
// говорил серверу «у меня всё есть с отметки N», слышал «ничего не менялось» — и
// оставался с пустым списком навсегда, до первой правки товара в магазине.
//
// Здесь закрыты обе половины поломки: кэш не стирается, пока магазин неизвестен, и
// отметка живёт только вместе со списком, в одной записи с ним.
//
// Запуск: npm test (в папке client).
import test from 'node:test'
import assert from 'node:assert/strict'

// ── Заглушки браузера — до загрузки слоя данных ──
const ls = new Map()
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  key: (i) => [...ls.keys()][i] ?? null,
  get length() {
    return ls.size
  },
}
const ss = new Map()
globalThis.sessionStorage = {
  getItem: (k) => (ss.has(k) ? ss.get(k) : null),
  setItem: (k, v) => ss.set(k, String(v)),
  removeItem: (k) => ss.delete(k),
}
globalThis.document = { visibilityState: 'visible', addEventListener() {}, querySelector: () => null }
globalThis.window = { addEventListener() {}, location: { reload() {} } }

const res = (data) => ({
  ok: true,
  status: 200,
  headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'application/json' : null) },
  json: async () => data,
  text: async () => JSON.stringify(data),
})
const prosheno = []
let otvet = null
globalThis.fetch = async (url) => {
  const s = String(url)
  if (s.includes('/products')) {
    prosheno.push(s.replace(/^.*\/api/, ''))
    return res(otvet)
  }
  return res([])
}

const VLADELEC = JSON.stringify({ id: 'u1', name: 'Владелец', role: 'founder', pharmacy: { code: 'shifo', name: 'Шифо' } })
const TOVARY = [
  { id: 'a', name: 'Аспирин', stock: 3 },
  { id: 'n', name: 'Нурофен', stock: 5 },
]

const tovaryDb = await import('../src/db/tovaryDb.js')
const settle = (ms = 0) => new Promise((r) => setTimeout(r, ms))

// Диск магазина «shifo»: два товара и отметка — как после прошлой работы
const diskSo = (rows, cursor, code = 'shifo') => {
  const h = tovaryDb.memoryStorage(rows)
  // memoryStorage отдаёт meta только после записи — кладём её так же, как это делает сайт
  return h.zapisat({ full: true, rows, upsert: [], remove: [], meta: { code, cursor } }).then(() => h)
}

// ── Новая вкладка: вход ещё не сделан ──
const hranilishe = await diskSo(TOVARY, '500')
tovaryDb.setTovaryStorage(hranilishe)
ss.delete('apteka_user') // ключа входа во вкладке нет — ровно как при открытии сайта заново
const store = await import('../src/db/store.js')
await settle(0)

test('магазин ещё неизвестен — сохранённые товары не стираются', async () => {
  const naDiske = await hranilishe.all()
  assert.equal(naDiske.length, 2, 'кэш стёрли до входа: после входа показывать будет нечего')
  assert.equal((await hranilishe.meta()).code, 'shifo', 'отметку магазина тоже стёрли')
})

test('после входа список и отметка приходят с диска, а на сервер уходит отметка', async () => {
  ss.set('apteka_user', VLADELEC)
  store.rehydrateForShop()
  await settle(0)
  assert.deepEqual(
    store.db.get('products').map((p) => p.id),
    ['a', 'n'],
    'список с диска не показался — человек увидит пустую таблицу',
  )
  otvet = { full: false, cursor: '500', poryadok: 'name', upsert: [], remove: [] }
  await store.fetchKey('products')
  await settle(0)
  assert.equal(prosheno.at(-1), '/products?since=500', `отметка с диска не ушла на сервер: ${prosheno.at(-1)}`)
  assert.equal(store.db.get('products').length, 2, '«ничего не менялось» не должно опустошать список')
})

test('отметка прежних версий из localStorage больше не в ходу', () => {
  // 1.8.35–1.8.37 держали её отдельно от списка — отсюда и взялась поломка
  assert.equal(ls.get('apteka_cache_v3_shifo_products_cursor'), undefined, 'старый ключ отметки не убрали')
})

// ── Отдельный сайт: на диске осталась отметка, а товаров нет ──
// Так бывает, когда хранилище браузера почистили извне. Сайт обязан это пережить:
// отметку забыть и спросить весь список заново, а не остаться с пустым экраном
test('отметка есть, а списка нет — сайт сам просит весь список заново', async () => {
  const pustoy = await diskSo([], '900', 'salom')
  tovaryDb.setTovaryStorage(pustoy)
  ss.set('apteka_user', JSON.stringify({ id: 'u1', name: 'Владелец', role: 'founder', pharmacy: { code: 'salom', name: 'Салом' } }))
  const store2 = await import('../src/db/store.js?zanovo=1')
  await settle(0)
  prosheno.length = 0
  // Сервер честно отвечает «с отметки 900 ничего не менялось»
  otvet = { full: false, cursor: '900', poryadok: 'name', upsert: [], remove: [] }
  const vtoroy = { full: true, cursor: '950', poryadok: 'name', upsert: TOVARY, remove: [] }
  globalThis.fetch = async (url) => {
    const s = String(url)
    if (s.includes('/products')) {
      prosheno.push(s.replace(/^.*\/api/, ''))
      return res(prosheno.length === 1 ? otvet : vtoroy)
    }
    return res([])
  }
  await store2.fetchKey('products')
  await settle(20)
  assert.deepEqual(prosheno, ['/products?since=900', '/products?since=0'], `сайт не переспросил список: ${prosheno.join(' , ')}`)
  assert.deepEqual(
    store2.db.get('products').map((p) => p.id),
    ['a', 'n'],
    'список так и не появился',
  )
})

// ── Выход без связи ──
// Кассир вышел, интернета нет. Следующий войдёт тоже без интернета — и должен
// найти товары на месте, иначе продавать нечем
test('выход без связи оставляет товары своего магазина на диске', async () => {
  const disk = await diskSo(TOVARY, '700', 'shifo')
  tovaryDb.setTovaryStorage(disk)
  store.resetStore({ keepShop: 'shifo' })
  await settle(0)
  assert.equal((await disk.all()).length, 2, 'товары стёрли: следующий вход без интернета останется без товаров')
})

test('обычный выход убирает товары с диска', async () => {
  const disk = await diskSo(TOVARY, '700', 'shifo')
  tovaryDb.setTovaryStorage(disk)
  store.resetStore()
  await settle(0)
  assert.equal((await disk.all()).length, 0, 'чужой кассир увидел бы товары прежнего магазина')
})

// Защита от чужого магазина осталась на месте: владелец сервиса заглянул в магазин
// клиента — товары прежнего магазина на экран не попадают и с диска убираются
test('чужой магазин — кэш не показывается и стирается', async () => {
  const chuzhoy = await diskSo(TOVARY, '700', 'shifo')
  tovaryDb.setTovaryStorage(chuzhoy)
  const dannye = await tovaryDb.prochitat('salom')
  assert.equal(dannye, null, 'отдали чужой список')
  assert.equal((await chuzhoy.all()).length, 0, 'чужой кэш остался лежать')
})

test('магазин не назван — хранилище не читаем и не трогаем', async () => {
  const disk = await diskSo(TOVARY, '700', 'shifo')
  tovaryDb.setTovaryStorage(disk)
  assert.equal(await tovaryDb.prochitat(''), null)
  assert.equal((await disk.all()).length, 2, 'стёрли кэш, пока магазин был неизвестен')
})
