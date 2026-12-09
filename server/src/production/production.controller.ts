import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common'
import { CurrentUser, Modul, Perm } from '../auth/decorators'
import { PeriodQuery } from '../common/period'
import { CreateProductionDto } from './dto'
import { ProductionService } from './production.service'

// Выпуск продукции (1.8.33): сырьё по техкарте списывается, готовое встаёт на остаток
@Controller('production')
export class ProductionController {
  constructor(private readonly production: ProductionService) {}

  @Get()
  @Modul('proizvodstvo')
  @Perm('production.view')
  findAll(@Query() q: PeriodQuery) {
    return this.production.findAll(q)
  }

  @Post()
  @Modul('proizvodstvo')
  @Perm('production.create')
  create(@Body() dto: CreateProductionDto, @CurrentUser() u: any) {
    return this.production.create(dto, u?.tenantUserId)
  }

  @Delete(':id')
  @Modul('proizvodstvo')
  @Perm('production.delete')
  remove(@Param('id') id: string) {
    return this.production.remove(id)
  }
}
