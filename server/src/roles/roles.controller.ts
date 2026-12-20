import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common'
import { RolesService } from './roles.service'
import { CurrentUser, Perm } from '../auth/decorators'
import { CreateRoleDto, UpdateRoleDto } from './dto'

// ── Роли и права ──
// До 1.8.48 — только владелец. Теперь это права «Роли и права: просмотр» и «…менять
// права»; выдать себе лишнее через них нельзя: служба (roles.service) не позволяет
// никому, кроме владельца, положить в роль право, которого нет у него самого
@Controller('roles')
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get()
  @Perm('roles.view')
  list(@CurrentUser() u: any) {
    return this.roles.list(u.pharmacyId)
  }

  @Post()
  @Perm('roles.edit')
  create(@Body() dto: CreateRoleDto, @CurrentUser() u: any) {
    return this.roles.create(u.pharmacyId, dto, u)
  }

  @Patch(':id')
  @Perm('roles.edit')
  update(@Param('id') id: string, @Body() dto: UpdateRoleDto, @CurrentUser() u: any) {
    return this.roles.update(u.pharmacyId, id, dto, u)
  }

  @Delete(':id')
  @Perm('roles.edit')
  remove(@Param('id') id: string, @CurrentUser() u: any) {
    return this.roles.remove(u.pharmacyId, id)
  }
}
