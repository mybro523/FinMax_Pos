import { Controller, Delete, Get, Param, Query } from '@nestjs/common'
import { CustomersService } from './customers.service'
import { PeriodQuery } from '../common/period'
import { Perm } from '../auth/decorators'

// Отдельный ресурс истории погашений: GET /api/payments
@Controller('payments')
export class PaymentsController {
  constructor(private readonly customers: CustomersService) {}

  @Get()
  findAll(@Query() q: PeriodQuery) {
    return this.customers.listPayments(q)
  }

  // Ошибочное погашение убирают из истории активности (1.8.34): долг возвращается,
  // смена пересчитывается. Право то же, что и на само погашение
  @Delete(':id')
  @Perm('debts.pay')
  remove(@Param('id') id: string) {
    return this.customers.removePayment(id)
  }
}
