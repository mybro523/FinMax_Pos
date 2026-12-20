// ── Пин-код кассы (1.8.42) ──
//
// Кассир не убирает товар из чека сам: касса спрашивает пин-код владельца. Здесь —
// серверная половина: правила для самого пина, хранение отпечатком, проверка и то, что
// задать его может только владелец.
//
// Главное, что проверяется: отпечаток не уходит наружу. На сайте пин проверяет сервер,
// в браузер кассира не попадает ничего, что можно подобрать.
//
// Половина кассы (проверка без интернета) — desktop/test/pin.test.mjs.
// Что при этом видит человек — client/test/pin-kassy.test.js.
//
// Запуск: npm test (в папке server)
require('reflect-metadata')
const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

const { PinService, pinProblem, PIN_KEY } = require('../dist/shop/pin.service')
const { verifyPassword } = require('../dist/auth/password')

const SRC = (...p) => readFileSync(join(__dirname, '..', 'src', ...p), 'utf8')

// Хранилище настроек магазина в объёме, нужном пину
function kit(nachalo = null) {
  const rows = new Map(nachalo ? [[PIN_KEY, { key: PIN_KEY, value: nachalo }]] : [])
  const prisma = {
    shopSetting: {
      findUnique: async ({ where }) => rows.get(where.key) || null,
      upsert: async ({ where, update, create }) => {
        const row = rows.get(where.key)
        rows.set(where.key, row ? { ...row, ...update } : create)
        return rows.get(where.key)
      },
      deleteMany: async ({ where }) => {
        const had = rows.delete(where.key)
        return { count: had ? 1 : 0 }
      },
    },
  }
  return { svc: new PinService(prisma), rows }
}

test('пин-код: четыре–шесть цифр, без очевидных', () => {
  assert.equal(pinProblem('4821'), null)
  assert.equal(pinProblem('481526'), null)
  assert.ok(pinProblem('481'), 'три цифры — мало')
  assert.ok(pinProblem('4815267'), 'семь — много')
  assert.ok(pinProblem('48a1'), 'буквы не принимаем')
  assert.ok(pinProblem('1111'), 'одна цифра подряд не защищает')
  assert.ok(pinProblem('1234'), 'подбирается с первой попытки')
  assert.ok(pinProblem('4321'), 'и наоборот тоже')
})

test('пин хранится отпечатком, а не как набрали', async () => {
  const { svc, rows } = kit()
  assert.deepEqual(await svc.status(), { set: false }, 'сперва пина нет')

  await svc.set('4821')
  const stored = rows.get(PIN_KEY).value
  assert.ok(!stored.includes('4821'), 'самого пина в базе нет')
  assert.ok(stored.startsWith('s3$'), 'отпечаток того же вида, что у паролей')
  assert.equal(await verifyPassword('4821', stored), true)
  assert.deepEqual(await svc.status(), { set: true })
})

test('проверка: верный пин — да, чужой — нет', async () => {
  const { svc } = kit()
  await svc.set('4821')
  assert.deepEqual(await svc.check('4821'), { ok: true })
  assert.deepEqual(await svc.check('1482'), { ok: false })
  assert.deepEqual(await svc.check(''), { ok: false })
})

test('пин не задан — убирать строки можно: обновление не останавливает магазин', async () => {
  const { svc } = kit()
  assert.deepEqual(await svc.check('что угодно'), { ok: true })
})

test('пустая строка снимает пин', async () => {
  const { svc, rows } = kit()
  await svc.set('4821')
  assert.deepEqual(await svc.set(''), { set: false })
  assert.equal(rows.has(PIN_KEY), false)
  assert.deepEqual(await svc.status(), { set: false })
})

test('негодный пин не сохраняется', async () => {
  const { svc, rows } = kit()
  await assert.rejects(() => svc.set('1111'))
  assert.equal(rows.has(PIN_KEY), false)
})

test('пин задаёт тот, кому дано право, и отпечаток наружу не отдаётся', () => {
  const ctrl = SRC('shop', 'shop.controller.ts')
  // 1.8.48: вместо «только владелец» — право «Настройки: пин-код кассы»
  const at = ctrl.indexOf("@Post('pos-pin')")
  assert.ok(at > 0, 'нет метода, который задаёт пин')
  assert.ok(ctrl.slice(at, at + 160).includes("@Perm('settings.pin')"), 'пин задаёт кто угодно')
  assert.match(ctrl, /popytki\.retryAfterAny/, 'подбор с сайта ограничен счётчиком попыток')
  assert.match(ctrl, /HttpStatus\.TOO_MANY_REQUESTS/)

  const svcSrc = SRC('shop', 'pin.service.ts')
  assert.match(svcSrc, /async status\(\) \{\s*\n\s*return \{ set: !!\(await this\.hash\(\)\) \}/, 'наружу — только «задан/не задан»')
  // Отпечаток уходит ровно в одно место: обмен с программой
  const sync = SRC('sync', 'sync.service.ts')
  assert.match(sync, /posPin: \{ hash: pinRow\?\.value \|\| '' \}/)
  const auth = SRC('auth', 'auth.service.ts')
  assert.ok(!auth.includes('posPin'), 'во вход (а значит, и в браузер) отпечаток не попадает')
})
