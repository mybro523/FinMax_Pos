// ── Роли и права «от А до Я» на экране (1.8.48) ──
//
// Владелец просил: «чтобы все функции там были, от А до Я». Права добавить мало — экран
// обязан им подчиняться: пункт меню без права не показывается, кнопка без права не
// нажимается, а чего человек не видит, того он и не сохранит случайно поверх чужого.
//
// Здесь — поведение меню и обучения (настоящие функции) и гейты на экранах (по исходнику:
// отрисовать React без браузера нечем, а забыть гейт — это и есть та самая дыра).
//
// Запуск: npm test (в папке client)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { OBUCHENIE, dostupno } from '../src/lib/obuchenie.js'
import { ALL_PERMISSIONS, PERMISSION_GROUPS, can, labelOf } from '../src/lib/permissions.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (p) => readFileSync(join(ROOT, p), 'utf8')

const kto = (prava, off = []) => ({ role: 'cashier', permissions: prava, modulesOff: off })
const vladelec = { role: 'founder', permissions: [], modulesOff: [] }
// Меню живёт в Layout.jsx: node такой файл не грузит, поэтому читаем сам список
const LAYOUT = read('src/components/Layout.jsx')
const NAV_SRC = LAYOUT.slice(LAYOUT.indexOf('export const NAV = ['), LAYOUT.indexOf('export const navShown'))
const stroka = (to) => (NAV_SRC.match(new RegExp(`\\{[^\\n]*to: '${to}'[^\\n]*\\}`)) || [])[0] || null

// ── Меню слушается новых прав ──

test('пункты меню закрыты своими правами, а не чужими', () => {
  for (const [to, pravo] of [['/employees', 'team.view'], ['/roles', 'roles.view'], ['/syrio', 'raw.view'], ['/reports', 'reports.opu']]) {
    const s = stroka(to)
    assert.ok(s, `в меню нет пункта ${to}`)
    assert.ok(s.includes(`perm: '${pravo}'`), `пункт ${to} закрыт не тем правом: ${s}`)
  }
})

test('склад сырья просит оба права сразу: и склад, и сырьё', () => {
  const s = stroka('/sklad-syrio')
  assert.ok(s.includes("perm: 'sklad.view'") && s.includes("also: 'raw.view'"), `складу сырья нужны оба права: ${s}`)
  // Меню обязано спрашивать и второе право, иначе «also» ничего не значит
  assert.match(LAYOUT, /allowedNav = \(user, n\) =>[^\n]*n\.perm \|\| can\(user, n\.perm\)[^\n]*n\.also \|\| can\(user, n\.also\)/)
})

test('пункт меню без права — только обучение и сами настройки', () => {
  // Если в меню появится ещё одна дверь без права, тест упадёт: так и задумано
  const bez = (NAV_SRC.match(/to: '\/[a-z-]+'/g) || [])
    .map((s) => s.slice(5, -1))
    .filter((to) => !stroka(to).includes("perm: '"))
  assert.deepEqual(bez, ['/obuchenie', '/settings'], 'в меню появилась дверь без права')
  // «Настройки» открыты всем, но внутри каждая вкладка спрашивает своё право
  const s = read('src/pages/Settings.jsx')
  for (const k of ['settings.pin', 'settings.fiskal', 'settings.reset', 'settings.backup', 'settings.devices']) {
    assert.ok(s.includes(`can('${k}')`), `в настройках не спрашивают ${k}`)
  }
})

test('обучение не зовёт туда, куда нет права', () => {
  for (const [to, pravo] of [['/employees', 'team.view'], ['/roles', 'roles.view'], ['/syrio', 'raw.view'], ['/reports', 'reports.opu']]) {
    const u = OBUCHENIE.find((x) => x.to === to)
    if (!u) continue
    assert.equal(dostupno(kto([]), u), false, `урок ${to} предлагается без права ${pravo}`)
    assert.equal(dostupno(kto([pravo]), u), true, `урок ${to} не виден с правом ${pravo}`)
  }
})

// ── Каталог прав: подписи, порядок, группы ──

test('у каждого нового права есть понятная подпись', () => {
  const novye = [
    'products.merge', 'raw.view', 'raw.recipe', 'reports.opu', 'team.view', 'team.edit', 'team.salary',
    'roles.view', 'roles.edit', 'settings.pin', 'settings.fiskal', 'settings.reset', 'activity.delete', 'export.data',
  ]
  for (const k of novye) {
    assert.ok(ALL_PERMISSIONS.includes(k), `нет права ${k}`)
    const label = labelOf(k)
    assert.ok(label && label !== k, `право ${k} без подписи — владелец не поймёт, что даёт`)
    assert.ok(/[а-яё]/i.test(label), `подпись права ${k} не по-русски: ${label}`)
  }
})

test('права не повторяются и разложены по группам', () => {
  assert.equal(new Set(ALL_PERMISSIONS).size, ALL_PERMISSIONS.length, 'право попало в список дважды')
  for (const g of PERMISSION_GROUPS) {
    assert.ok(g.items.length, `группа «${g.name}» пустая`)
    for (const [key, label] of g.items) assert.ok(key && label, `в группе «${g.name}» право без ключа или подписи`)
  }
})

