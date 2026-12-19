import { BadRequestException, Injectable } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { hashPassword, verifyPassword } from '../auth/password'

// ── Пин-код кассы (1.8.42) ──
//
// Кассир не убирает товар из чека сам: касса спрашивает пин-код, владелец подходит и
// вводит его. Нужен он затем, что убранная позиция — это деньги мимо кассы: пробили,
// покупатель заплатил, строку убрали, чек стал меньше. Запрет без пин-кода не работал
// бы: исправлять ошибки набора всё равно надо, и запрет кончился бы тем, что чеки
// отменяют целиком.
//
// Пин хранится отпечатком (scrypt, тот же вид, что у паролей) — в открытую его нет нигде.
// Пин не задан — всё как раньше: кассир убирает позиции свободно. Так обновление не
// останавливает работу магазинов, которым это не нужно.
export const PIN_KEY = 'posPinHash'

// Четыре–шесть цифр. Буквы ни к чему: пин набирают на кассе, часто на цифровом блоке,
// и вводить его приходится при каждой ошибке набора
export const PIN_MIN = 4
export const PIN_MAX = 6
export function pinProblem(pin: string): string | null {
  const p = String(pin ?? '')
  if (!/^\d+$/.test(p)) return 'Пин-код — только цифры'
  if (p.length < PIN_MIN || p.length > PIN_MAX) return `Пин-код — от ${PIN_MIN} до ${PIN_MAX} цифр`
  // Одна цифра подряд и «1234» — то, что набирают не думая; такой пин не защищает
  if (/^(.)\1+$/.test(p)) return 'Такой пин-код подберут сразу — придумайте другой'
  if ('0123456789'.includes(p) || '9876543210'.includes(p)) return 'Такой пин-код подберут сразу — придумайте другой'
  return null
}

@Injectable()
export class PinService {
  constructor(private prisma: PrismaService) {}

  private async hash(): Promise<string> {
    const row = await this.prisma.shopSetting.findUnique({ where: { key: PIN_KEY } })
    return row?.value || ''
  }

  // Задан ли пин. Сам отпечаток наружу не отдаём: на сайте он не нужен (проверяет сервер),
  // а в браузере кассира его подобрали бы за минуту — цифр-то всего четыре
  async status() {
    return { set: !!(await this.hash()) }
  }

  // Поставить или снять пин. Пустая строка — снять: защита выключается
  async set(pin: string) {
    const p = String(pin ?? '').trim()
    if (!p) {
      await this.prisma.shopSetting.deleteMany({ where: { key: PIN_KEY } })
      return { set: false }
    }
    const problem = pinProblem(p)
    if (problem) throw new BadRequestException(problem)
    const value = await hashPassword(p)
    await this.prisma.shopSetting.upsert({ where: { key: PIN_KEY }, update: { value }, create: { key: PIN_KEY, value } })
    return { set: true }
  }

  // Проверка с сайта: отпечаток остаётся на сервере. В программе для Windows это же
  // делается на месте — иначе без интернета касса не смогла бы убрать строку вовсе
  async check(pin: string) {
    const stored = await this.hash()
    // Пин не задан — разрешено: защиты нет
    if (!stored) return { ok: true }
    return { ok: await verifyPassword(String(pin ?? ''), stored) }
  }

  // Для обмена с кассой: отпечаток уходит в программу, чтобы она проверяла пин без связи
  forDevice() {
    return this.hash()
  }
}
