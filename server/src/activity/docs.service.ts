import { BadRequestException, Injectable, NotFoundException, Type } from '@nestjs/common'
import { ModuleRef } from '@nestjs/core'
import { PrismaService } from '../prisma/prisma.service'
import { ActivityService } from './activity.service'
import { SalesService } from '../sales/sales.service'
import { ReturnsService } from '../returns/returns.service'
import { ArrivalsService } from '../arrivals/arrivals.service'
import { ExpensesService } from '../expenses/expenses.service'
import { IncomesService } from '../incomes/incomes.service'
import { CashService } from '../shifts/cash.service'
import { SuppliersService } from '../suppliers/suppliers.service'
import { SupplierReturnsService } from '../supplier-returns/supplier-returns.service'
import { InventoryService } from '../inventory/inventory.service'
import { ProductionService } from '../production/production.service'
import { WriteOffsService } from '../writeoffs/writeoffs.service'
import { SkladService } from '../sklad/sklad.service'
import { CustomersService } from '../customers/customers.service'

// ── Удаление документа по разделу журнала (1.8.34) ──
//
// В истории активности владелец видит все разделы сразу, а удаление у каждого своё:
// чек возвращает товар на полку, расход — деньги в кассу, приход снимает остаток и долг
// поставщику. Эта логика уже написана в самих разделах, и переписывать её здесь нельзя:
// вторая копия рано или поздно разойдётся с первой, и тогда цифры перестанут сходиться.
//
// Поэтому здесь только одно — выбор раздела, которому передать удаление. Разделы берутся
// через ModuleRef, а не импортом модулей: журнал общий (@Global) и его тянут к себе почти
// все, так что обратная связь модулей замкнула бы кольцо.
@Injectable()
export class DocsService {
  constructor(
    private prisma: PrismaService,
    private activity: ActivityService,
    private moduleRef: ModuleRef,
  ) {}

  private svc<T>(type: Type<T>): T {
    return this.moduleRef.get(type, { strict: false })
  }

  // Умеем ли удалять документы этого раздела
  static readonly SECTIONS = new Set([
    'sale',
    'return',
    'arrival',
    'expense',
    'income',
    'cashmove',
    'supplierpayment',
    'supplierreturn',
    'inventory',
    'production',
    'writeoff',
    'sklad',
    'debtpay',
    'shift',
  ])

  async deleteDoc(section: string, id: string): Promise<{ ok: true; id: string }> {
    switch (section) {
      case 'sale':
        await this.svc(SalesService).remove(id)
        break
      case 'return':
        await this.svc(ReturnsService).remove(id)
        break
      case 'arrival':
        await this.svc(ArrivalsService).remove(id)
        break
      case 'expense':
        // force: как у денег в кассе — владелец убирает ошибку задним числом, закрытая
        // смена не помеха, её итоги пересчитаются следом (1.8.41)
        await this.svc(ExpensesService).remove(id, { force: true })
        break
      case 'income':
        await this.svc(IncomesService).remove(id)
        break
      case 'cashmove':
        // force: владелец убирает ошибку задним числом — закрытая смена не помеха,
        // её итоги пересчитаются следом
        await this.svc(CashService).remove(id, true)
        break
      case 'supplierpayment':
        await this.svc(SuppliersService).removePayment(id, true)
        break
      case 'supplierreturn':
        await this.svc(SupplierReturnsService).remove(id, true)
        break
      case 'inventory':
        await this.svc(InventoryService).remove(id)
        break
      case 'production':
        await this.svc(ProductionService).remove(id)
        break
      case 'writeoff':
        await this.svc(WriteOffsService).remove(id)
        break
      case 'sklad':
        await this.svc(SkladService).removeMove(id)
        break
      case 'debtpay':
        await this.svc(CustomersService).removePayment(id)
        break
      case 'shift':
        await this.removeShift(id)
        break
      default:
        throw new BadRequestException('Этот раздел удалять нельзя')
    }
    // Документа больше нет — и следов о нём в журнале тоже (владелец просил именно так)
    await this.activity.dropDoc(id)
    return { ok: true, id }
  }

  // ── Удаление смены со всем, что в ней лежит (1.8.34) ──
  //
  // Владелец выбрал именно такое поведение: смена уходит вместе с чеками. Каждый документ
  // удаляется своим разделом — значит, товар вернётся на полку, деньги в кассу, долги на
  // место. Порядок важен: возврат ссылается на чек, поэтому возвраты уходят первыми, иначе
  // чек откажется удаляться («по нему оформлен возврат»).
  //
  // Удаление идёт по одному документу за раз, каждый — своей транзакцией. Это не одна
  // общая сделка: если на середине случится отказ (например, перенесённый товар уже
  // продан), часть документов уже уйдёт, а смена останется. Так честнее, чем держать
  // огромную транзакцию на весь день работы: повторное удаление доведёт начатое до конца.
  async removeShift(id: string) {
    const shift = await this.prisma.shift.findUnique({ where: { id } })
    if (!shift) throw new NotFoundException('Смена не найдена')

    const sales = await this.prisma.sale.findMany({ where: { shiftId: id }, select: { id: true } })
    const saleIds = sales.map((s) => s.id)
    // Возвраты этой смены и возвраты по её чекам, оформленные в другой смене
    const returns = await this.prisma.saleReturn.findMany({
      where: { OR: [{ shiftId: id }, ...(saleIds.length ? [{ saleId: { in: saleIds } }] : [])] },
      select: { id: true },
    })
    for (const r of returns) await this.deleteDoc('return', r.id)
    for (const s of sales) await this.deleteDoc('sale', s.id)

    const expenses = await this.prisma.expense.findMany({ where: { shiftId: id }, select: { id: true } })
    for (const e of expenses) await this.deleteDoc('expense', e.id)

    const moves = await this.prisma.cashMove.findMany({ where: { shiftId: id }, select: { id: true } })
    for (const m of moves) await this.deleteDoc('cashmove', m.id)

    const debts = await this.prisma.debtPayment.findMany({ where: { shiftId: id }, select: { id: true } })
    for (const d of debts) await this.deleteDoc('debtpay', d.id)

    const payments = await this.prisma.supplierPayment.findMany({ where: { shiftId: id }, select: { id: true } })
    for (const p of payments) await this.deleteDoc('supplierpayment', p.id)

    const supplierReturns = await this.prisma.supplierReturn.findMany({ where: { shiftId: id }, select: { id: true } })
    for (const r of supplierReturns) await this.deleteDoc('supplierreturn', r.id)

    await this.prisma.shift.delete({ where: { id } })
    return { ok: true as const, id }
  }

  // Что лежит в смене — чтобы владелец увидел цену нажатия ДО удаления
  async shiftContents(id: string) {
    const [sales, returns, expenses, moves, debts, payments] = await Promise.all([
      this.prisma.sale.aggregate({ where: { shiftId: id }, _count: { _all: true }, _sum: { total: true } }),
      this.prisma.saleReturn.count({ where: { shiftId: id } }),
      this.prisma.expense.count({ where: { shiftId: id } }),
      this.prisma.cashMove.count({ where: { shiftId: id } }),
      this.prisma.debtPayment.count({ where: { shiftId: id } }),
      this.prisma.supplierPayment.count({ where: { shiftId: id } }),
    ])
    return {
      sales: sales._count._all,
      salesTotal: Number(sales._sum.total ?? 0),
      returns,
      expenses,
      cashMoves: moves,
      debtPayments: debts,
      supplierPayments: payments,
    }
  }
}
