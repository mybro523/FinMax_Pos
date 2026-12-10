// ── История активности кассы (1.8.26) ──
//
// Журнал всего, что делали на этом компьютере: и документы (продажа, приход, расход,
// деньги в кассе), и правки справочников (цена товара, сотрудник, категория). Нужен
// владельцу, чтобы найти ошибочную запись и убрать её.
//
// Пишется из ОДНОЙ точки — шлюза (gateway.mjs), после удачного запроса. Там видно всё
// нужное: какой это был раздел, кто его сделал и что получилось. Поэтому новый раздел
// попадает в журнал сам, без правок в его обработчике.
//
// Два правила, на которых всё держится (те же, что на сервере):
//   • удачная запись — строка в журнал;
//   • удачное удаление документа — не строка «удалено», а СНЯТИЕ всех строк про этот
//     документ. После удаления следов не остаётся ни в деньгах, ни здесь.
// У правок справочников документа нет: их видно, но удалять нечего.
import { recipeOf } from './catalog.mjs'
import { newId, q } from './db.mjs'

// Путь раздела → как он называется и есть ли у него документ.
// Порядок важен: длинные пути выше коротких
const RAZDELY = [
  [/^\/supplier-payments/, 'supplierpayment', 'Оплата поставщику', true],
  [/^\/supplier-returns/, 'supplierreturn', 'Возврат поставщику', true],
  [/^\/expense-categories/, 'expensecategory', 'Статья расхода', false],
  [/^\/income-categories/, 'incomecategory', 'Статья дохода', false],
  [/^\/product-types/, 'producttype', 'Вид товара', false],
  [/^\/pay-services/, 'payservice', 'Приём оплаты', false],
  [/^\/cash-moves/, 'cashmove', 'Деньги в кассе', true],
  [/^\/shifts\/cash/, 'cashmove', 'Деньги в кассе', true],
  // Погашение долга покупателя — свой раздел, со своим документом (1.8.34): прежде
  // оно попадало в журнал как «Покупатель — заведено» и не удалялось вовсе
  [/^\/customers\/[^/]+\/pay$/, 'debtpay', 'Погашение долга', true],
  [/^\/payments/, 'debtpay', 'Погашение долга', true],
  [/^\/sales/, 'sale', 'Продажа', true],
  [/^\/returns/, 'return', 'Возврат покупателю', true],
  [/^\/arrivals/, 'arrival', 'Поступление товара', true],
  [/^\/writeoffs/, 'writeoff', 'Списание', true],
  [/^\/inventory/, 'inventory', 'Пересчёт остатков', true],
  [/^\/expenses/, 'expense', 'Расход', true],
  [/^\/incomes/, 'income', 'Доход', true],
  [/^\/shifts/, 'shift', 'Смена кассы', true],
  [/^\/sklad/, 'sklad', 'Склад', true],
  [/^\/production/, 'production', 'Выпуск продукции', true],
  [/^\/products/, 'product', 'Товар', false],
  [/^\/suppliers\/import$/, 'supplier', 'Поставщики из Excel', false],
  [/^\/suppliers/, 'supplier', 'Поставщик', false],
  [/^\/customers/, 'customer', 'Покупатель', false],
  [/^\/categories/, 'category', 'Категория', false],
  [/^\/users/, 'user', 'Сотрудник', false],
  [/^\/roles/, 'role', 'Роль', false],
  [/^\/deferred/, 'deferred', 'Отложенный товар', false],
  [/^\/shop/, 'shop', 'Магазин', false],
]

// Вход и служебное в журнал не идут: это не действия с товаром и деньгами
const MIMO = /^\/(auth|activity|backup|licence|standalone|print|settings)\b/

const GLAGOL = { POST: 'create', PUT: 'update', PATCH: 'update', DELETE: 'delete' }
const SLOVO = { create: 'заведено', update: 'изменено', delete: 'удалено' }

const stroka = (v) => (typeof v === 'string' ? v.trim() : '')
const chislo = (v) => {
  const n = Number(v)
  return Number.isFinite(n) && n !== 0 ? Math.round(n * 100) / 100 : null
}

