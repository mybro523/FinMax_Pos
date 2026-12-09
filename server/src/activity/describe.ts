// ── Что записать в историю активности (1.8.26) ──
//
// Перехватчик видит только метод запроса, путь и ответ. Здесь из них получается строка
// журнала человеческим языком: раздел, вид действия, название и сумма. Правило одно на
// раздел — появится новый, достаточно дописать строку сюда, а не искать места записи.
//
// doc: true — у раздела есть документ (продажа, расход, приход). У такой записи живёт
// docId: по нему запись удаляют вместе с документом и по нему же она исчезает из журнала.
// doc: false — правка справочника (цена товара, сотрудник, категория): показываем, но
// удалять нечего — там просто ставят новое значение.

export type Zapis = {
  section: string
  kind: string
  title: string
  amount: number | null
  docId: string | null
  doc: boolean
}

type Razdel = { test: RegExp; section: string; label: string; doc: boolean }

// Порядок важен: длинные пути выше коротких («/supplier-payments» прежде «/suppliers»)
const RAZDELY: Razdel[] = [
  { test: /^\/supplier-payments/, section: 'supplierpayment', label: 'Оплата поставщику', doc: true },
  { test: /^\/supplier-returns/, section: 'supplierreturn', label: 'Возврат поставщику', doc: true },
  { test: /^\/expense-categories/, section: 'expensecategory', label: 'Статья расхода', doc: false },
  { test: /^\/income-categories/, section: 'incomecategory', label: 'Статья дохода', doc: false },
  { test: /^\/product-types/, section: 'producttype', label: 'Вид товара', doc: false },
  { test: /^\/pay-services/, section: 'payservice', label: 'Приём оплаты', doc: false },
  { test: /^\/cash-moves/, section: 'cashmove', label: 'Деньги в кассе', doc: true },
  { test: /^\/shifts\/cash/, section: 'cashmove', label: 'Деньги в кассе', doc: true },
  { test: /^\/sales/, section: 'sale', label: 'Продажа', doc: true },
  { test: /^\/returns/, section: 'return', label: 'Возврат покупателю', doc: true },
  { test: /^\/arrivals/, section: 'arrival', label: 'Поступление товара', doc: true },
  { test: /^\/writeoffs/, section: 'writeoff', label: 'Списание', doc: true },
  { test: /^\/inventory/, section: 'inventory', label: 'Пересчёт остатков', doc: true },
  { test: /^\/expenses/, section: 'expense', label: 'Расход', doc: true },
  { test: /^\/incomes/, section: 'income', label: 'Доход', doc: true },
  { test: /^\/shifts/, section: 'shift', label: 'Смена кассы', doc: true },
  { test: /^\/sklad/, section: 'sklad', label: 'Склад', doc: true },
  { test: /^\/production/, section: 'production', label: 'Выпуск продукции', doc: true },
  { test: /^\/products/, section: 'product', label: 'Товар', doc: false },
  { test: /^\/suppliers\/import$/, section: 'supplier', label: 'Поставщики из Excel', doc: false },
  { test: /^\/suppliers/, section: 'supplier', label: 'Поставщик', doc: false },
  { test: /^\/customers/, section: 'customer', label: 'Покупатель', doc: false },
  { test: /^\/categories/, section: 'category', label: 'Категория', doc: false },
  { test: /^\/users/, section: 'user', label: 'Сотрудник', doc: false },
  { test: /^\/roles/, section: 'role', label: 'Роль', doc: false },
  { test: /^\/deferred/, section: 'deferred', label: 'Отложенный товар', doc: false },
  { test: /^\/discounts/, section: 'discount', label: 'Скидка', doc: false },
  { test: /^\/shop/, section: 'shop', label: 'Магазин', doc: false },
]

// Чего в журнале быть не должно. Вход и обновление ключа — это не действие в магазине, а
// обмен с кассой (/sync) приходит пачкой: его операции пишутся по одной при приёме
const MIMO = /^\/(auth|sync|activity|backup|health|licence|admin|events|reset)\b/

