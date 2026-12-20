// ── Производство в приходе: изготовитель, оклад за цех и техкарта таблицей (1.8.47) ──
//
// Три просьбы владельца, все про один экран — приход товара, который делают сами:
//
//   1. Вместо поставщика — КТО ИЗГОТОВИЛ. Платить за свой торт некому, а бонус за
//      изготовленную штуку (1.8.42) до 1.8.47 уходил тому, кто оформил накладную, —
//      то есть кассиру, а не пекарю. Выбирают сотрудника из списка или вписывают имя
//      («другой» — подённый помощник, бонус по нему не начислить). В смешанной
//      накладной видны оба поля: за покупные строки платят поставщику.
//
//   2. ОКЛАД ЗА ПРОИЗВОДСТВО — постоянная часть за работу в цеху, пара к бонусу за
//      штуку. К выдаче складываются четыре слагаемых: оклад, процент с продаж,
//      оклад за цех и бонус за штуки.
//
//   3. ТЕХКАРТА ТАБЛИЦЕЙ: колонки вместо подписей в ряд, числа без нулевых упаковок
//      («10 шт», а не «0 ячейка + 10 шт»), нехватка красным и итог «сырья хватит на N».
//
// Запуск: npm test (в папке client)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { zarplataKVydache } from '../src/lib/otchety.js'
import { unitsShort, unitsText } from '../src/lib/units.js'

const BASE = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')
const SRC = (...p) => readFileSync(join(BASE, ...p), 'utf8')

// ── 1. Оклад за производство в зарплате ──

test('к выдаче складываются все четыре слагаемых', () => {
  // Пекарь-продавец: оклад 3000, 2% с продаж на 45 000, цех 1200 и 10 тортов по 5
  assert.deepEqual(
    zarplataKVydache({ salary: 3000, bonusPercent: 2, salesSum: 45000, salaryProd: 1200, bonusMade: 5, madeUnits: 10 }),
    { salary: 3000, bonus: 900, salaryProd: 1200, bonusVypusk: 50, total: 5150 },
  )
})

test('чистый пекарь: только цех — торговых слагаемых нет', () => {
  const z = zarplataKVydache({ salary: 0, bonusPercent: 0, salesSum: 0, salaryProd: 1800, bonusMade: 5, madeUnits: 7 })
  assert.deepEqual(z, { salary: 0, bonus: 0, salaryProd: 1800, bonusVypusk: 35, total: 1835 })
})

test('цеха нет — расчёт прежний, ноль лишнего не прибавляет', () => {
  const z = zarplataKVydache({ salary: 2000, bonusPercent: 1, salesSum: 10000 })
  assert.equal(z.salaryProd, 0)
  assert.equal(z.total, 2100)
})

test('минус окладом за цех зарплату не уменьшает', () => {
  const z = zarplataKVydache({ salary: 1000, salaryProd: -500 })
  assert.equal(z.salaryProd, 0)
  assert.equal(z.total, 1000)
})

test('дирамы не теряются: 1200,555 за цех — это 1200,56', () => {
  const z = zarplataKVydache({ salary: 0, salaryProd: 1200.555 })
  assert.equal(z.salaryProd, 1200.56)
  assert.equal(z.total, 1200.56)
})

test('оклад за производство виден в карточке сотрудника и в расчёте зарплаты', () => {
  const emp = SRC('pages', 'Employees.jsx')
  // Поле в обеих формах — и при заведении, и при правке
  assert.match(emp, /salaryProd/, 'поля нет вовсе')
  assert.match(emp, /Оклад за производство \(сомони\)/, 'нет подписи поля')
  // Заголовки «Торговля» и «Производство» разделяют две пары
  assert.match(emp, /pay-grp/, 'нет заголовков групп')
  // В выгрузке колонка тоже есть — иначе оклад цеха пропал бы из файла
  assert.match(emp, /Оклад за производство/)
  const pick = SRC('components', 'SalaryPicker.jsx')
  assert.match(pick, /salary-prod/, 'в расчёте зарплаты слагаемого не видно')
  assert.match(pick, /calc\.salaryProd > 0/, 'нулевое слагаемое показывать незачем')
})

// ── 2. Кто изготовил ──

test('поле изготовителя берёт список с сервера и даёт вписать своё имя', () => {
  const mp = SRC('pages', 'prihod', 'MakerPick.jsx')
  assert.match(mp, /api\.get\('\/production\/makers'\)/, 'список сотрудников не запрашивается')
  assert.match(mp, /export const OTHER = 'other'/, 'нет строки «другой»')
  assert.match(mp, /maxLength=\{120\}/, 'имя не ограничено — сервер обрежет молча')
  // Обе подсказки: по сотруднику бонус пойдёт, по вписанному имени — нет
  assert.match(mp, /бонус за изготовленную штуку/)
  assert.match(mp, /по нему не начислится/)
  // Список сервера не ответил — выпуск всё равно запишется, просто на того, кто проводит
  assert.match(mp, /Список сотрудников недоступен/)
})

