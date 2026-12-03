import { Controller, Get, Query } from '@nestjs/common'
import { ActivityService } from './activity.service'
import { Perm } from '../auth/decorators'

// ── История активности (1.8.26) ──
// Только чтение: удаляют запись через её же раздел (расход — в расходах, приход — в
// приходах), и тогда документ уходит вместе со строками журнала. Отдельного «удалить
// запись» тут нет намеренно — иначе пересчёт денег пришлось бы повторять второй раз.
@Controller('activity')
export class ActivityController {
  constructor(private readonly activity: ActivityService) {}

  @Get()
  @Perm('activity.view')
  list(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('section') section?: string,
    @Query('userId') userId?: string,
    @Query('q') q?: string,
    @Query('before') before?: string,
    @Query('limit') limit?: string,
  ) {
    return this.activity.list({ from, to, section, userId, q, before, limit: Number(limit) || undefined })
  }
}
