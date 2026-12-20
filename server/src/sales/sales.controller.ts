import { Body, Controller, Delete, ForbiddenException, Get, Param, Post, Query } from '@nestjs/common'
import { SalesService } from './sales.service'
import { CurrentUser, Perm } from '../auth/decorators'
import { hasPerm } from '../auth/permissions'
import { PeriodQuery } from '../common/period'
import { CheckoutDto } from './dto'

@Controller('sales')
export class SalesController {
  constructor(private readonly sales: SalesService) {}

  // ?days=60 — свежие продажи для кассы; ?from=&to= — период для отчётов;
  // ?days=0 — всё время
  @Get()
  findAll(@Query() q: PeriodQuery) {
    return this.sales.findAll(q)
  }

  @Post()
  @Perm('pos.sell')
  checkout(@Body() dto: CheckoutDto, @CurrentUser() u: any) {
    // Скидка и продажа в долг — отдельные права: ими кассир распоряжается деньгами магазина
    if (dto.payment === 'debt' && !hasPerm(u, 'pos.debt')) throw new ForbiddenException('Нет права продавать в долг')
    if ((dto.items || []).some((i) => (i.discount || 0) > 0) && !hasPerm(u, 'pos.discount')) {
      throw new ForbiddenException('Нет права давать скидку')
    }
    return this.sales.checkout(dto, u?.tenantUserId)
  }

  // ── Удаление чека (1.8.26) ──
  // Ошибочный чек убирают из истории активности: товар возвращается на склад, долг
  // покупателя снимается, смена пересчитывается сама. Право — «отменять действия в истории»
  // (1.8.48): до неё хватало права смотреть историю
  @Delete(':id')
  @Perm('activity.delete')
  remove(@Param('id') id: string) {
    return this.sales.remove(id)
  }
}