test('в приходе поле стоит вместо поставщика, а в смешанной накладной — рядом с ним', () => {
  const na = SRC('pages', 'prihod', 'NewArrival.jsx')
  // Своя накладная — поставщика нет; есть хоть одна своя строка — есть изготовитель
  assert.match(na, /\{!vsyoSvoyo && \(\s*<SupplierPick/, 'поставщик показывается и у своей накладной')
  assert.match(na, /\{estSvoi && \(\s*<MakerPick/, 'поля изготовителя в форме нет')
  assert.match(na, /const estSvoi = rawOn && lines\.some\(svoyaStroka\)/, 'признак «есть свои строки» считается не так')
  // В карточке итогов справа — на месте «ПОСТАВЩИК / Без поставщика»
  assert.match(na, /<MakerSummary madeById=\{st\.madeById\} madeByName=\{st\.madeByName\}/)
})

test('изготовитель уходит на сервер: сотрудник — номером, «другой» — именем', () => {
  const na = SRC('pages', 'prihod', 'NewArrival.jsx')
  // Выбрали «другой» и не вписали имя — приход не проводим: чей это выпуск, непонятно
  assert.match(na, /st\.madeById === OTHER && !String\(st\.madeByName \|\| ''\)\.trim\(\)/)
  // Номер и имя вместе не шлём: у выпуска один изготовитель
  assert.match(na, /\? \{ madeByName: String\(st\.madeByName \|\| ''\)\.trim\(\) \}/)
  assert.match(na, /\? \{ madeById: st\.madeById \}/)
  const ops = SRC('db', 'ops.js')
  assert.match(ops, /\.\.\.\(madeById \? \{ madeById \} : \{\}\)/, 'приход не передаёт номер изготовителя серверу')
  assert.match(ops, /madeByName: String\(madeByName\)\.trim\(\)\.slice\(0, 120\)/, 'имя уходит без обрезки')
})

test('модуль «Сырьё и состав» выключен — изготовителя не спрашиваем: торт покупной', () => {
  const na = SRC('pages', 'prihod', 'NewArrival.jsx')
  // Тот же замок, что у прочерков в 1.8.46: без модуля у торта есть цена и поставщик
  assert.match(na, /const estSvoi = rawOn &&/)
})

// ── 3. Техкарта таблицей ──

test('числа читаются по-человечески: нулевых упаковок в них нет', () => {
  const yaica = { unit: 'ячейка', unitsPerPack: 30 }
  const muka = { unit: 'мешок', unitsPerPack: 100000 }
  // Было «0 ячейка + 10 шт» — стало «10 шт»
  assert.equal(unitsText(10, yaica), '0 ячейка + 10 шт')
  assert.equal(unitsShort(10, yaica), '10 шт')
  // Целые упаковки без остатка — только они
  assert.equal(unitsShort(60, yaica), '2 ячейка')
  // И то и другое — через плюс, как было
  assert.equal(unitsShort(65, yaica), '2 ячейка + 5 шт')
  // Мешок муки: 100 кг внутри, в работе 2,5 кг
  assert.equal(unitsShort(2500, muka), '2,5 кг')
  // Пусто — всё равно число, иначе в таблице была бы дырка
  assert.equal(unitsShort(0, yaica), '0 шт')
  // Весовое без мешка — как было, своей единицей
  assert.equal(unitsShort(1500, { unit: 'кг', unitsPerPack: 1000 }), '1,5 кг')
})

test('техкарта в приходе — таблица с колонками и итогом «хватит на»', () => {
  const na = SRC('pages', 'prihod', 'NewArrival.jsx')
  assert.match(na, /<table className="table-cards prh-tk-tab"/, 'техкарта не таблица')
  // Все пять колонок на месте
  for (const h of ['Сырьё', 'Нужно', 'В «Сырье»', 'Хватит на']) {
    assert.match(na, new RegExp(`<th[^>]*>\\{t\\('${h.replace(/[«»]/g, (c) => c)}'\\)\\}`), `нет колонки «${h}»`)
  }
  assert.match(na, /<th className="num">\{t\('На 1'\)\} \{t\(ed\)\}<\/th>/, 'нет колонки «На 1 шт»')
  // Итог: самое маленькое «хватит на» по всей карте и узкое место
  assert.match(na, /prh-tk-hvatit/, 'нет итоговой строки')
  assert.match(na, /t\('Сырья хватит на'\)/)
  assert.match(na, /t\('меньше всего'\)/)
  // Числа — короткие, без нулевых упаковок
  assert.match(na, /unitsShort\(r\.units, ing, t\)/)
  assert.match(na, /unitsShort\(est, ing, t\)/)
  // Нехватка красным — строкой целиком
  assert.match(na, /const nehvatka = vypusk && est < nuzhno/)
  assert.match(na, /className=\{nehvatka \? 'low' : undefined\}/)
})

test('«хватит на» считается делением остатка на расход, а итог — самым узким местом', () => {
  const na = SRC('pages', 'prihod', 'NewArrival.jsx')
  assert.match(na, /Math\.floor\(vRabote\(r\.ingredientId\) \/ Number\(r\.units\)\)/)
  assert.match(na, /Math\.min\(\.\.\.hvatki\)/)
  // Строка техкарты без расхода («0 на штуку») ответа не даёт — и итога тогда нет,
  // иначе «хватит на бесконечность» выглядело бы как «хватит на 0»
  assert.match(na, /hvatki\.length === stroki\.length && hvatki\.length > 0/)
})

test('у таблицы есть вид для телефона: пять колонок в 320 px не помещаются', () => {
  const css = readFileSync(join(BASE, 'index.css'), 'utf8')
  assert.match(css, /\.prh-tk-tab \{/, 'стилей таблицы нет')
  assert.match(css, /\.prh-tk-tab tbody tr\.low td/, 'нехватка не красится')
  // Карточками её делает общий .table-cards — он и стоит в разметке
  assert.match(SRC('pages', 'prihod', 'NewArrival.jsx'), /table-cards prh-tk-tab/)
  // Подписи ячеек — для карточек: без них на телефоне были бы голые числа
  assert.match(SRC('pages', 'prihod', 'NewArrival.jsx'), /data-label=\{t\('Хватит на'\)\}/)
})
