// ── Пин-код кассы без интернета (1.8.42) ──
//
// Убрать товар из чека кассир может только с пин-кодом владельца. Задаёт пин владелец
// на сайте, а проверять его касса обязана сама: в день без связи кассир иначе не смог бы
// убрать ошибочно пробитую строку вовсе — и чек пришлось бы отменять целиком.
//
// Отпечаток приходит с обменом и лежит в meta базы магазина. Здесь проверяется, что
// касса отвечает по нему верно и что подбор у прилавка упирается в паузу.
//
// Серверная половина — server/test/pin-kassy.test.js.
//
// Запуск: npm test (в папке desktop)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeVerifier } from '../src/local/accounts.mjs'
import { openDb, setMeta } from '../src/local/db.mjs'
import { PHARMACY_SCHEMA } from '../src/local/schema.mjs'
import { PIN_META, pinCheck, pinStatus, pinZabyt } from '../src/local/ops/pin.mjs'

const SRC = (...p) => readFileSync(join(process.cwd(), 'src', ...p), 'utf8')
const NOW = Date.parse('2026-12-19T10:00:00.000Z')

async function kassa(pin = null) {
  const db = openDb(':memory:', PHARMACY_SCHEMA)
  if (pin) setMeta(db, PIN_META, await makeVerifier(pin))
  pinZabyt()
  return { db, now: NOW, user: { accountId: 'acc-1' } }
}

test('пин не задан — строки убирают как раньше', async () => {
  const ctx = await kassa()
  assert.deepEqual(pinStatus(ctx), { set: false })
  assert.deepEqual(await pinCheck(ctx, { pin: '0000' }), { ok: true }, 'без пина касса не мешает работать')
})

test('пин задан: верный проходит, чужой — нет', async () => {
  const ctx = await kassa('4821')
  assert.deepEqual(pinStatus(ctx), { set: true })
  assert.deepEqual(await pinCheck(ctx, { pin: '4821' }), { ok: true })
  assert.deepEqual(await pinCheck(ctx, { pin: '1482' }), { ok: false })
})

test('сам пин в базе не хранится — только отпечаток', async () => {
  const ctx = await kassa('4821')
  const stored = ctx.db.prepare('SELECT value FROM meta WHERE key = ?').get(PIN_META).value
  assert.ok(!stored.includes('4821'))
  assert.ok(stored.startsWith('s3$'))
})

test('пять промахов подряд — пауза, верный пин её снимает', async () => {
  const ctx = await kassa('4821')
  for (let i = 0; i < 4; i++) assert.deepEqual(await pinCheck(ctx, { pin: '0001' }), { ok: false })
  const pyatyy = await pinCheck(ctx, { pin: '0001' })
  assert.equal(pyatyy.ok, false)
  assert.ok(pyatyy.waitMs > 0, 'после пятого промаха проверка закрыта на время')

  // Пока пауза не вышла, не поможет и верный пин: иначе перебор продолжался бы
  const voVremyaPauzy = await pinCheck(ctx, { pin: '4821' })
  assert.equal(voVremyaPauzy.ok, false)
  assert.ok(voVremyaPauzy.waitMs > 0)

  // Пауза вышла — верный пин снова работает и счётчик обнуляется
  const posle = { ...ctx, now: NOW + 61_000 }
  assert.deepEqual(await pinCheck(posle, { pin: '4821' }), { ok: true })
  assert.deepEqual(await pinCheck(posle, { pin: '0001' }), { ok: false }, 'счётчик начат заново, без паузы')
})

test('отпечаток кладётся в базу при обмене, а задают пин на сервере', () => {
  const gw = SRC('gateway.mjs')
  assert.match(gw, /setMeta\(ph\.db, 'posPinHash', data\.posPin\.hash\)/)
  const api = SRC('local', 'api.mjs')
  assert.match(api, /'GET', \/\^\\\/shop\\\/pos-pin\$\//, 'статус пина касса отдаёт сама')
  assert.match(api, /'POST', \/\^\\\/shop\\\/pos-pin\\\/check\$\//, 'и проверяет сама')
  assert.ok(!/'POST', \/\^\\\/shop\\\/pos-pin\$\//.test(api), 'а задать пин без связи нельзя: уйдёт на сервер')
})