// Номер документа: из того, что вернул обработчик, или из адреса (удаление и правка).
// Служебные хвосты адреса («/inventory/<номер>/apply», «/shifts/close») за номер не
// принимаем: номера в базе длинные, а короткие всегда с цифрой — слова маршрутов нет
const HVOSTY = new Set(['apply', 'close', 'open', 'cash', 'pay', 'count', 'restore', 'logo', 'password', 'import', 'export', 'merge', 'move', 'cancel', 'toshop', 'edit'])
const pohozhNaNomer = (p) => /^[A-Za-z0-9_-]{12,}$/.test(p) || /^(?=.*\d)[A-Za-z0-9_-]{2,}$/.test(p)
function idIzPuti(route) {
  const parts = String(route || '').split('/').filter(Boolean)
  for (let i = parts.length - 1; i >= 1; i--) {
    const p = parts[i]
    if (!HVOSTY.has(p.toLowerCase()) && pohozhNaNomer(p)) return p
  }
  return null
}
function docIdOf(route, data) {
  const d = data && typeof data === 'object' ? data : {}
  if (stroka(d.id)) return stroka(d.id)
  for (const v of Object.values(d)) {
    if (v && typeof v === 'object' && stroka(v.id)) return stroka(v.id)
  }
  return idIzPuti(route)
}

// Имя для строки журнала — чтобы владелец узнал запись в лицо
function imyaOf(body, data) {
  for (const o of [data, body]) {
    if (!o || typeof o !== 'object') continue
    for (const k of ['name', 'category', 'supplier', 'login']) {
      if (stroka(o[k])) return stroka(o[k])
    }
  }
  return ''
}

// Сумма записи, если она есть
function summaOf(body, data) {
  for (const o of [data, body]) {
    if (!o || typeof o !== 'object') continue
    for (const k of ['total', 'amount', 'sum']) {
      const n = chislo(o[k])
      if (n !== null) return n
    }
    for (const v of Object.values(o)) {
      if (v && typeof v === 'object') {
        for (const k of ['total', 'amount', 'sum']) {
          const n = chislo(v[k])
          if (n !== null) return n
        }
      }
    }
  }
  return null
}

// Описание действия для журнала. null — такое не записываем
export function opisat(method, route, body, data) {
  const glagol = GLAGOL[String(method || '').toUpperCase()]
  if (!glagol) return null
  const put = String(route || '')
  if (MIMO.test(put)) return null
  const hit = RAZDELY.find(([re]) => re.test(put))
  if (!hit) return null
  const [, section, label, doc] = hit
  const imya = imyaOf(body, data)
  // Загрузка списком (поставщики из Excel) отвечает «сколько заведено, сколько уже было».
  // В журнале важно само число: «заведено» в единственном числе о 135 поставщиках
  // ничего не говорит. Как на сервере — server/src/activity/describe.ts
  const skolko = Number.isFinite(Number(data?.created)) && Number.isFinite(Number(data?.existed)) ? Number(data.created) : null
  return {
    section,
    kind: `${section}.${glagol}`,
    title: skolko === null ? `${imya ? `${label} «${imya}»` : label} — ${SLOVO[glagol]}` : `${label} — заведено ${skolko}`,
    amount: summaOf(body, data),
    // Номер записи храним всегда (1.8.34): у документа по нему удаляют, у справочника —
    // отменяют правку. Погашение долга приходит в ответе номером погашения: сам ответ —
    // карточка покупателя, и её номер за документ принимать нельзя
    docId: section === 'debtpay' ? stroka(data?.paymentId) || null : docIdOf(route, data),
    doc,
  }
}

// Документ удалили — его следов в журнале быть не должно
export function dropDoc(db, docId) {
  if (!docId) return
  try {
    q(db, 'DELETE FROM activity WHERE docId = ?').run(docId)
  } catch {
    /* журнал не важнее продажи */
  }
}

// Записать действие. Журнал вспомогательный: его сбой не должен ронять продажу.
// before (1.8.34) — снимок записи справочника ДО правки: по нему владелец её отменяет
export function logActivity(db, { method, route, body, data, user, now, log, before } = {}) {
  try {
    const z = opisat(method, route, body, data)
    if (!z) return
    if (String(method).toUpperCase() === 'DELETE' && z.doc && z.docId) return dropDoc(db, z.docId)
    q(
      db,
      'INSERT INTO activity (id, at, userId, userName, kind, section, docId, title, amount, before) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      newId(),
      new Date(now ?? Date.now()).toISOString(),
      user?.id ?? null,
      user?.name || '',
      z.kind,
      z.section,
      z.docId,
      z.title,
      z.amount === null ? null : String(z.amount),
      before === undefined || before === null ? null : JSON.stringify(before),
    )
  } catch (e) {
    log?.error?.('история активности: запись не удалась', e)
  }
}

