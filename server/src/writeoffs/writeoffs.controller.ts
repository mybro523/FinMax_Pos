import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common'
import { WriteOffsService } from './writeoffs.service'
import { CurrentUser, Modul, Perm } from '../auth/decorators'
import { PeriodQuery } from '../common/period'
import { CreateWriteOffDto } from './dto'

// Списание — это убыток, поэтому доступно только основателю
@Controller('writeoffs')
export class WriteOffsController {
  constructor(private readonly writeOffs: WriteOffsService) {}

  // Журнал читают и отчёты с панелью: без списаний прибыль в них была бы завышена
  @Get()
  // Модули (1.8.1): журнал закрыт, только когда выключены и списания, и все, кто его читает
  @Modul('writeoffs', 'salesReport', 'opu', 'dashboard')
  @Perm('writeoffs.view', 'reports.view', 'dashboard.view')
  findAll(@Query() q: PeriodQuery) {
    return this.writeOffs.findAll(q)
  }

  @Post()
  @Modul('writeoffs')
  @Perm('writeoffs.create')
  create(@Body() dto: CreateWriteOffDto, @CurrentUser() u: any) {
    return this.writeOffs.create(dto, u?.tenantUserId)
  }

  // Ошибочное списание убирают из истории активности (1.8.34): товар возвращается на остаток
  @Delete(':id')
  @Modul('writeoffs')
  @Perm('writeoffs.create')
  remove(@Param('id') id: string) {
    return this.writeOffs.remove(id)
  }
}
