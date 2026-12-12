// ── Товары лежат в IndexedDB, а не в localStorage (1.8.35) ──
//
// В localStorage помещается около пяти мегабайт на весь сайт. 11 000 товаров — это
// уже четыре: ещё пара тысяч, и запись кэша начала бы молча срываться, а касса без
// интернета осталась бы без товаров. К тому же пишется туда строка целиком: всякий
// раз, когда у товара менялся остаток, программа собирала эти четыре мегабайта
// заново и на это время замирала.
//
// Здесь товары лежат по одному. Пришло изменение — переписываем только изменённые
// карточки, а не весь магазин. Хранилища как у очереди чеков (lib/offlineSales.js):
// IndexedDB; нет её (старый браузер, приватный режим) — не храним вовсе, списки
// возьмутся с сервера; в проверках — память.
//
// Расширение в путях указано намеренно: файл загружается и проверками, без сборщика.

const DB_NAME = 'finmax_tovary'
const DB_STORE = 'tovary'
const DB_META = 'meta'

function idbStorage() {
  let opened = null
  const open = () =>
    (opened ||= new Promise((resolve, reject) => {
      const r = indexedDB.open(DB_NAME, 1)
      r.onupgradeneeded = () => {
        const d = r.result
        if (!d.objectStoreNames.contains(DB_STORE)) d.createObjectStore(DB_STORE, { keyPath: 'id' })
        if (!d.objectStoreNames.contains(DB_META)) d.createObjectStore(DB_META)
      }
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => {
        opened = null
        reject(r.error)
      }
    }))
  const run = async (mode, stores, fn) => {
    const d = await open()
    return new Promise((resolve, reject) => {
      const t = d.transaction(stores, mode)
      const req = fn(...stores.map((s) => t.objectStore(s)))
      t.oncomplete = () => resolve(req && 'result' in req ? req.result : undefined)
      t.onerror = () => reject(t.error)
      t.onabort = () => reject(t.error || new Error('Запись прервана'))
    })
  }
  return {
    all: () => run('readonly', [DB_STORE], (s) => s.getAll()).then((x) => (Array.isArray(x) ? x : [])),
    meta: () =>
      run('readonly', [DB_META], (s) => s.get('x')).then((x) => (x && typeof x === 'object' ? x : { code: '', cursor: '' })),
    zapisat: ({ full, rows, upsert, remove, meta }) =>
      run('readwrite', [DB_STORE, DB_META], (s, m) => {
        if (full) {
          s.clear()
          for (const p of rows) if (p && p.id) s.put(p)
        } else {
          for (const id of remove) s.delete(id)
          for (const p of upsert) if (p && p.id) s.put(p)
        }
        return m.put(meta, 'x')
      }),
    clear: () =>
      run('readwrite', [DB_STORE, DB_META], (s, m) => {
        s.clear()
        return m.clear()
      }),
  }
}

// Хранилища нет — молча работаем без него
function nullStorage() {
  return {
    all: async () => [],
    meta: async () => ({ code: '', cursor: '' }),
    zapisat: async () => {},
    clear: async () => {},
  }
}

export function memoryStorage(initial = []) {
  const map = new Map(initial.map((r) => [r.id, r]))
  let meta = { code: '', cursor: '' }
  return {
    all: async () => [...map.values()].map((r) => ({ ...r })),
    meta: async () => ({ ...meta }),
    zapisat: async ({ full, rows, upsert, remove, meta: m }) => {
      if (full) {
        map.clear()
        for (const p of rows) if (p && p.id) map.set(p.id, p)
      } else {
        for (const id of remove) map.delete(id)
        for (const p of upsert) if (p && p.id) map.set(p.id, p)
      }
      meta = { ...m }
    },
    clear: async () => {
      map.clear()
      meta = { code: '', cursor: '' }
    },
  }
}

let storage = null
export function setTovaryStorage(s) {
  storage = s
}
function hranilishe() {
  if (storage) return storage
  try {
    storage = typeof indexedDB !== 'undefined' ? idbStorage() : nullStorage()
  } catch {
    storage = nullStorage()
  }
  return storage
}

// ── Что лежит на диске ──
// code — код магазина: кэш принадлежит своему магазину, чужой не подхватываем даже
// случайно. Не тот магазин — стираем и начинаем с чистого листа
export async function prochitat(code) {
  try {
    // Магазин не назван — не читаем и точно не стираем: неизвестный не значит чужой (1.8.38)
    if (!code) return null
    const h = hranilishe()
    const meta = await h.meta()
    if (meta.code !== code) {
      if (meta.code) await h.clear()
      return null
    }
    return { rows: await h.all(), cursor: String(meta.cursor || '') }
  } catch {
    return null
  }
}

// Записать изменения. full — пришёл весь список: кладём его целиком вместо прежнего
export async function zapisat(code, { full = false, rows = [], upsert = [], remove = [], cursor = '' } = {}) {
  try {
    await hranilishe().zapisat({ full, rows, upsert, remove: remove || [], meta: { code, cursor: String(cursor || '') } })
    return true
  } catch {
    return false
  }
}

export async function ochistit() {
  try {
    await hranilishe().clear()
  } catch {
    /* не вышло — в худшем случае кэш перечитается с сервера */
  }
}
