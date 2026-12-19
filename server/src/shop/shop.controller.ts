import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpException, HttpStatus, Ip, Post, Query } from '@nestjs/common'
import { CurrentUser } from '../auth/decorators'
import { PharmaciesService } from '../admin/pharmacies.service'
import { isOwner } from '../auth/permissions'
import { LoginThrottle } from '../auth/throttle'
import { PinService } from './pin.service'

// ── Свой магазин: то, что заводит владелец сервиса, а нужно кассам ──
// Логотип: касса печатает его на чеках и листах и показывает на экране покупателя.
// Картинку ставит владелец сервиса в панели; магазин берётся из входа (pharmacyId,
// который AuthGuard кладёт в req.user по учётной записи) — свой логотип видит любой
// сотрудник, чужой так не получить.
//
// Пин-код кассы (1.8.42) — наоборот, настройка самого магазина: его задаёт владелец
// магазина, и без него кассир не убирает товар из чека.
@Controller('shop')
export class ShopController {
  // Подбор пина с сайта: четыре цифры — это 10 000 вариантов, и без счётчика попыток
  // их перебрали бы за вечер. Пять промахов — и проверка закрыта на минуту, дальше дольше
  private readonly popytki = new LoginThrottle({ limit: 5 })

  constructor(
    private readonly pharmacies: PharmaciesService,
    private readonly pin: PinService,
  ) {}

  // { logo: data URL или '', at: когда поставили или null }. ?at=<отметка> — у кассы уже есть
  // картинка с этой отметкой: если она та же, ответ без картинки ({ at, same: true })
  @Get('logo')
  logo(@CurrentUser() u: any, @Query('at') at?: string) {
    return this.pharmacies.shopLogo(u?.pharmacyId, typeof at === 'string' && at ? at.slice(0, 40) : undefined)
  }

  // Задан ли пин-код кассы. Знать это нужно и кассиру: по этому ответу касса решает,
  // спрашивать ли пин при убирании строки
  @Get('pos-pin')
  pinStatus() {
    return this.pin.status()
  }

  // Поставить или снять пин — только владелец магазина. Пустая строка снимает защиту
  @Post('pos-pin')
  async pinSet(@Body() body: any, @CurrentUser() u: any) {
    if (!isOwner(u)) throw new ForbiddenException('Пин-код кассы задаёт владелец')
    const pin = body?.pin
    if (pin !== undefined && typeof pin !== 'string') throw new BadRequestException('Пин-код — только цифры')
    return this.pin.set(String(pin ?? ''))
  }

  // Проверка пина с сайта: отпечаток остаётся на сервере. Считаем промахи по магазину и
  // по адресу — подбирать можно и с чужого компьютера
  @Post('pos-pin/check')
  async pinCheck(@Body() body: any, @CurrentUser() u: any, @Ip() ip: string) {
    const keys = [`ph:${u?.pharmacyId || '-'}`, `ip:${ip || '-'}`]
    const wait = this.popytki.retryAfterAny(keys)
    if (wait > 0) {
      throw new HttpException(
        `Слишком много попыток. Попробуйте через ${LoginThrottle.humanWait(wait)}`,
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }
    const r = await this.pin.check(typeof body?.pin === 'string' ? body.pin : '')
    if (r.ok) this.popytki.success(keys)
    else for (const k of keys) this.popytki.fail(k)
    return r
  }
}
