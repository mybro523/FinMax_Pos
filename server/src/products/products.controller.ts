import { Body, Controller, Delete, ForbiddenException, Get, Param, Patch, Post, Query } from '@nestjs/common'
import { ProductsService } from './products.service'
import { CurrentUser, Modul, Perm } from '../auth/decorators'
import { hasPerm } from '../auth/permissions'
import { offPerms } from '../common/moduli'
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
  async create(@Body() dto: CreateProductDto, @CurrentUser() u: any) {
    await this.mozhnoTehkartu(dto, u)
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
  async update(@Param('id') id: string, @Body() dto: UpdateProductDto, @CurrentUser() u: any) {
    await this.mozhnoTehkartu(dto, u, id)
    return this.products.update(id, dto, u?.tenantUserId)
  }

  // ── Кто меняет техкарту (1.8.48, поправлено в 1.8.49) ──
  // Состав и то, когда списывается сырьё, меняет только тот, у кого есть право на техкарту.
  // Но КАЖДАЯ карточка товара — и заведение товара прямо в приходе — присылает recipe и
  // recipeMode ВСЕГДА, даже пустыми: это «техкарты нет», а не её правка. Спрашивать за это
  // право нельзя, иначе отказ получает и владелец магазина, у которого «Сырьё и состав»
  // выключено (права выключенного модуля нет ни у кого, даже у него), и кассир, который
  // просто заводит обычный товар. Поэтому отказ — только за НАСТОЯЩЕЕ изменение: сравниваем
  // присланное с тем, что у товара записано сейчас
  private async mozhnoTehkartu(dto: { recipe?: unknown; recipeMode?: unknown }, u: any, id?: string) {
    if (dto?.recipe === undefined && dto?.recipeMode === undefined) return
    // Модуль выключен — техкарты у магазина нет вовсе, и права на неё тоже
    if (offPerms(u?.modulesOff).has('raw.recipe')) return
    if (hasPerm(u, 'raw.recipe')) return
    const prislali = (Array.isArray(dto?.recipe) ? (dto.recipe as any[]) : [])
      .filter((r) => Number(r?.units) > 0)
      .map((r) => `${r.ingredientId}:${Number(r.units)}`)
      .sort()
    // Нового товара ещё нет: сравнивать не с чем — пустая техкарта проходит, заданная нет
    const bylo = id ? await this.products.tehkartaSeychas(id) : { mode: '', keys: [] as string[] }
    const sostav = prislali.join('|') !== bylo.keys.join('|')
    // Режим («собирается в чеке» или «делается заранее») значит что-то только при техкарте
    const rezhim = dto?.recipeMode !== undefined && bylo.keys.length > 0 && String(dto.recipeMode) !== bylo.mode
    if (sostav || rezhim) throw new ForbiddenException('Нет права менять техкарту товара')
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
