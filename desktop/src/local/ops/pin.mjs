// ── Пин-код кассы (1.8.42) ──
//
// Кассир не убирает товар из чека сам: касса спрашивает пин-код, владелец подходит и
// вводит его. Убранная позиция — это деньги мимо кассы: пробили, покупатель заплатил,
// строку убрали, чек стал меньше.
//
// Задаёт пин владелец на сайте (сервер, POST /shop/pos-pin) — отсюда его не меняют:
// настройка одна на магазин, и менять её без связи означало бы, что на двух кассах
// пины разные. А вот ПРОВЕРЯТЬ пин касса обязана сама: в день без интернета кассир
// иначе не смог бы убрать ошибочно пробитую строку вовсе.
//
// Отпечаток (scrypt, тот же вид, что у паролей) приходит с обменом и лежит в meta.
import { checkVerifier } from '../accounts.mjs'
import { bodyOf } from '../check.mjs'
import { getMeta } from '../db.mjs'

export const PIN_META = 'posPinHash'

const hashOf = (db) => String(getMeta(db, PIN_META) || '')

// Задан ли пин. Отпечаток наружу не отдаём: его подобрали бы за минуту — цифр всего четыре
export const pinStatus = (ctx) => ({ set: !!hashOf(ctx.db) })

// ── Сколько раз подряд ошиблись ──
// Счётчик живёт в памяти программы: перезапуск кассы его сбрасывает, и это правильно —
// защита тут от подбора «на глазок» у прилавка, а не от того, кто дорвался до компьютера.
// Пять промахов — минута тишины, дальше она растёт
const MAX_PROMAHOV = 5
const PAUZA_MS = [60_000, 5 * 60_000, 15 * 60_000]
let promahi = 0
let zakrytoDo = 0
let stupen = 0

export function pinZabyt() {
  promahi = 0
  zakrytoDo = 0
  stupen = 0
}

export function pinCheck(ctx, raw) {
  const { db, now } = ctx
  const stored = hashOf(db)
  // Пин не задан — убирать строки можно, как раньше
  if (!stored) return Promise.resolve({ ok: true })

  const t = typeof now === 'number' ? now : Date.now()
  if (zakrytoDo > t) return Promise.resolve({ ok: false, waitMs: zakrytoDo - t })

  const pin = String(bodyOf(raw)?.pin ?? '')
  return checkVerifier(pin, stored).then((ok) => {
    if (ok) {
      pinZabyt()
      return { ok: true }
    }
    promahi += 1
    if (promahi >= MAX_PROMAHOV) {
      zakrytoDo = t + PAUZA_MS[Math.min(stupen, PAUZA_MS.length - 1)]
      stupen += 1
      promahi = 0
      return { ok: false, waitMs: zakrytoDo - t }
    }
    return { ok: false }
  })
}