// ── Отмена действия (1.8.34) ──
//
// Раздел журнала → таблица справочника кассы. По ней снимается «как было» перед правкой
// и по ней же прежние значения возвращаются при отмене. Разделы документов сюда не входят:
// их удаляют целиком, своим разделом, с пересчётом остатков и денег
export const REF_TABLES = {
  product: 'products',
  category: 'categories',
  producttype: 'product_types',
  payservice: 'pay_services',
  expensecategory: 'expense_categories',
  incomecategory: 'income_categories',
  supplier: 'suppliers',
  customer: 'customers',
  deferred: 'deferred',
}

// Разделы, у которых есть документ (их удаление — дело самого раздела)
export const DOC_SECTIONS = new Set(RAZDELY.filter(([, , , doc]) => doc).map(([, section]) => section))

// Снимок записи справочника ДО правки. Делается в шлюзе, до обработчика: иначе прежние
// значения пропадут вместе с ответом, и отменять ошибочную правку будет нечем
export function snapshotRef(db, method, route) {
  const m = String(method || '').toUpperCase()
  if (m !== 'PUT' && m !== 'PATCH' && m !== 'DELETE') return null
  const hit = RAZDELY.find(([re]) => re.test(String(route || '')))
  if (!hit) return null
  const [, section, , doc] = hit
  if (doc) return null
  const tbl = REF_TABLES[section]
  const id = idIzPuti(route)
  if (!tbl || !id) return null
  try {
    const row = q(db, `SELECT * FROM ${tbl} WHERE id = ?`).get(id) ?? null
    // Техкарта товара (1.8.33) лежит отдельной таблицей: без неё отмена правки вернула бы
    // цену, но не состав. Как на сервере — там снимок тоже берётся вместе с составом
    return row && section === 'product' ? { ...row, recipe: recipeOf(db, id) } : row
  } catch {
    return null
  }
}

// Строка журнала по номеру — для отмены действия
export function activityRow(db, id) {
  const r = q(db, 'SELECT id, at, userId, userName, kind, section, docId, title, amount, before FROM activity WHERE id = ?').get(id)
  if (!r) return null
  let before = null
  try {
    before = r.before ? JSON.parse(r.before) : null
  } catch {
    before = null
  }
  return { ...r, amount: r.amount === null ? null : Number(r.amount), before }
}

// Убрать одну строку журнала, не трогая данные: так убирают записи, которые отменить нечем
export function dropActivityRow(db, id) {
  q(db, 'DELETE FROM activity WHERE id = ?').run(id)
  return { ok: true, id }
}

// Сколько строк отдаём за раз
export const STRANICA = 100
export const MAX_STRANICA = 500

// Страница журнала, свежие первыми. before — «то, что старее этой строки»
export function listActivity(db, { section = '', q: poisk = '', before = '', limit } = {}) {
  const take = Math.min(Math.max(Number(limit) || STRANICA, 1), MAX_STRANICA)
  const where = []
  const args = []
  if (section) {
    where.push('section = ?')
    args.push(section)
  }
  if (String(poisk).trim()) {
    where.push('title LIKE ?')
    args.push(`%${String(poisk).trim()}%`)
  }
  if (before) {
    const edge = q(db, 'SELECT at, id FROM activity WHERE id = ?').get(before)
    if (edge) {
      where.push('(at < ? OR (at = ? AND id < ?))')
      args.push(edge.at, edge.at, edge.id)
    }
  }
  const sql = `SELECT id, at, userId, userName, kind, section, docId, title, amount FROM activity${
    where.length ? ` WHERE ${where.join(' AND ')}` : ''
  } ORDER BY at DESC, id DESC LIMIT ?`
  const rows = q(db, sql).all(...args, take + 1)
  const more = rows.length > take
  return {
    rows: rows.slice(0, take).map((r) => ({ ...r, amount: r.amount === null ? null : Number(r.amount) })),
    more,
  }
}