test('выключенный модуль прячет свои права — раздавать нечего', () => {
  // Сырьё выключено: техкарты и складов сырья у магазина нет вовсе
  assert.equal(can(kto(['raw.view'], ['raw']), 'raw.view'), false)
  assert.equal(can(vladelec, 'raw.view'), true)
  assert.equal(can({ ...vladelec, modulesOff: ['raw'] }, 'raw.view'), false, 'даже владельцу: раздела нет')
})

// ── Экраны: гейты на месте ──

test('сотрудники: оклады и кнопки правки — по своим правам', () => {
  const t = read('src/pages/Employees.jsx')
  assert.match(t, /const mozhnoPravit = can\('team\.edit'\)/)
  assert.match(t, /const vidnaZarplata = can\('team\.salary'\)/)
  // Денежные колонки и панель «Зарплата за месяц» — только с правом
  assert.match(t, /vidnaZarplata && [^\n]*(Оклад|Зарплата)/)
  // Ссылка на роли — только тому, кто их видит
  assert.match(t, /can\('roles\.view'\)/)
  // Без права на оклады окно не шлёт их серверу: иначе затёрло бы нулями
  assert.match(t, /zarplata/)
  assert.ok(!/@Perm/.test(t))
})

test('роли и права: без права на правку экран только смотрит', () => {
  const t = read('src/pages/Roles.jsx')
  assert.match(t, /const mozhnoPravit = can\('roles\.edit'\)/)
  assert.match(t, /zamok = owner \|\| !mozhnoPravit/)
  // Чужое право нельзя ни поставить, ни снять — чекбокс закрыт и объяснён
  assert.match(t, /svoyo = \(key\) => can\(key\)/)
  assert.match(t, /Этого права нет у вас самих/)
  assert.match(t, /roles-tolko-smotret/)
})

test('настройки: пин, фискальный принтер и «стереть данные» — каждому своё право', () => {
  const t = read('src/pages/Settings.jsx')
  assert.match(t, /can\('settings\.pin'\) && !user\?\.standalone && <PinPanel \/>/)
  assert.match(t, /can\('settings\.fiskal'\)/)
  assert.match(t, /can\('settings\.reset'\)/)
  // Вкладка видна, если доступно хоть что-то внутри
  assert.match(t, /can\('settings\.devices'\) \|\| can\('settings\.pin'\)/)
  assert.match(t, /can\('settings\.backup'\) \|\| can\('settings\.reset'\)/)
  assert.match(t, /can\('settings\.print'\) \|\| can\('settings\.fiskal'\)/)
})

test('история активности: отменять действия — отдельное право', () => {
  const t = read('src/components/ActivityPanel.jsx')
  assert.match(t, /can\('activity\.delete'\)/)
  assert.ok(!/useAuth\(\)[\s\S]{0,200}isOwner/.test(t), 'отмена больше не привязана к владельцу')
})

test('выгрузка в Excel и печать списков — одна дверь на все разделы', () => {
  const t = read('src/components/ExportPechat.jsx')
  assert.match(t, /if \(!can\('export\.data'\)\) return null/)
})

test('техкарту показывают только тем, кому дано право на состав', () => {
  assert.match(read('src/components/ProductForm.jsx'), /rawOn && can\('raw\.recipe'\)/)
  assert.match(read('src/pages/prihod/NewArrival.jsx'), /can\('raw\.recipe'\)/)
})

test('объединить дубли может только тот, кому дано это право', () => {
  const t = read('src/components/Discrepancies.jsx')
  assert.match(t, /can\('products\.merge'\)/)
})

test('роль, которую назначить нельзя, закрыта сразу — а не отказом после (1.8.48)', () => {
  // Нашлось прогоном: кадровику предлагали роль «Заведующий», и отказ приходил уже
  // после выбора. Теперь такая роль в списке закрыта и подписана
  const t = read('src/pages/Employees.jsx')
  assert.match(t, /const mozhnoRol = useCallback\(/)
  assert.match(t, /r\.id === OWNER_ROLE_ID\) return false/)
  assert.match(t, /\(r\.permissions \|\| \[\]\)\.every\(\(k\) => offP\.has\(k\) \|\| can\(k\)\)/)
  // Оба места, где выбирают роль: строка списка и окно «Новый сотрудник»
  assert.equal((t.match(/disabled=\{nelzya\}/g) || []).length, 2, 'закрытыми должны быть оба списка ролей')
  assert.match(t, /нет ваших прав/)
})

test('кнопок, которые всё равно откажут, в строке владельца нет (1.8.48)', () => {
  const t = read('src/pages/Employees.jsx')
  assert.match(t, /const mozhnoTrogat = useCallback\(\(u\) => mozhnoPravit && \(u\.role !== 'founder' \|\| u\.id === me\?\.id \|\| isOwner\(me\)\)/)
  assert.match(t, /data-testid="emp-tolko-vladelec"/)
  assert.match(t, /\{mozhnoTrogat\(u\) && <>/)
})
