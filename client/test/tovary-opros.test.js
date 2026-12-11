// ── Сайт спрашивает у сервера только изменения товаров (1.8.35) ──
// Проверяется весь путь: первый запрос — со «0» (отдай всё и назови отметку), дальше
// — с отметкой; изменения вкладываются в список; на диск уходят только изменившиеся
// карточки; «ничего не менялось» не трогает ни список, ни диск.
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
globalThis.sessionStorage = { getItem: (k) => (ss.has(k) ? ss.get(k) : null), setItem: (k, v) => ss.set(k, String(v)), removeItem: (k) => ss.delete(k) }
ss.set('apteka_user', JSON.stringify({ id: 'u1', name: 'Владелец', role: 'founder', pharmacy: { code: 'demo', name: 'Демо' } }))
ss.set('apteka_token', 'tok')
globalThis.document = { visibilityState: 'visible', addEventListener() {}, querySelector: () => null }
globalThis.window = { addEventListener() {}, location: { reload() {} } }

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
const res = (data) => ({
  ok: true,
  status: 200,
  headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'application/json' : null) },
  json: async () => data,
  text: async () => JSON.stringify(data),
})

const tovaryDb = await import('../src/db/tovaryDb.js')
const hranilishe = tovaryDb.memoryStorage()
tovaryDb.setTovaryStorage(hranilishe)

const { db, fetchKey } = await import('../src/db/store.js')
const settle = (ms = 0) => new Promise((r) => setTimeout(r, ms))

test('первый запрос — за всем списком, и сервер называет отметку', async () => {
  otvet = { full: true, cursor: '100', poryadok: 'name', upsert: [{ id: 'n', name: 'Нурофен', stock: 5 }, { id: 'a', name: 'Аспирин', stock: 3 }], remove: [] }
  await fetchKey('products')
  await settle(0)
  assert.equal(prosheno.at(-1), '/products?since=0', `спросили не то: ${prosheno.at(-1)}`)
  assert.deepEqual(db.get('products').map((p) => p.id), ['a', 'n'], 'список не разложен по названию — новые товары встанут не туда')
  assert.equal((await hranilishe.meta()).cursor, '100', 'отметка не сохранилась')
  assert.equal((await hranilishe.all()).length, 2, 'товары не легли на диск')
})

test('дальше спрашиваем с отметкой, и приходит только изменившееся', async () => {
  otvet = { full: false, cursor: '140', poryadok: 'name', upsert: [{ id: 'n', name: 'Нурофен', stock: 4 }, { id: 'b', name: 'Бинт', stock: 9 }], remove: ['a'] }
  await fetchKey('products')
  await settle(0)
  assert.equal(prosheno.at(-1), '/products?since=100', `отметка не ушла на сервер: ${prosheno.at(-1)}`)
  assert.deepEqual(db.get('products').map((p) => p.name), ['Бинт', 'Нурофен'], 'изменения вложились не так')
  assert.equal(db.get('products').find((p) => p.id === 'n').stock, 4)
  const naDiske = await hranilishe.all()
  assert.deepEqual(naDiske.map((p) => p.id).sort(), ['b', 'n'], 'на диске не то, что в списке')
})

test('ничего не менялось — список остаётся тем же самым', async () => {
  const bylo = db.get('products')
  otvet = { full: false, cursor: '180', poryadok: 'name', upsert: [], remove: [] }
  await fetchKey('products')
  await settle(0)
  assert.equal(db.get('products'), bylo, 'список пересобрали на пустом ответе')
  assert.equal(prosheno.at(-1), '/products?since=140')
})

test('сервер прежней версии отвечает списком — работаем и с ним', async () => {
  otvet = [{ id: 'z', name: 'Цитрамон' }]
  await fetchKey('products')
  await settle(0)
  assert.deepEqual(db.get('products').map((p) => p.id), ['z'])
  // Отметки у такого сервера нет — следующий раз снова просим всё
  await fetchKey('products')
  assert.equal(prosheno.at(-1), '/products?since=0')
})
