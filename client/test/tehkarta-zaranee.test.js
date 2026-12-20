// ── Техкарта всегда «делается заранее» (1.8.45) ──
//
// Решение владельца 20.12.2026: «убери собирается при продаже, оставь только делается
// заранее». Выбора в карточке больше нет — товар с техкартой всегда делается заранее:
// сырьё списывает приход готового, а у самого товара обычный остаток.
//
// Путь «собирается в чеке» из кода не убран намеренно: им живут кассы прежних версий
// и уже пробитые чеки. Проверяем, что в карточку он больше не попадает.
//
// Запуск: npm test (в папке client)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { recipeModeFor, madeAhead, isSaleComposite } from '../src/lib/recipe.js'

const chitat = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

test('есть техкарта — всегда «делается заранее», что бы ни пришло из формы', () => {
  const sostav = [{ ingredientId: 'muka', units: 300 }]
  assert.equal(recipeModeFor(sostav), 'production')
  // Прежний второй довод больше ни на что не влияет: окно старой версии шлёт 'sale'
  assert.equal(recipeModeFor(sostav, 'sale'), 'production')
  assert.equal(recipeModeFor(sostav, 'production'), 'production')
})

test('нет техкарты — обычный товар: выпускать нечего', () => {
  assert.equal(recipeModeFor([]), 'sale')
  assert.equal(recipeModeFor([], 'production'), 'sale')
  assert.equal(recipeModeFor(null), 'sale')
})

test('товар с таким режимом считается сделанным заранее, а не собираемым в чеке', () => {
  const tort = { recipe: [{ ingredientId: 'muka', units: 300 }], recipeMode: recipeModeFor([{ ingredientId: 'muka', units: 300 }]) }
  assert.equal(madeAhead(tort), true)
  assert.equal(isSaleComposite(tort), false)
})

test('в карточке больше нет кнопок «Собирается при продаже / Делается заранее»', () => {
  const src = chitat('../src/components/RecipeEditor.jsx')
  assert.ok(!src.includes('tk-rezhim'), 'переключатель режима остался в разметке')
  assert.ok(!src.includes('Собирается при продаже'), 'кнопка «Собирается при продаже» осталась')
  assert.ok(!src.includes('onMode'), 'RecipeEditor всё ещё принимает onMode')
  // Вместо выбора — одна строка, которая говорит, когда уйдёт сырьё
  assert.ok(src.includes('tk-kogda'), 'строки «когда спишется сырьё» нет')
})

test('ни одна форма больше не передаёт режим в техкарту', () => {
  for (const p of ['../src/components/ProductForm.jsx', '../src/pages/prihod/NewArrival.jsx']) {
    const src = chitat(p)
    assert.ok(!/\bonMode=/.test(src), `${p}: onMode всё ещё передаётся`)
    assert.ok(!/\bmode=\{/.test(src), `${p}: mode всё ещё передаётся`)
  }
})

test('новая карточка заводится сразу «делается заранее»', () => {
  const src = chitat('../src/components/ProductForm.jsx')
  assert.ok(src.includes("recipeMode: 'production'"), 'в пустой карточке режим не «заранее»')
})
