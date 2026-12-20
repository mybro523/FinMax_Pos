import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common'
import { UsersService } from './users.service'
import { Perm, CurrentUser } from '../auth/decorators'
import { CreateUserDto, UpdateUserDto } from './dto'

// ── Сотрудники магазина ──
// До 1.8.48 раздел был «только владелец». Теперь это права «Сотрудники: просмотр» и
// «Сотрудники: завести, изменить, уволить» — владелец может доверить кадры заведующему.
// Чтобы через кадры нельзя было поднять себя до владельца, служба (users.service) не даёт
// никому, кроме владельца: трогать владельца, назначать роль «Владелец» и выдавать роль
// с правами, которых нет у него самого. Оклады видит и правит тот, у кого есть
// «Сотрудники: оклад, бонусы и начисленное»
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @Perm('team.view')
  findAll(@CurrentUser() u: any) {
    return this.users.findAll(u.pharmacyId, u)
  }

  @Post()
  @Perm('team.edit')
  create(@Body() dto: CreateUserDto, @CurrentUser() u: any) {
    return this.users.create(dto, u.pharmacyId, u)
  }

  @Patch(':id')
  @Perm('team.edit')
  update(@Param('id') id: string, @Body() dto: UpdateUserDto, @CurrentUser() u: any) {
    return this.users.update(id, dto, u.sub, u.pharmacyId, u)
  }

  @Delete(':id')
  @Perm('team.edit')
  remove(@Param('id') id: string, @CurrentUser() u: any) {
    return this.users.remove(id, u.sub, u.pharmacyId)
  }
}
