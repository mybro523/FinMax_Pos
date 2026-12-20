import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common'
import { ReturnsService } from './returns.service'
import { CurrentUser, Modul, Perm } from '../auth/decorators'
import { PeriodQuery } from '../common/period'
import { CreateReturnDto } from './dto'

// Возврат оформляет кассир (клиент стоит у кассы), но каждый записан на его имя
@Controller('returns')
export class ReturnsController {
  constructor(private readonly returns: ReturnsService) {}

  @Get()
  findAll(@Query() q: PeriodQuery) {
    return this.returns.findAll(q)
  }

  @Post()
  // Модуль «Возврат товара» выключен (1.8.1) — нового возврата нет; журнал прежних нужен смене и отчётам
  @Modul('returns')
  @Perm('returns.create')

  create(@Body() dto: CreateReturnDto, @CurrentUser() u: any) {
    return this.returns.create(dto, u?.tenantUserId)
  }

  // ── Удаление возврата (1.8.26) ──
  // Ошибочный возврат убирают из истории активности: товар снимается с полки обратно,
  // долг покупателя возвращается, смена пересчитывается сама
  @Delete(':id')
  @Perm('activity.delete')
  remove(@Param('id') id: string) {
    return this.returns.remove(id)
  }
}
