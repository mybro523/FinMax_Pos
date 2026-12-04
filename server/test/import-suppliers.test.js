// Поставщики с долгами из Excel: проверка списка на сервере (04.12.2026).
// Запуск: npm test (в папке server).
//
// Файл разбирает окно в браузере, но пришёл он по сети — поэтому каждую строку сервер
// проверяет заново. Здесь проверяется именно эта проверка: что останется от файла,
// прежде чем долги лягут в базу магазина. Запись (пропуск уже заведённых, одна
// транзакция) проверяется вживую на кассе — desktop/test/local-offline-refs.test.mjs.
const test = require('node:test')
const assert = require('node:assert/strict')
const { cleanSuppliers, MAX_IMPORT_SUPPLIERS } = require('../dist/admin/import-suppliers')

test('годные строки проходят, поля выравниваются', () => {
  const { rows, dropped } = cleanSuppliers([
    { name: '  Ширин   Савдо ', phone: ' 111111111 ', openingDebt: 12345.678 },
    { name: 'Опт-Маркет' },
  ])
  assert.equal(dropped, 0)
  assert.deepEqual(rows[0], { name: 'Ширин Савдо', phone: '111111111', openingDebt: 12345.68 })
  // Нет телефона и долга — поставщик всё равно нужен: приходы будут писаться на него
  assert.deepEqual(rows[1], { name: 'Опт-Маркет', phone: '', openingDebt: 0 })
})

test('без названия, повтор и мусор — отбрасываются, первая строка остаётся', () => {
  const { rows, dropped } = cleanSuppliers([
    { name: 'Первый', openingDebt: 10 },
    { name: 'первый', openingDebt: 20 }, // он же другим регистром
    { name: '   ' },
    { phone: '900' },
    null,
    'мусор',
  ])
  assert.deepEqual(rows.map((r) => r.name), ['Первый'])
  assert.equal(rows[0].openingDebt, 10)
  assert.equal(dropped, 5)
})

test('минус, мусор и пустота в долге — ноль; длинное обрезается', () => {
  const { rows } = cleanSuppliers([
    { name: 'A', openingDebt: -5 },
    { name: 'B', openingDebt: 'итого' },
    { name: 'C', openingDebt: '' },
    { name: 'D', openingDebt: 1 / 0 },
    { name: 'Я'.repeat(300), phone: '9'.repeat(100) },
  ])
  assert.deepEqual(rows.map((r) => r.openingDebt), [0, 0, 0, 0, 0])
  assert.equal(rows[4].name.length, 120)
  assert.equal(rows[4].phone.length, 60)
})

test('долг больше, чем помещается в базу, обрезается по пределу', () => {
  const { rows } = cleanSuppliers([{ name: 'Великан', openingDebt: 99_999_999_999 }])
  assert.equal(rows[0].openingDebt, 9_999_999_999.99)
})

test('не список и слишком длинный список', () => {
  assert.deepEqual(cleanSuppliers(undefined), { rows: [], dropped: 0 })
  const many = Array.from({ length: MAX_IMPORT_SUPPLIERS + 10 }, (_, i) => ({ name: 'п' + i }))
  const { rows, dropped } = cleanSuppliers(many)
  assert.equal(rows.length, MAX_IMPORT_SUPPLIERS)
  assert.equal(dropped, 10)
})
