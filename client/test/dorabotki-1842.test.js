// ── Четыре доработки версии 1.8.42 ──
//
// 1) Приход своего изделия не спрашивает, чем заплатили: торт делают из своего сырья,
//    поставщику за него не платят, и сумма накладной — ноль.
// 2) Бонус за изготовленную штуку: второе слагаемое зарплаты рядом с процентом от продаж.
// 3) Пин-код владельца на убирание товара из чека — закрыты все выходы, а не одна кнопка.
// 4) «Завести товар» в отложенных штрихкодах ведёт в приход, а не в окошко карточки.
//
// Серверные половины — server/test/pin-kassy.test.js; касса — desktop/test/pin.test.mjs.
//
// Запуск: npm test (в папке client)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zarplataKVydache, vypuskSotrudnika } from '../src/lib/otchety.js'

const BASE = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')
const SRC = (...p) => readFileSync(join(BASE, ...p), 'utf8')

// ── 1. Приход своего изделия ──
test('приход из одних своих изделий не спрашивает способ оплаты', () => {
  const s = SRC('pages', 'prihod', 'NewArrival.jsx')
  assert.match(s, /const vsyoSvoyo = rawOn && lines\.length > 0 && lines\.every\(svoyaStroka\)/)
  // Хватает одной покупной строки — и вопрос возвращается: за неё платят поставщику
  assert.match(s, /const svoyaStroka = \(l\) => l\.svoy === true \|\| \(!!l\.productId && madeAhead\(/)
  assert.match(s, /if \(!vsyoSvoyo && !method\) return toast\(tr\('Выберите, чем заплатили поставщику'\)/)
  assert.match(s, /const sposob = vsyoSvoyo \? '' : method/, 'на сервер уходит пустой способ оплаты')
  assert.match(s, /payMethod: sposob,/)
  // Деньги из кассы при этом не берутся и долг не заводится
  assert.match(s, /const debt = sposob === 'debt'/)
  assert.match(s, /const paidCash = sposob === 'cash' \? total :/)
  // Вместо блока оплаты — объяснение, а не пустое место
  assert.match(s, /data-testid="prh-svoyo"/)
  assert.match(s, /Это свои изделия: поставщику платить не за что/)
})

// ── 2. Бонус за изготовление ──
test('бонус за изготовленную штуку считается по выпускам и складывается с бонусом от продаж', () => {
  // 10 тортов по 5 сомони — 50 сомони сверх оклада и процента
  const z = zarplataKVydache({ salary: 1000, bonusPercent: 2, salesSum: 5000, bonusMade: 5, madeUnits: 10 })
  assert.deepEqual(z, { salary: 1000, bonus: 100, salaryProd: 0, bonusVypusk: 50, total: 1150 })
  // Бонус не задан — всё как было, лишнего не прибавится
  assert.deepEqual(zarplataKVydache({ salary: 1000, bonusPercent: 0, salesSum: 5000 }), { salary: 1000, bonus: 0, salaryProd: 0, bonusVypusk: 0, total: 1000 })

  const from = new Date('2026-12-01T00:00:00Z')
  const to = new Date('2027-01-01T00:00:00Z')
  const vypuski = [
    { userId: 'u1', productId: 'tort', units: 10, date: '2026-12-05T10:00:00Z' },
    { userId: 'u1', productId: 'tort', units: 3, date: '2026-12-20T10:00:00Z' },
    { userId: 'u2', productId: 'tort', units: 99, date: '2026-12-06T10:00:00Z' },
    { userId: 'u1', productId: 'tort', units: 50, date: '2026-11-30T10:00:00Z' },
  ]
  const byId = new Map([['tort', { id: 'tort', unit: 'шт', unitsPerPack: 1 }]])
  assert.equal(vypuskSotrudnika(vypuski, 'u1', from, to, byId), 13, 'чужое и прошлый месяц не в счёт')
  assert.equal(vypuskSotrudnika(vypuski, '', from, to, byId), 0)

  // Весовой товар выпускают граммами: бонус платят за килограмм, а не за грамм
  const ves = new Map([['testo', { id: 'testo', unit: 'кг', unitsPerPack: 1000 }]])
  const vesovye = [{ userId: 'u1', productId: 'testo', units: 1500, date: '2026-12-05T10:00:00Z' }]
  assert.equal(vypuskSotrudnika(vesovye, 'u1', from, to, ves), 1.5)
})

test('поле бонуса за изготовление есть в карточке сотрудника и уходит на сервер', () => {
  const s = SRC('pages', 'Employees.jsx')
  assert.match(s, /Бонус за изготовленную штуку \(сомони\)/)
  assert.match(s, /bonusMade: Number\(made\) \|\| 0,/)
  assert.equal((s.match(/bonusMade: Number\(made\) \|\| 0,/g) || []).length, 2, 'и при заведении, и при правке')
  // Без модуля «Производство» выпусков не бывает — и поле не обещает денег, которых не будет
  assert.match(s, /const proizvOn = useModul\('proizvodstvo'\)/)
  assert.match(s, /\{proizvOn && \(/)
  assert.match(s, /madeUnits = uid \? vypuskSotrudnika\(/)
})

// ── 3. Пин-код на убирание из чека ──
test('пин-код закрывает все выходы из чека, а не одну кнопку', () => {
  const s = SRC('pages', 'Pos.jsx')
  assert.match(s, /const removeSPinom = \(id\) => sPinom\(\(\) => remove\(id\)\)/)
  assert.match(s, /const removeSel = \(\) => sel && removeSPinom\(sel\.productId\)/, 'клавиша Del')
  assert.match(s, /if \(delta < 0 && empty\) return removeSPinom\(id\)/, '«минус» до нуля')
  assert.match(s, /onClick=\{\(\) => removeSPinom\(i\.productId\)\}/, 'корзина у строки')
  assert.match(s, /data-testid="pos-clear"[^\n]*sPinom\(ochistit/, '«Очистить корзину»')
  assert.match(s, /sPinom\(\(\) => otlozhitTovar\(i\)/, 'отложить товар значком')
  assert.match(s, /otlozhitSel = \(\) => otlozhOn && sel && sPinom\(/, 'и клавишей F7')
  // У владельца окна нет, и пока пин не задан — тоже
  assert.match(s, /if \(vladelecZaKassoy \|\| !\(await pinZadan\(\)\)\) return run\(\)/)
  assert.match(s, /const vladelecZaKassoy = getUser\(\)\?\.role === 'founder'/)
})

test('окно пина: отпечатка в браузере нет, проверку делает сервер или касса', () => {
  const s = SRC('components', 'PinPrompt.jsx')
  assert.match(s, /api\.post\('\/shop\/pos-pin\/check', \{ pin \}\)/)
  assert.ok(!s.includes('hash'), 'отпечаток в окно не приходит и подбирать в браузере нечего')
  // Не спросили, задан ли пин (нет связи на сайте) — кассира не держим
  assert.match(s, /znaem = false/)
  // Долго ошибались — говорим, сколько ждать, а не «неверный пин» по кругу
  assert.match(s, /waitMs > 0/)
})

test('пин задаёт владелец в настройках, и только там, где есть сервер', () => {
  const s = SRC('pages', 'Settings.jsx')
  // 1.8.48: вместо «только владелец» — право «Настройки: пин-код кассы»
  assert.match(s, /\{can\('settings\.pin'\) && !user\?\.standalone && <PinPanel \/>\}/)
  const p = SRC('components', 'PinPanel.jsx')
  assert.match(p, /api\.post\('\/shop\/pos-pin', \{ pin \}\)/)
  assert.match(p, /api\.post\('\/shop\/pos-pin', \{ pin: '' \}\)/, 'пин можно и снять')
  assert.match(p, /Пин-код задан\. Увидеть его нельзя/)
})

// ── 4. «Завести товар» ведёт в приход ──
test('«Завести товар» открывает новое поступление с вписанным штрихкодом', () => {
  const d = SRC('pages', 'Deferred.jsx')
  assert.match(d, /const zavesti = \(d\) => nav\(`\/arrivals\?nov=1&code=\$\{encodeURIComponent\(d\.barcode\)\}`\)/)
  assert.ok(!d.includes('<ProductForm'), 'окошко карточки больше не открывается')

  const a = SRC('pages', 'Arrivals.jsx')
  assert.match(a, /const kod = normalizeScan\(params\.get\('code'\) \|\| ''\)/)
  assert.match(a, /nov: true, novRaw: vSyrio, code: kod/)

  // Код уже вписан — курсор нужен в «Наименование», там и вписывать
  const n = SRC('pages', 'prihod', 'NewArrival.jsx')
  assert.match(n, /if \(f\.nov && String\(f\.code \|\| ""\)\.trim\(\) && !String\(f\.q \|\| ""\)\.trim\(\)\) setTimeout\(\(\) => nameRef\.current\?\.focus\(\)/)
})
