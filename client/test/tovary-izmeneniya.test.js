// ── Товары приходят изменениями, а не всем списком (1.8.35) ──
// В магазине с 11 000 товаров список весит около четырёх мегабайт. Сайт забирал его
// целиком каждые восемь секунд и при каждой продаже — страница замирала, а кэш уже
// упирался в предел localStorage. Теперь сайт называет отметку прошлого ответа,
// сервер досылает только изменения, а на диск уходят лишь изменившиеся карточки.
//
// Запуск: npm test (в папке client).
import test from 'node:test'
import assert from 'node:assert/strict'

import { mesto, slitTovary, sravnitImena } from '../src/db/tovary.js'

// ── Слияние изменений в список ──
test('правка остаётся на своём месте, новый товар встаёт по алфавиту', () => {
  const bylo = [{ id: 'a', name: 'Аспирин' }, { id: 'n', name: 'Нурофен' }, { id: 'c', name: 'Цитрамон' }]
  const stalo = slitTovary(bylo, [{ id: 'n', name: 'Нурофен', stock: 7 }, { id: 'b', name: 'Бинт' }], [])
  assert.deepEqual(stalo.map((p) => p.name), ['Аспирин', 'Бинт', 'Нурофен', 'Цитрамон'])
  assert.equal(stalo.find((p) => p.id === 'n').stock, 7, 'правка не применилась')
})

test('удалённый товар уходит из списка', () => {
  const bylo = [{ id: 'a', name: 'Аспирин' }, { id: 'n', name: 'Нурофен' }]
  assert.deepEqual(slitTovary(bylo, [], ['a']).map((p) => p.id), ['n'])
})

test('переименованный товар переезжает на новое место', () => {
  const bylo = [{ id: 'a', name: 'Аспирин' }, { id: 'n', name: 'Нурофен' }, { id: 'c', name: 'Цитрамон' }]
  const stalo = slitTovary(bylo, [{ id: 'a', name: 'Ясень' }], [])
  assert.deepEqual(stalo.map((p) => p.name), ['Нурофен', 'Цитрамон', 'Ясень'])
})

test('изменений нет — список тот же самый, без лишней перерисовки', () => {
  const bylo = [{ id: 'a', name: 'Аспирин' }]
  assert.equal(slitTovary(bylo, [], []), bylo, 'вернулся новый список там, где ничего не менялось')
})

test('несколько новых сразу встают по алфавиту, в каком бы порядке ни пришли', () => {
  const bylo = [{ id: 'b', name: 'Бинт' }]
  const stalo = slitTovary(bylo, [{ id: 'z', name: 'Яблоко' }, { id: 'a', name: 'Аспирин' }, { id: 'm', name: 'Мука' }], [])
  assert.deepEqual(stalo.map((p) => p.name), ['Аспирин', 'Бинт', 'Мука', 'Яблоко'])
})

test('место ищется двоичным поиском — по тому же сравнителю, что и у сервера', () => {
  const list = [{ name: 'Аспирин' }, { name: 'Мука' }, { name: 'Нурофен' }]
  assert.equal(mesto(list, 'Бинт'), 1)
  assert.equal(mesto(list, 'Яблоко'), 3)
  assert.equal(mesto(list, 'Ананас'), 0, '«Ананас» идёт раньше «Аспирина»')
  assert.ok(sravnitImena('Аспирин', 'Бинт') < 0)
})
