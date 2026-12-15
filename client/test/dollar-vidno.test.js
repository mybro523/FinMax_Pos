// ── Долларовые продажи видно сразу (1.8.40) ──
//
// Владелец продал товар по доллару и сказал: «на панели управления и в отчётах только
// сомони». Считалось всё верно — доллар был спрятан: на панели он жил только внутри
// окна «Продажи за сегодня», в отчёте о прибылях и убытках — таблицей ПОД всем отчётом,
// а на виду везде стояли сомони (долларовая часть входит в них по курсу своего чека).
//
// Здесь прибито две вещи:
//   • расчёт отдаёт долларовую выручку отдельно — и в сомони по курсам чеков;
//   • каждый экран, где владелец ищет деньги, показывает её карточкой наверху, а не
//     прячет за кликом или прокруткой. Карточки нет, когда долларовых продаж не было.
//
// Запуск: npm test (в папке client)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { periodFinance } from '../src/lib/finance.js'
import { opuFinance } from '../src/lib/opu.js'

const from = new Date('2026-01-01T00:00:00Z')
const to = new Date('2026-02-01T00:00:00Z')
const D = '2026-01-10T10:00:00Z'

// Чек, где товар продан по доллару: сомониевой части нет, курс — свой у каждого чека
const usdSale = (totalUsd, costUsd, rate) => ({
  date: D, items: [], total: 0, cost: 0, profit: 0, payment: 'cash',
  totalUsd, costUsd, profitUsd: Math.round((totalUsd - costUsd) * 100) / 100, rate, paymentUsd: 'cash',
})
const tjsSale = (total, cost) => ({ date: D, items: [], total, cost, profit: total - cost, payment: 'cash' })

const stranica = (name) =>
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'pages', name), 'utf8')

test('расчёт: долларовая выручка отдельно и она же в сомони по курсу своего чека', () => {
  const f = periodFinance({ sales: [usdSale(16.96, 10.93, 9.3)], from, to })
  assert.equal(f.hasUsd, true)
  assert.equal(f.revenueUsd, 16.96)
  assert.equal(f.revenueUsdTjs, 157.728) // 16,96 × 9,3 — курс этого чека, а не средний
  assert.equal(f.revenue, 157.728) // в сомониевой выручке те же деньги, ровно один раз
})

test('расчёт: курс у каждого чека свой — складываются переведённые суммы, не средний курс', () => {
  const f = periodFinance({ sales: [usdSale(10, 6, 9), usdSale(10, 6, 11)], from, to })
  assert.equal(f.revenueUsd, 20)
  assert.equal(f.revenueUsdTjs, 200) // 10×9 + 10×11
})

test('долларовых продаж не было — показывать нечего', () => {
  const f = periodFinance({ sales: [tjsSale(500, 300)], from, to })
  assert.equal(f.hasUsd, false)
  assert.equal(f.revenueUsd, 0)
  assert.equal(opuFinance({ sales: [tjsSale(500, 300)], from, to }).prodazhaUsd, 0)
})

test('отчёт о прибылях и убытках: своя долларовая продажа, себестоимость и валовой доход', () => {
  const d = opuFinance({ sales: [usdSale(16.96, 10.93, 9.3)], from, to })
  assert.equal(d.prodazhaUsd, 16.96)
  assert.equal(d.sebestoimostUsd, 10.93)
  assert.equal(d.valovoyUsd, 6.03)
  assert.equal(d.prodazhaUsdTjs, 157.73)
})

// ── Экраны: долларовая цифра стоит на виду ──
// Проверяем сами страницы: карточка в верхнем ряду, а не строка под отчётом и не
// содержимое окна. Именно это владелец и не нашёл в 1.8.39
test('панель управления: карточка «Продано по доллару» в ряду карточек', () => {
  const src = stranica('Dashboard.jsx')
  assert.match(src, /testid="card-dash-usd"/)
  assert.match(src, /stats\.fin\.hasUsd && \(/) // нет долларовых продаж — нет и карточки
  // Карточка стоит среди карточек панели, выше таблиц и графиков
  assert.ok(src.indexOf('card-dash-usd') < src.indexOf('card-dash-invested'))
})

test('отчёт о прибылях и убытках: долларовые карточки наверху, таблица внизу осталась', () => {
  const src = stranica('Reports.jsx')
  assert.match(src, /testid="card-opu-usd"/)
  assert.match(src, /testid="card-opu-usd-valovoy"/)
  assert.ok(src.indexOf('card-opu-usd') < src.indexOf('data-testid="opu-usd"')) // карточки выше расшифровки
  assert.match(src, /testid="card-rep-usd"/) // и на вкладке «Подробно» — там свои карточки
  assert.match(src, /data\.hasUsd && \(/)
})

test('отчёт по продажам: карточка рядом с выручкой, под ней — только оговорка', () => {
  const src = stranica('SalesReport.jsx')
  assert.match(src, /testid="card-sr-usd"/)
  assert.ok(src.indexOf('card-sr-usd') < src.indexOf('card-sr-cheki'))
  assert.match(src, /долларовая часть уже в выручке выше/)
})

test('все три экрана берут долларовые суммы из общего расчёта, а не считают сами', () => {
  for (const [name, polya] of [
    ['Dashboard.jsx', ['fin.revenueUsd', 'fin.revenueUsdTjs']],
    ['Reports.jsx', ['d.prodazhaUsd', 'd.prodazhaUsdTjs']],
    ['SalesReport.jsx', ['fin.revenueUsd', 'fin.revenueUsdTjs']],
  ]) {
    const src = stranica(name)
    for (const p of polya) assert.ok(src.includes(p), `${name}: нет ${p}`)
  }
})
