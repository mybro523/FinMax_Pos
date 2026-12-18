// ── Ошибочный расход из закрытой смены: что видит человек (1.8.41) ──
//
// Сотрудник внёс расход из кассы, смену закрыли — и запись застыла под замком. Владельцу
// её нужно убрать. Здесь стережётся то, что видно глазами:
//   • кассиру и админу — замок, как было: отчёт закрытой смены не их дело;
//   • владельцу на сайте — корзина рядом с замком, и в вопросе прямо сказано, что будет
//     с отчётом смены;
//   • карандаша у закрытой смены нет ни у кого: сумму в ней не правят — удалить и внести заново;
//   • в программе для Windows корзины нет и у владельца. Касса в закрытую смену не пишет
//     ни при каких правах, и кнопка, которая заведомо откажет, хуже замка — вместо неё подсказка;
//   • в «Истории активности» нет ловушки: если отменить не вышло, человеку говорят, что
//     «убрать строку» уберёт только строку, а суммы останутся.
//
// Запуск: npm test (в папке client)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')
const read = (...p) => readFileSync(join(SRC, ...p), 'utf8')
const rashody = read('pages', 'Expenses.jsx')
const zhurnal = read('components', 'ActivityPanel.jsx')

// Кусок разметки, который рисуется вместо кнопок у записи закрытой смены
const zamok = () => {
  const i = rashody.indexOf('{locked(e) ? (')
  assert.notEqual(i, -1, 'ветка замка на месте')
  return rashody.slice(i, rashody.indexOf(') : (', i))
}

test('удалить запись закрытой смены разрешено только владельцу и только на сайте', () => {
  assert.match(rashody, /const vladelec = getUser\(\)\?\.role === 'founder' && !isDesktop/)
  assert.match(rashody, /const mozhnoUdalit = \(e\) => !locked\(e\) \|\| vladelec/)
  // Отказ сторожит сам обработчик, а не только спрятанная кнопка
  assert.match(rashody, /if \(!mozhnoUdalit\(e\)\) return toast\(/)
})

test('у замка есть корзина владельца и нет карандаша', () => {
  const z = zamok()
  assert.ok(z.includes('data-testid="exp-del-locked"'), 'корзина владельца на месте')
  assert.ok(z.includes('vladelec &&'), 'корзина показана только владельцу')
  assert.ok(!z.includes('LuPencil'), 'правки суммы в закрытой смене нет ни у кого')
})

test('в вопросе сказано, что будет с отчётом смены, — а не просто «удалить?»', () => {
  assert.match(rashody, /const zakryta = locked\(e\)/)
  assert.ok(rashody.includes("t('Удалить расход из закрытой смены?')"))
  assert.ok(
    rashody.includes('отчёт её смены пересчитается: расходов из кассы станет меньше, ожидаемых наличных — больше на эту сумму.'),
    'человеку обещано ровно то, что сделает сервер',
  )
})

test('в программе для Windows владельцу вместо корзины — подсказка, где убрать', () => {
  assert.ok(rashody.includes("t('Смена закрыта — расход вошёл в её отчёт. Убрать такую запись можно на сайте.')"))
  assert.ok(rashody.includes("import { isDesktop } from '../lib/desktop'"))
})

test('«История активности»: предложение убрать строку больше не выдаёт себя за исправление', () => {
  assert.ok(
    zhurnal.includes('сама запись и её суммы останутся в отчётах как есть. Ошибку это не исправит.'),
    'сказано, что данные останутся',
  )
  assert.ok(zhurnal.includes("t('Всё равно убрать строку')"), 'кнопка названа честно')
  assert.ok(zhurnal.includes("t('Строка убрана, суммы остались прежними')"), 'и ответ после неё — тоже')
  assert.ok(!zhurnal.includes("t('Данные при этом не изменятся.')"), 'прежняя обтекаемая строка убрана')
})
