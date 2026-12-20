import { Controller, Delete, Get, Param, Query } from '@nestjs/common'
import { ActivityService } from './activity.service'
import { UndoService } from './undo.service'
import { DocsService } from './docs.service'
import { CurrentUser, Perm } from '../auth/decorators'

// ── История активности (1.8.26, отмена действий — 1.8.34) ──
// Журнал читает тот, кому открыта история. Отмена действия — своё право (1.8.48): одно
// нажатие здесь может убрать день работы (смену с чеками), и права смотреть для этого мало.
// До 1.8.48 отменять мог только владелец
@Controller('activity')
export class ActivityController {
  constructor(
    private readonly activity: ActivityService,
    private readonly undo: UndoService,
    private readonly docs: DocsService,
  ) {}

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

  // Что лежит в смене — показываем ДО удаления, чтобы владелец видел цену нажатия
  @Get('shift/:id')
  @Perm('activity.delete')
  shift(@Param('id') id: string) {
    return this.docs.shiftContents(id)
  }

  // ── Удалить запись ──
  // row=1 — убрать только строку журнала, не трогая данные: так убирают записи, которые
  // отменить нечем (сделаны до 1.8.34). Без этого — полная отмена действия
  @Delete(':id')
  @Perm('activity.delete')
  remove(@Param('id') id: string, @Query('row') row: string, @CurrentUser() u: any) {
    if (row === '1') return this.undo.dropRow(id)
    return this.undo.undo(id, { accountId: u?.sub, pharmacyId: u?.pharmacyId })
  }
}
