import { Body, Controller, Post } from '@nestjs/common'
import { ResetService } from './reset.service'
import { ResetDataDto } from './dto'
import { Perm } from '../auth/decorators'

// ── Начать с чистого листа (1.8.11) ──
// Стирает рабочие данные и справочники, оставляя сотрудников и кассы — см. ResetService.
// С 1.8.48 — право «Настройки: стереть данные магазина». Ни в одной заготовке роли его
// нет: владелец выдаёт его сам, если захочет
@Controller('reset')
export class ResetController {
  constructor(private readonly reset: ResetService) {}

  @Post('data')
  @Perm('settings.reset')
  wipe(@Body() dto: ResetDataDto) {
    return this.reset.wipeKeepStaff(dto.confirm)
  }
}
