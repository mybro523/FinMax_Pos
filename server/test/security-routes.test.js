// ── Статический аудит защит на маршрутах ──
//
// Глобальный guard закрывает всё, что не помечено @Public(). Этот тест прибивает
// правила, которые нельзя нарушать молча:
//   • @Public() разрешён только белому списку (вход и проверка живости) —
//     новый «открытый» маршрут обязан попасть сюда осознанно, через правку теста;
//   • всё в src/admin — только для владельца сервиса (@Roles('superadmin')),
//     кроме явно service-wide разделов самой учётки;
//   • разделы с чужими деньгами и настройками несут @Perm на классе или методах.
//
// Запуск: npm test (в папке server)
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const SRC = path.join(__dirname, '..', 'src')
const controllers = []
;(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walk(p)
    else if (e.name.endsWith('.controller.ts')) controllers.push(p)
  }
})(SRC)

const rel = (p) => path.relative(SRC, p).replace(/\\/g, '/')
const read = (p) => fs.readFileSync(p, 'utf8')

test('контроллеры вообще нашлись (иначе проверки ниже проверяют пустоту)', () => {
  assert.ok(controllers.length >= 15, `найдено ${controllers.length}`)
})

test('@Public() только у белого списка', () => {
  // Открытые без входа: корень/health, сам вход и открытый ключ кодов активации (1.6.0): его
  // берёт сборка программы, секрета в нём нет — по нему коды только проверяют. Всё.
  const ALLOWED = new Set(['app.controller.ts', 'auth/auth.controller.ts', 'licence/licence-key.controller.ts'])
  const offenders = controllers.filter((p) => read(p).includes('@Public(') && !ALLOWED.has(rel(p)))
  assert.deepEqual(offenders.map(rel), [], 'новый @Public() маршрут — осознанное решение: добавьте его в белый список этого теста')
})

test('всё в admin/ — только владельцу сервиса', () => {
  const offenders = controllers
    .filter((p) => rel(p).startsWith('admin/'))
    .filter((p) => !read(p).includes("@Roles('superadmin')"))
  assert.deepEqual(offenders.map(rel), [], 'контроллер панели без @Roles(superadmin) открыт любому магазину')
})

test('чувствительные разделы закрыты правами (@Perm)', () => {
  // У этих корней каждое действие обязано спрашивать право: деньги, сотрудники,
  // роли, копии, настройки, устройства
  const MUST = ['users/', 'roles/', 'backup/backup.controller.ts', 'expenses/', 'incomes/', 'suppliers/', 'supplier-returns/', 'categories/']
  const offenders = []
  for (const p of controllers) {
    const r = rel(p)
    if (!MUST.some((m) => r.startsWith(m))) continue
    const code = read(p)
    const classPerm = /@Perm\([^)]*\)\s*(?:@[A-Za-z]+\([^)]*\)\s*)*export class/.test(code) || /@Controller\([^)]*\)\s*(?:@[A-Za-z()'",.\s]+)*@Perm\(/.test(code)
    if (classPerm || code.includes('@Roles(')) continue
    // Каждый ИЗМЕНЯЮЩИЙ метод обязан нести @Perm. Чтение своего магазина остаётся
    // за глобальным guard: список категорий, к примеру, нужен кассиру на кассе
    const mutators = [...code.matchAll(/@(Post|Patch|Delete)\(/g)].length
    const perms = [...code.matchAll(/@Perm\(/g)].length
    if (perms < mutators) offenders.push(`${r}: изменяющих методов ${mutators}, @Perm ${perms}`)
  }
  assert.deepEqual(offenders, [], 'метод без @Perm в чувствительном разделе')
})

test('схема магазина нигде не берётся из параметров запроса', () => {
  // Схему диктует ТОЛЬКО подписанный токен (TenantContextMiddleware).
  // Любое runInTenant с чем-то из req — дыра между магазинами.
  const offenders = []
  ;(function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.name.endsWith('.ts') && !e.name.endsWith('.spec.ts')) {
        const code = read(p)
        for (const m of code.matchAll(/runInTenant\(\s*([^,)]+)/g)) {
          const arg = m[1].trim()
          if (/req\.|body|params|query|headers/i.test(arg)) offenders.push(`${rel(p)}: runInTenant(${arg})`)
        }
      }
    }
  })(SRC)
  assert.deepEqual(offenders, [], 'схема из запроса вместо токена')
})

test('отмена записи истории и удаление смены — по своему праву, а не по праву смотреть (1.8.48)', () => {
  // Одно нажатие здесь убирает день работы (смену с чеками) или возвращает прежнюю цену
  // товара. Права раздела «История активности» для этого мало: нужно своё право
  // «Настройки: отменять действия в истории» (до 1.8.48 — OWNER_ONLY, только владелец)
  const activity = read(path.join(SRC, 'activity', 'activity.controller.ts'))
  for (const m of ['@Delete(\':id\')', '@Get(\'shift/:id\')']) {
    const at = activity.indexOf(m)
    assert.ok(at > 0, `в истории активности нет метода ${m}`)
    assert.ok(activity.slice(at, at + 160).includes("@Perm('activity.delete')"), `${m} в истории активности открыт по праву смотреть`)
  }
  const shifts = read(path.join(SRC, 'shifts', 'shifts.controller.ts'))
  const del = shifts.indexOf("@Delete(':id')")
  assert.ok(del > 0, 'у смен нет удаления')
  assert.ok(shifts.slice(del, del + 160).includes("@Perm('activity.delete')"), 'смену со всеми чеками может удалить кто угодно')
})

test('у разделов, которые видны в истории, есть чем удалить документ (1.8.34)', () => {
  // «Удалить можно всё, что видно в журнале» — обещание владельцу. Если у раздела нет
  // своего удаления, кнопка в истории упёрлась бы в 404
  const need = [
    ['writeoffs/writeoffs.controller.ts', "@Delete(':id')"],
    ['sklad/sklad.controller.ts', "@Delete('moves/:id')"],
    ['customers/payments.controller.ts', "@Delete(':id')"],
    ['shifts/shifts.controller.ts', "@Delete(':id')"],
  ]
  const missing = need.filter(([file, mark]) => !read(path.join(SRC, ...file.split('/'))).includes(mark))
  assert.deepEqual(missing.map(([f]) => f), [], 'раздел виден в истории, а удалять нечем')
})
