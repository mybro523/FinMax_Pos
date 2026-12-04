// ── Поставщики из Excel ──
// Магазин переходит со своей программы: список поставщиков с долгами выгружен в Excel.
// Ошибиться здесь — записать магазину чужие деньги, поэтому проверяем разбор придирчиво:
// шапку, итоговую строку, повторы, запятую вместо точки и сумму долгов.
//
// Запуск: npm test (в папке client)
import test from 'node:test'
import assert from 'node:assert/strict'
import { razobratPostavshikov, MAX_POSTAVSHIKOV } from '../src/lib/importPostavshikov.js'

// Как отдаёт лист prochitatXlsx: номер строки в Excel и ячейки с колонки A
const rows = (...list) => list.map((cells, i) => ({ n: i + 1, cells }))
// Выгрузка клиента: ID · Поставщик · Валюта · Долг · Телефон
const SHAPKA = ['ID', 'Поставщик', 'Валюта', 'Долг', 'Телефон']

test('колонки находятся по шапке; лишние (ID, Валюта) не мешают', () => {
  const r = razobratPostavshikov(rows(
    SHAPKA,
    [179, '"Бовари Савдо"', 'TJS', 0, '111111111'],
    [334, 'GAMMA DORO', 'TJS', 1327, '933390707'],
  ))
  assert.equal(r.error, undefined)
  assert.deepEqual(r.cols, { name: 1, debt: 3, phone: 4 })
  assert.deepEqual(r.items, [
    { name: '"Бовари Савдо"', phone: '111111111' },
    { name: 'GAMMA DORO', phone: '933390707', openingDebt: 1327 },
  ])
})

test('итоговая строка поставщиком не становится — иначе завёлся бы долг на всю выгрузку', () => {
  const r = razobratPostavshikov(rows(
    SHAPKA,
    [334, 'GAMMA DORO', 'TJS', 1327, '933390707'],
    ['', 'Итого сумма', '', 770491.07, ''],
  ))
  assert.equal(r.items.length, 1, 'поставщик только один')
  assert.equal(r.items[0].name, 'GAMMA DORO')
  assert.deepEqual(r.skipped.map((s) => s.why), ['itogo'])
})

test('сумма долгов из файла считается — её видно до загрузки', () => {
  const r = razobratPostavshikov(rows(
    SHAPKA,
    [1, 'Алика - Pepsi', 'TJS', 29232.35, '987600580'],
    [2, 'Асалин', 'TJS', 1385.14, '886600909'],
    [3, 'Ramis', 'TJS', 0, '933838008'],
  ))
  assert.equal(r.total, 30617.49)
  assert.equal(r.items.filter((i) => i.openingDebt).length, 2, 'нулевой долг поставщику не пишем')
})

test('запятая вместо точки и пробелы в числе читаются', () => {
  const r = razobratPostavshikov(rows(
    SHAPKA,
    [1, 'Запятая', 'TJS', '1 234,56', '900000001'],
    [2, 'Неразрывный пробел', 'TJS', '345\u00a0981,32', '900000002'],
  ))
  assert.equal(r.items[0].openingDebt, 1234.56)
  assert.equal(r.items[1].openingDebt, 345981.32)
})

test('один поставщик дважды в файле — берётся первая строка', () => {
  const r = razobratPostavshikov(rows(
    SHAPKA,
    [1, 'Ramis', 'TJS', 100, '1'],
    [2, 'ramis', 'TJS', 999, '2'],
  ))
  assert.equal(r.items.length, 1)
  assert.equal(r.items[0].openingDebt, 100, 'взята первая строка')
  assert.deepEqual(r.skipped.map((s) => [s.why, s.ref]), [['dup', 2]])
})

test('без шапки файл не принимается: угадывать колонку с деньгами нельзя', () => {
  const r = razobratPostavshikov(rows(['Ramis', 100], ['Асалин', 200]))
  assert.match(r.error, /заголовк/i)
  assert.deepEqual(r.items, [])
})

test('строка без названия пропускается, телефон-заглушка грузится как есть', () => {
  const r = razobratPostavshikov(rows(
    SHAPKA,
    ['', '', 'TJS', 500, '111111111'],
    [2, 'Шейх', 'TJS', 1600, '111111111'],
  ))
  assert.deepEqual(r.skipped.map((s) => s.why), ['noname'])
  assert.equal(r.items[0].phone, '111111111')
})

test('минус и мусор в долге — поставщик без долга, а не с отрицательным', () => {
  const r = razobratPostavshikov(rows(
    SHAPKA,
    [1, 'Минус', 'TJS', -500, '1'],
    [2, 'Мусор', 'TJS', 'нет данных', '2'],
  ))
  assert.equal(r.items[0].openingDebt, undefined)
  assert.equal(r.items[1].openingDebt, undefined)
  assert.equal(r.total, 0)
})

test('шапка может быть не в первой строке (заголовок отчёта сверху)', () => {
  const r = razobratPostavshikov(rows(
    ['Отчёт о поставщикам'],
    [],
    SHAPKA,
    [179, 'Ramis', 'TJS', 0, '933838008'],
  ))
  assert.equal(r.error, undefined)
  assert.equal(r.items.length, 1)
})

test('больше предела строк не берём', () => {
  const many = Array.from({ length: MAX_POSTAVSHIKOV + 5 }, (_, i) => [i, 'Поставщик ' + i, 'TJS', 1, ''])
  const r = razobratPostavshikov(rows(SHAPKA, ...many))
  assert.equal(r.items.length, MAX_POSTAVSHIKOV)
  assert.equal(r.skipped.filter((s) => s.why === 'max').length, 5)
})