const GLAGOL: Record<string, string> = { POST: 'create', PUT: 'update', PATCH: 'update', DELETE: 'delete' }
// Как действие называется по-русски — для готовой строки журнала
const SLOVO: Record<string, string> = { create: 'заведено', update: 'изменено', delete: 'удалено' }

export const pathOf = (url: string) => String(url || '').split('?')[0].replace(/^\/api/, '').replace(/\/+$/, '') || '/'

// Номер документа в пути: «/expenses/abc123» → «abc123».
// Отличить номер от служебного хвоста («/inventory/<номер>/apply», «/shifts/close») можно
// по виду: номера в базе — это cuid, длинная строка; у коротких всегда есть цифра. А слова
// маршрутов — короткие и только из букв. Плюс список хвостов, которые точно не номера
const HVOSTY = new Set(['apply', 'close', 'open', 'cash', 'pay', 'count', 'restore', 'logo', 'password', 'import', 'export', 'merge', 'move', 'cancel'])
const pohozhNaNomer = (p: string) => /^[A-Za-z0-9_-]{12,}$/.test(p) || /^(?=.*\d)[A-Za-z0-9_-]{2,}$/.test(p)
function idIzPuti(path: string): string | null {
  const parts = path.split('/').filter(Boolean)
  for (let i = parts.length - 1; i >= 1; i--) {
    const p = parts[i]
    if (!HVOSTY.has(p) && pohozhNaNomer(p)) return p
  }
  return null
}

const chislo = (v: unknown): number | null => {
  const n = Number(v)
  return Number.isFinite(n) && n !== 0 ? Math.round(n * 100) / 100 : null
}
const stroka = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

// Как назвать запись: раздел плюс, если нашлось, имя — «Расход «Аренда»»
function nazvanie(label: string, body: any, result: any): string {
  const imya =
    stroka(result?.name) ||
    stroka(result?.category) ||
    stroka(result?.supplier) ||
    stroka(result?.login) ||
    stroka(body?.name) ||
    stroka(body?.category) ||
    stroka(body?.login)
  return imya ? `${label} «${imya}»` : label
}

// Сумма записи, если она есть: по ней в журнале видно цену ошибки
function summa(body: any, result: any): number | null {
  for (const v of [result?.total, result?.amount, result?.sum, result?.paid, body?.total, body?.amount, body?.sum]) {
    const n = chislo(v)
    if (n !== null) return n
  }
  return null
}

// Загрузка списком (поставщики из Excel) отвечает «сколько заведено, сколько уже было».
// В журнале важно само число: «заведено» в единственном числе о 135 поставщиках ничего
// не говорит. null — ответ не от загрузки списком
function skolkoZavedeno(result: any): number | null {
  const created = Number(result?.created)
  if (!Number.isFinite(created)) return null
  return Number.isFinite(Number(result?.existed)) ? created : null
}

// Описание запроса для журнала. null — такое не записываем (чтение или служебный путь)
export function describe(method: string, url: string, body: any, result: any): Zapis | null {
  const m = String(method || '').toUpperCase()
  const glagol = GLAGOL[m]
  if (!glagol) return null
  const path = pathOf(url)
  if (MIMO.test(path)) return null
  const razdel = RAZDELY.find((r) => r.test.test(path))
  if (!razdel) return null
  const docId = stroka(result?.id) || idIzPuti(path) || null
  const skolko = skolkoZavedeno(result)
  return {
    section: razdel.section,
    kind: `${razdel.section}.${glagol}`,
    title: skolko === null ? `${nazvanie(razdel.label, body, result)} — ${SLOVO[glagol]}` : `${razdel.label} — заведено ${skolko}`,
    amount: summa(body, result),
    docId: razdel.doc ? docId : null,
    doc: razdel.doc,
  }
}
