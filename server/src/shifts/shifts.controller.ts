import { Body, Controller, Delete, Get, Param, Post } from '@nestjs/common'
import { ShiftsService } from './shifts.service'
import { DocsService } from '../activity/docs.service'
import { CurrentUser, Perm } from '../auth/decorators'
import { OpenShiftDto, CloseShiftDto } from './dto'

@Controller('shifts')
export class ShiftsController {
  constructor(private readonly shifts: ShiftsService, private readonly docs: DocsService) {}

  @Get()
  findAll() {
    return this.shifts.findAll()
  }

  @Post('open')
  @Perm('shift.open')
  open(@Body() dto: OpenShiftDto, @CurrentUser() u: any) {
    return this.shifts.open(dto.openingCash, u?.tenantUserId)
  }

  // Закрыть можно свою смену; чужую — с правом «закрыть смену другого сотрудника»
  @Post('close')
  @Perm('shift.open')
  close(@Body() dto: CloseShiftDto, @CurrentUser() u: any) {
    return this.shifts.close({ role: u?.role, permissions: u?.permissions, tenantUserId: u?.tenantUserId ?? null })
  }

  // ── Удалить смену со всем, что в ней лежит (1.8.34) ──
  // Чеки, возвраты, расходы, движения денег и погашения долгов уходят вместе с ней, каждый
  // своим разделом: товар возвращается на полку, деньги в кассу, долги на место. Одно
  // нажатие убирает день работы — поэтому право «Настройки: отменять действия в истории»
  // (1.8.48; до неё — только владелец): удаление идёт одной дверью, и смену в интерфейсе
  // убирают именно оттуда (ActivityPanel → DELETE /activity/<id>)
  @Delete(':id')
  @Perm('activity.delete')
  remove(@Param('id') id: string) {
    return this.docs.removeShift(id)
  }
}
