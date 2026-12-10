import { Global, Module } from '@nestjs/common'
import { ActivityController } from './activity.controller'
import { ActivityService } from './activity.service'
import { DocsService } from './docs.service'
import { UndoService } from './undo.service'

// Журнал нужен перехватчику, который висит на всём приложении, — поэтому модуль общий.
// Удаление записи отдаётся разделам (docs.service) через ModuleRef: импортировать их
// модули сюда нельзя — они сами тянут журнал, и получилось бы кольцо
@Global()
@Module({
  controllers: [ActivityController],
  providers: [ActivityService, DocsService, UndoService],
  exports: [ActivityService, DocsService],
})
export class ActivityModule {}
