// ── Своя накладная без нулей (1.8.46) ──
//
// Приход своих изделий (торт с техкартой, «делается заранее») поставщику не оплачивают:
// сумма такой накладной всегда ноль, а сырьё спишется по техкарте. Ноль, написанный
// рядом с кнопкой — «К оплате поставщику 0 сомони» — читался как ошибка, поэтому денег
// в такой накладной не показываем вовсе: ни у кнопки, ни в итогах справа, ни в клетках
// таблицы. Остаётся то, что правда есть: позиции, количество и ожидаемая выручка.
//
// Правило держится на одном признаке: вся накладная своя. Хватит одной покупной строки —
// суммы возвращаются, за неё деньги отдают.
//
// Запуск: npm test (в папке client)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { lineFromProduct, summary } from '../src/lib/prihod.js'

const BASE = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')
const SRC = (...p) => readFileSync(join(BASE, ...p), 'utf8')

// Торт делают сами: цены поставщика у него нет, в строку приход кладёт ноль (1.8.42)
const tort = { id: 'tort', name: 'Торт', unit: 'шт', unitsPerPack: 1, cost: 0, price: 300 }
const muka = { id: 'muka', name: 'Мука', unit: 'кг', unitsPerPack: 1000, cost: 7, price: 9 }
const svoya = (qty) => ({ ...lineFromProduct(tort), base: '0', usd: '', disc: '', svoy: true, qty: String(qty) })

// ── 1. Ноль там и правда ноль ──
test('своя накладная: к оплате ноль, а выручка настоящая', () => {
  const s = summary([svoya(10)])
  assert.equal(s.base, 0, 'закупки не было')
  assert.equal(s.total, 0, 'платить поставщику нечего')
  assert.equal(s.discount, 0)
  assert.equal(s.retail, 3000, '10 тортов по 300 — вот это и покажем')
  assert.equal(s.count, 1)
  assert.equal(s.packs, 10)
  // Наценка при нулевом закупе выходит «0% · 3000» — само по себе противоречие, и это
  // ещё один повод её не показывать
  assert.equal(s.markupPct, 0)
  assert.equal(s.markup, 3000)
})

test('есть покупная строка — суммы настоящие, прятать нечего', () => {
  const pokupnaya = { ...lineFromProduct(muka), qty: '5' }
  const s = summary([svoya(2), pokupnaya])
  assert.equal(s.total, 35, '5 кг муки по 7 — за них платят')
  assert.equal(s.retail, 645, '600 за торты + 45 за муку')
})

// ── 2. Разметка: где деньги скрыты ──
test('блок у кнопки: в своей накладной ни суммы, ни строчки «поз.»', () => {
  const s = SRC('pages', 'prihod', 'NewArrival.jsx')
  // «К оплате поставщику» и сумма — только когда есть за что платить
  assert.match(s, /\{!vsyoSvoyo && \(<>\s+<span>\{t\('К оплате поставщику'\)\}<\/span>\s+<b>\{money\(total\)\}<\/b>/)
  // Долларовая подпись шла второй строкой суммы — ушла вместе с ней
  assert.match(s, /data-testid="prh-total-usd"[\s\S]{0,220}<\/>\)\}/)
  assert.match(s, /\{!vsyoSvoyo && <small>\{lines\.length\} \{t\('поз\.'\)\}/)
  // Кнопка остаётся всегда — ради неё всё и затевалось
  assert.match(s, /data-tour="af\.submit" disabled=\{!lines\.length\} onClick=\{submit\}/)
  // Ярлык «на склад» деньгами не является и остаётся
  assert.match(s, /data-testid="prh-na-sklad"/)
})

test('итоги справа: в своей накладной остаются позиции, количество и выручка', () => {
  const s = SRC('pages', 'prihod', 'NewArrival.jsx')
  const dl = s.slice(s.indexOf('<dl>'), s.indexOf('</dl>'))
  assert.ok(dl.includes("<div><dt>{t('Позиций')}</dt>"), 'позиции видны всегда')
  assert.ok(dl.includes("<div><dt>{t('Кол-во')}</dt>"), 'количество видно всегда')
  // Четыре денежные строки — под одним условием
  const dengi = dl.slice(dl.indexOf('{!vsyoSvoyo && (<>'), dl.indexOf('</>)}'))
  for (const p of ['Сумма', 'Скидка', 'Итого', 'Ожидаемая наценка']) {
    assert.ok(dengi.includes(`{t('${p}')}`), `«${p}» прячется в своей накладной`)
  }
  // Выручка — вне условия: она настоящая. Без денежных строк она единственный итог
  // накладной, поэтому её и выделяем золотым
  assert.match(dl, /\{vsyoSvoyo \? 'prh-sum-total' : undefined\}><dt>\{t\('Ожидаемая выручка'\)\}/)
})

test('клетки таблицы: у своей строки прочерк вместо нуля', () => {
  const s = SRC('pages', 'prihod', 'NewArrival.jsx')
  // Признак берётся у строки, а не у накладной: торт в смешанной накладной тоже без цены.
  // Модуль «Сырьё и состав» выключен — своих изделий нет, цену торта спрашивают и показывают
  assert.match(s, /const svoya = rawOn && svoyaStroka\(l\)/)
  assert.match(s, /data-label=\{t\('Цена'\)\}>\s+\{svoya \? '—' : n2\(num\(l\.base\)\)\}/)
  assert.match(s, /data-label=\{t\('Цена со скидкой'\)\}>\{svoya \? '—' : n2\(lineCost\(l\)\)\}/)
  assert.match(s, /data-label=\{t\('Итого'\)\}><b>\{svoya \? '—' : n2\(lineTotal\(l\)\)\}<\/b>/)
  // Долларовая подпись под ценой у своей строки не появится: валюты у неё нет
  assert.match(s, /\{!svoya && l\.cur === 'usd'/)
  // Розничная цена и сумма в рознице не тронуты — их вписывают руками
  assert.match(s, /data-label=\{t\('Розн\. цена'\)\}[^\r\n]*\s+\{n2\(num\(l\.price\)\)\}/)
  assert.match(s, /data-label=\{t\('Сумма в рознице'\)\}>\{n2\(lineRetail\(l\)\)\}<\/td>/)
})

test('подвал таблицы: итог своей накладной — прочерк, а количество и розница на месте', () => {
  const s = SRC('pages', 'prihod', 'NewArrival.jsx')
  assert.match(s, /data-label=\{t\('Сумма'\)\}>\{vsyoSvoyo \? '—' : n2\(s\.base\)\}/)
  assert.match(s, /data-label=\{t\('Итого'\)\}>\{vsyoSvoyo \? '—' : n2\(s\.total\)\}/)
  assert.match(s, /data-label=\{t\('Кол-во'\)\}>\{n2\(s\.packs\)\}/)
  assert.match(s, /data-label=\{t\('Сумма в рознице'\)\}>\{n2\(s\.retail\)\}/)
})

// ── 3. Признак не переехал ──
test('своя накладная определяется там же, где и раньше', () => {
  const s = SRC('pages', 'prihod', 'NewArrival.jsx')
  assert.match(s, /const vsyoSvoyo = rawOn && lines\.length > 0 && lines\.every\(svoyaStroka\)/)
  // Подсказка слева остаётся: она и объясняет, почему денег нет
  assert.match(s, /data-testid="prh-svoyo"/)
  assert.match(s, /Это свои изделия: поставщику платить не за что/)
})
