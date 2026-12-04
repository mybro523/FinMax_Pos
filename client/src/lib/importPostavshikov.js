// ── Поставщики из Excel (04.12.2026) ──
//
// Магазин переходит на FinMax со своей программой, и список поставщиков с долгами у него уже
// есть — выгружен в Excel. Набивать полторы сотни строк руками никто не будет, поэтому файл
// читается здесь, в браузере, а на сервер уходит готовый список.
//
// Колонки ищутся по шапке: «Поставщик», «Долг», «Телефон». Шапка обязательна — в отличие от
// товаров, угадывать нельзя: ошибиться колонкой здесь значит записать магазину чужие ДЕНЬГИ.
// Лишние колонки (ID из прежней программы, «Валюта») просто не читаются.
//
// Строка итога («Итого сумма» в конце выгрузки) поставщиком не становится: иначе в магазине
// появился бы «поставщик» с долгом на всю сумму выгрузки.
import { cellText } from './importTovarov.js'

export const MAX_POSTAVSHIKOV = 5000

const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
// Число из ячейки: Excel разделяет тысячи пробелами, в том числе неразрывным,
// и ставит запятую вместо точки. \s в JS ловит и неразрывный пробел тоже
const num = (s) => {
  const t = String(s ?? '').replace(/\s/g, '').replace(',', '.')
  if (!t) return NaN
  return Number(t)
}

// Слова шапки → поле поставщика
const SHAPKA = [
  ['name', /поставщ|контраген|^наимен|^назван|^supplier|^name$/i],
  ['debt', /долг|задолж|сальдо|^debt|^balance/i],
  ['phone', /телеф|^тел\.?$|^phone|моб/i],
]

// Итоговая строка выгрузки — не поставщик
// Без \b: границу слова регулярка JS считает по латинским буквам, и после кириллического
// «Итого» её нет — строка «Итого сумма» прошла бы как поставщик с долгом на всю выгрузку
const ITOGO = /^(итого|всего|сумма|total|жамъ)(\s|:|$)/i

function shapkaOf(row) {
  const cols = {}
  row.forEach((cell, i) => {
    const t = clean(cellText(cell))
    if (!t || t.length > 40) return
    for (const [field, re] of SHAPKA) {
      if (cols[field] === undefined && re.test(t)) {
        cols[field] = i
        break
      }
    }
  })
  // Узнать надо хотя бы ДВЕ колонки: иначе заголовок отчёта «Отчёт о поставщикам» сам сойдёт
  // за шапку (в нём есть слово «поставщик»), и дальше колонки разъедутся
  return cols.name !== undefined && Object.keys(cols).length >= 2 ? cols : null
}

// rows — [{ n: номер строки в Excel, cells: [значения ячеек с колонки A] }] (prochitatXlsx).
// Ответ: { items, skipped, cols, total } — список для сервера, пропущенные строки с причиной
// (noname · itogo · dup · max), найденные колонки и сумма долгов из файла (для сверки глазами).
export function razobratPostavshikov(rows) {
  const list = (rows || []).filter((r) => r && Array.isArray(r.cells) && r.cells.some((v) => clean(cellText(v))))
  let cols = null
  let start = 0
  for (let i = 0; i < Math.min(10, list.length); i++) {
    const s = shapkaOf(list[i].cells)
    if (s) {
      cols = s
      start = i + 1
      break
    }
  }
  if (!cols) {
    return { items: [], skipped: [], cols: {}, total: 0, error: 'Не нашлась строка с заголовками: нужна колонка «Поставщик», рядом — «Долг» и «Телефон»' }
  }

  const items = []
  const skipped = []
  const byName = new Map()
  let total = 0
  for (const r of list.slice(start)) {
    const get = (f) => (cols[f] === undefined ? '' : clean(cellText(r.cells[cols[f]])))
    const name = get('name').slice(0, 120)
    if (!name) {
      skipped.push({ n: r.n, why: 'noname', text: '' })
      continue
    }
    if (ITOGO.test(name)) {
      skipped.push({ n: r.n, why: 'itogo', text: name })
      continue
    }
    // Один и тот же поставщик дважды в файле: берём первую строку — название в базе уникально
    const key = name.toLowerCase()
    if (byName.has(key)) {
      skipped.push({ n: r.n, why: 'dup', ref: byName.get(key), text: name })
      continue
    }
    if (items.length >= MAX_POSTAVSHIKOV) {
      skipped.push({ n: r.n, why: 'max', text: name })
      continue
    }
    const it = { name }
    const phone = get('phone').slice(0, 60)
    if (phone) it.phone = phone
    const debt = num(get('debt'))
    // Долг кладём только положительный: пусто, ноль и минус — поставщик без долга
    if (Number.isFinite(debt) && debt > 0) {
      it.openingDebt = Math.round(debt * 100) / 100
      total = Math.round((total + it.openingDebt) * 100) / 100
    }
    byName.set(key, r.n)
    items.push(it)
  }
  return { items, skipped, cols, total }
}
