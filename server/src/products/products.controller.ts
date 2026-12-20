import { Body, Controller, Delete, ForbiddenException, Get, Param, Patch, Post, Query } from '@nestjs/common'
import { ProductsService } from './products.service'
import { CurrentUser, Modul, Perm } from '../auth/decorators'
import { hasPerm } from '../auth/permissions'
import { PeriodQuery } from '../common/period'
import { CreateProductDto, MergeProductDto, UpdateProductDto } from './dto'

// ── Кто что может с карточкой товара ──
// Списание одной упаковки было закрыто на владельца, а удалить товар целиком мог
// любой кассир — вместе с карточкой, партиями и следами недостачи. Правка цены была
// открыта так же: цену можно было тихо снизить, продать и вернуть обратно.
// Поэтому изменение и удаление теперь за владельцем.
//
// Создание намеренно остаётся общим: приёмку товара оформляет и кассир, а привезти
// могут то, чего в базе ещё нет. Отнять создание — значит остановить приёмку на
// первом же новом наименовании. На кассе карточку кассир всё равно не заводит:
// незнакомый штрихкод уходит в «Отложенные», и товар оформляет владелец.
//
// Техкарта (состав товара) с 1.8.48 — своё право «Сырьё: техкарта»: менять карточку
// и менять то, из чего товар сделан, — разные решения. Объединение дублей — тоже
// своё право «Товары: объединить одинаковые»
@Controller('products')
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  // since — отметка прошлого ответа. Названа: отдаём только изменения с тех пор
  // ({ full, cursor, upsert, remove }). Не названа: весь список, как раньше, — так
  // отвечаем программам прежних версий и первому запросу сайта
  @Get()
  findAll(@Query('since') since?: string) {
    return since ? this.products.changedSince(since) : this.products.findAll()
  }

  @Get('barcode/:code')
  findByBarcode(@Param('code') code: string) {
    return this.products.findByBarcode(code)
  }

  // Поставщик каждого товара — по последнему приходу (авто-заявка, 1.7.2)
  @Get('suppliers')
  // Модуль «Авто-заявка» выключен (1.8.1) — раздела нет
  @Modul('orders')
  @Perm('orders.view')
  lastSuppliers() {
    return this.products.lastSuppliers()
  }

  @Post()
  @Perm('products.create')
  create(@Body() dto: CreateProductDto, @CurrentUser() u: any) {
    this.mozhnoTehkartu(dto, u)
    return this.products.create(dto)
  }

  // История движения товара: приход, продажа, возврат, списание, пересчёт, правка
  // остатка — одним списком. Только владельцу: там и списания, и закупочные цены
  @Get(':id/history')
  @Perm('products.history')
  history(@Param('id') id: string, @Query() q: PeriodQuery) {
    return this.products.history(id, q)
  }

  @Patch(':id')
  @Perm('products.edit')
  update(@Param('id') id: string, @Body() dto: UpdateProductDto, @CurrentUser() u: any) {
    this.mozhnoTehkartu(dto, u)
    return this.products.update(id, dto, u?.tenantUserId)
  }

  // Состав и то, когда списывается сырьё, меняет только тот, у кого есть право на техкарту.
  // Остальные поля карточки он при этом правит как и раньше — отказ только на техкарту
  private mozhnoTehkartu(dto: { recipe?: unknown; recipeMode?: unknown }, u: any) {
    const trogaet = dto?.recipe !== undefined || dto?.recipeMode !== undefined
    if (trogaet && !hasPerm(u, 'raw.recipe')) throw new ForbiddenException('Нет права менять техкарту товара')
  }

  @Delete(':id')
  @Perm('products.delete')
  remove(@Param('id') id: string) {
    return this.products.remove(id)
  }

  // Объединить дубль с основной карточкой: лишняя удаляется, её партии и документы
  // переходят к основной. С 1.8.48 — своё право: до неё нужны были правка и удаление сразу
  @Post(':id/merge')
  @Perm('products.merge')
  merge(@Param('id') id: string, @Body() dto: MergeProductDto) {
    return this.products.merge(id, dto.into)
  }
}
