import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { recountClosedShift } from '../shifts/totals'
import { grossOf, ownPiece } from '../common/piece'
import { D } from '../common/money'
import { addUnits, consumeUnits, lockProducts } from '../common/stock'
import { loadSaleRecipes } from '../common/recipe'
import { TX } from '../common/tx'
import { periodFilter, PeriodQuery, MAX_ROWS } from '../common/period'
import { CheckoutDto } from './dto'
import { WEB_SHIFT } from '../shifts/shifts.service'
import { NO_SHIFT_SALE } from '../shifts/till'

// ── Сообщения про доллар (1.8.37) ──
// Одни и те же слова на сайте, в кассе и в обмене: кассир видит одно и то же, где бы ни пробил чек
export const NUZHEN_KURS = 'В чеке есть товар по доллару — укажите курс'
export const DOLG_TOLKO_SOMONI = 'Долларовую часть в долг не берут — за неё надо заплатить'

// Товар продаётся по доллару — если у карточки есть долларовая цена и она больше нуля.
// Ноль — это «цены нет»: иначе товар ушёл бы с кассы за 0 долларов
export const vUsdTovar = (p: { priceUsd: Prisma.Decimal | null }) => p.priceUsd !== null && D(p.priceUsd).gt(0)

@Injectable()
export class SalesService {
  constructor(private prisma: PrismaService) {}

  // История продаж. Без параметров касса берёт только свежие продажи (быстрый опрос),
  // а отчёты запрашивают конкретный период — и получают ВСЕ продажи за него,
  // без прежнего «потолка» в 1000 записей, из-за которого старые чеки пропадали.
  findAll(q: PeriodQuery = {}) {
    return this.prisma.sale.findMany({
      where: periodFilter(q, 60),
      include: { items: true, customer: true, user: { select: { id: true, name: true } } },
      orderBy: { date: 'desc' },
      take: MAX_ROWS,
    })
  }

  private readonly saleInclude = {
    items: true,
    customer: true,
    user: { select: { id: true, name: true } },
  }

  async checkout(dto: CheckoutDto, userId?: string) {
    const { items, payment, customerId, clientId } = dto
    // ── Долларовая часть чека (1.8.37) ──
    // Курс нужен только если в чеке есть долларовый товар — проверяем ниже, когда товары уже прочитаны
    const rate = D(dto.rate ?? 0)
    if (payment === 'debt' && !customerId) {
      throw new BadRequestException('Для продажи в долг укажите клиента')
    }
    // Перевод без сервиса не сверить с выпиской — а ради сверки сервис и спрашивают
    const payVia = payment === 'transfer' ? (dto.payVia || '').trim() : ''
    if (payment === 'transfer' && !payVia) throw new BadRequestException('Укажите сервис перевода')

    // Касса могла повторить запрос из-за обрыва связи, хотя чек уже записан.
    // Возвращаем существующую продажу, чтобы не списать товар и деньги дважды.
    if (clientId) {
      const already = await this.prisma.sale.findUnique({
        where: { clientId },
        include: this.saleInclude,
      })
      if (already) return already
    }

    // Нормализуем позиции: qty — упаковки, pieces — штуки из вскрытой упаковки
    const lines = items.map((it) => ({
      productId: it.productId,
      qty: Math.max(0, Math.trunc(it.qty || 0)),
      pieces: Math.max(0, Math.trunc(it.pieces || 0)),
      discount: it.discount || 0,
    }))
    for (const l of lines) {
      if (l.qty + l.pieces <= 0) throw new BadRequestException('Укажите количество (упаковки или штуки)')
    }

    return this.prisma.$transaction(async (tx) => {
      const ids = [...new Set(lines.map((l) => l.productId))]

      // Состав (1.8.5): у составного товара своего остатка нет — при продаже списываются его
      // ингредиенты. Поэтому и ингредиенты нужно заблокировать и прочитать вместе с товарами
      const recipes = await loadSaleRecipes(tx, ids)
      const ingredientIds = [...new Set([...recipes.values()].flat().map((r) => r.ingredientId))]
      const allIds = [...new Set([...ids, ...ingredientIds])]

      // Блокируем строки товаров (единый порядок по id) — защита от гонок/перепродажи.
      // Замок общий со всеми, кто двигает остаток (см. lockProducts): он не заставляет
      // ждать тех, кто на товар только ссылается. С прежним «полным» замком продажа и
      // создание листа пересчёта по тем же товарам могли запереть друг друга
      await lockProducts(tx, allIds)

      const products = await tx.product.findMany({ where: { id: { in: allIds } } })
      const byId = new Map(products.map((p) => [p.id, p]))
      for (const l of lines) {
        if (!byId.has(l.productId)) throw new BadRequestException('Товар не найден')
      }

      // Суммарное число ШТУК по каждому товару (упаковки переводим в штуки)
      const unitsById = new Map<string, number>()
      for (const l of lines) {
        const p = byId.get(l.productId)!
        const upp = Math.max(1, p.unitsPerPack || 1)
        unitsById.set(l.productId, (unitsById.get(l.productId) || 0) + l.qty * upp + l.pieces)
      }

      // Позиции чека + суммы. Упаковки — по цене упаковки, отдельные штуки — по своей цене
      // штуки, если её задали, иначе цена упаковки / штук в упаковке (common/piece.ts)
      let total = D(0)
      // Долларовые строки считаются своим итогом, в долларах: складывать с сомони нельзя.
      // Себестоимость у них всё равно в сомони (товар куплен за сомони) — в доллары её
      // переводим по курсу чека, чтобы долларовая прибыль считалась в долларах
      let totalUsd = D(0)
      let costUsd = D(0)
      // Себестоимость сомониевой части — к сомониевой прибыли, долларовой — к долларовой
      let costTjs = D(0)
      const usdLines = lines.filter((l) => vUsdTovar(byId.get(l.productId)!))
      if (usdLines.length && !rate.gt(0)) throw new BadRequestException(NUZHEN_KURS)
      // Себестоимость ОДНОЙ штуки составного товара — сумма стоимости его ингредиентов
      // (цена ингредиента за штуку × сколько его в составе). У обычного товара — как прежде
      const comp = (pid: string) => recipes.get(pid)
      const compositeUnitCost = (recipe: { ingredientId: string; units: number }[]) =>
        recipe.reduce((s, r) => {
          const ing = byId.get(r.ingredientId)
          if (!ing) return s
          return s.plus(D(ing.cost).dividedBy(Math.max(1, ing.unitsPerPack || 1)).times(r.units))
        }, D(0))

      const saleItems = lines.map((l) => {
        const p = byId.get(l.productId)!
        const upp = Math.max(1, p.unitsPerPack || 1)
        const units = l.qty * upp + l.pieces
        const own = ownPiece(p)
        const recipe = comp(p.id)
        const unitCost = recipe ? compositeUnitCost(recipe) : D(p.cost).dividedBy(upp)
        // Товар по доллару (1.8.37): цена и скидка у него в долларах, своей цены штуки нет —
        // штука стоит доллар за упаковку / штук в упаковке.
        // Единица — обязательно: своя цена дробного товара — за килограмм (common/piece.ts)
        const vUsd = vUsdTovar(p)
        const gross = vUsd
          ? grossOf({ qty: l.qty, pieces: l.pieces, price: p.priceUsd!, piecePrice: null, unitsPerPack: upp, unit: p.unit })
          : grossOf({ qty: l.qty, pieces: l.pieces, price: p.price, piecePrice: own, unitsPerPack: upp, unit: p.unit })
        const discount = Prisma.Decimal.min(Prisma.Decimal.max(0, D(l.discount)), gross)
        if (vUsd) {
          totalUsd = totalUsd.plus(gross.minus(discount))
          costUsd = costUsd.plus(unitCost.times(units).dividedBy(rate))
        } else {
          total = total.plus(gross.minus(discount))
          costTjs = costTjs.plus(unitCost.times(units))
        }
        return {
          currency: vUsd ? 'usd' : '',
          productId: p.id,
          name: p.name,
          qty: l.qty,
          pieces: l.pieces,
          unitsPerPack: upp,
          price: vUsd ? p.priceUsd! : p.price,
          // Цена штуки, по которой продали, — снимком: возврат и отчёты считают по ней
          piecePrice: vUsd ? null : own,
          // И единица — снимком: по ней читается своя цена (у дробного она за килограмм)
          unit: p.unit,
          // Себестоимость за упаковку снимком: у составного — из ингредиентов, иначе из карточки
          cost: recipe ? unitCost.times(upp).toDecimalPlaces(2) : p.cost,
          discount,
        }
      })

      // Списываем по партиям: первой уходит ГОДНАЯ партия с ближайшим сроком (FEFO),
      // поэтому просрочка не залёживается, а кассиру ничего выбирать не нужно.
      // Просроченные партии продажа не трогает: раньше они уходили покупателю
      // первыми — именно у них срок ближе всех.
      //
      // У составного товара (1.8.5) своего остатка нет — вместо него списываются
      // ингредиенты: сколько нужно на одну штуку × сколько штук продали.
      const ingredientNeeds = new Map<string, number>()
      for (const [pid, unitsNeeded] of unitsById) {
        const recipe = recipes.get(pid)
        if (recipe) {
          for (const r of recipe) ingredientNeeds.set(r.ingredientId, (ingredientNeeds.get(r.ingredientId) || 0) + r.units * unitsNeeded)
          continue
        }
        const p = byId.get(pid)!
        await consumeUnits(tx, pid, unitsNeeded, p.name, { skipExpired: true })
      }
      for (const [ingId, need] of ingredientNeeds) {
        const ing = byId.get(ingId)
        await consumeUnits(tx, ingId, need, ing?.name || 'ингредиент', { skipExpired: true })
      }

      // Долг клиента — атомарный инкремент на точной Decimal-колонке
      // Весь чек в долларах, а платят в долг — в долг записать было бы нечего: долги ведутся в сомони
      if (payment === 'debt' && totalUsd.gt(0) && total.lte(0)) throw new BadRequestException(DOLG_TOLKO_SOMONI)
      if (payment === 'debt' && customerId) {
        const c = await tx.customer.findUnique({ where: { id: customerId }, select: { id: true } })
        if (!c) throw new NotFoundException('Клиент не найден')
        await tx.customer.update({ where: { id: customerId }, data: { debt: { increment: total } } })
      }

      // Привязка чека к открытой смене (для Z-отчёта). Смена — та, что открыта на
      // сайте: у касс, работающих без интернета, свои смены и свои чеки.
      // Смены нет — продажи нет: каждый чек обязан войти в отчёт смены
      const openShift = await tx.shift.findFirst({ where: WEB_SHIFT, select: { id: true } })
      if (!openShift) throw new BadRequestException(NO_SHIFT_SALE)

      return tx.sale.create({
        data: {
          clientId: clientId ?? null,
          total,
          cost: costTjs,
          profit: total.minus(costTjs),
          // Долларовая часть — своими суммами, в долларах (1.8.37)
          totalUsd,
          costUsd: costUsd.toDecimalPlaces(2),
          profitUsd: totalUsd.minus(costUsd).toDecimalPlaces(2),
          rate: totalUsd.gt(0) ? rate : null,
          paymentUsd: totalUsd.gt(0) ? dto.paymentUsd || 'cash' : null,
          payment,
          payVia: payVia || null,
          customerId: payment === 'debt' ? customerId : null,
          shiftId: openShift?.id ?? null,
          userId: userId ?? null,
          items: { create: saleItems },
        },
        include: this.saleInclude,
      })
    }, TX).catch(async (e) => {
      // Два повтора пришли одновременно: один успел создать чек — отдаём его,
      // вместо ошибки о нарушении уникальности
      if (clientId && e?.code === 'P2002') {
        const existing = await this.prisma.sale.findUnique({ where: { clientId }, include: this.saleInclude })
        if (existing) return existing
      }
      throw e
    })
  }

  // ── Удаление чека (1.8.26) ──
  //
  // Ошибочный чек владелец убирает из истории активности. Это НЕ возврат: следов не
  // остаётся вовсе, поэтому откатывается всё, что продажа сделала:
  //   • товар возвращается на склад. Какую именно партию продали, в чеке не записано —
  //     поэтому он кладётся новой партией по себестоимости из чека, ровно так же, как это
  //     делает возврат покупателя (другого способа нет, и он давно проверен);
  //   • у составного товара своего остатка нет: продажа списала ингредиенты — их и возвращаем;
  //   • продажа в долг подняла долг покупателя — снимаем обратно;
  //   • суммы смены складываются из чеков на лету, поэтому Z-отчёт сходится сам, как
  //     только чек исчез.
  //
  // Чек, по которому уже оформляли возврат, не удаляем: возврат остался бы висеть сам по
  // себе и деньги разошлись бы. Сначала удаляют возврат.
  //
  // Фискальный чек, уже ушедший в налоговую, здесь не отменяется — программа в ОФД ничего
  // не шлёт. Это решение владельца сервиса, принятое осознанно.
  async remove(id: string) {
    return this.prisma.$transaction(async (tx) => {
      const sale = await tx.sale.findUnique({ where: { id }, include: { items: true } })
      if (!sale) throw new NotFoundException('Чек не найден')
      const vozvrat = await tx.saleReturn.findFirst({ where: { saleId: id }, select: { id: true } })
      if (vozvrat) {
        throw new BadRequestException('По этому чеку оформлен возврат — сначала удалите возврат, иначе он останется сам по себе')
      }

      // Сколько штук какого товара ушло по чеку и по какой себестоимости
      const unitsById = new Map<string, number>()
      const costById = new Map<string, Prisma.Decimal>()
      for (const it of sale.items) {
        if (!it.productId) continue
        const upp = Math.max(1, it.unitsPerPack || 1)
        unitsById.set(it.productId, (unitsById.get(it.productId) || 0) + it.qty * upp + it.pieces)
        if (!costById.has(it.productId)) costById.set(it.productId, D(it.cost))
      }

      const recipes = await loadSaleRecipes(tx, [...unitsById.keys()])
      const vernut = new Map<string, number>()
      for (const [pid, units] of unitsById) {
        const recipe = recipes.get(pid)
        if (recipe) {
          for (const r of recipe) vernut.set(r.ingredientId, (vernut.get(r.ingredientId) || 0) + r.units * units)
          continue
        }
        vernut.set(pid, (vernut.get(pid) || 0) + units)
      }

      for (const [pid, units] of vernut) {
        if (units <= 0) continue
        let cost = costById.get(pid)
        if (!cost) {
          // Ингредиент составного: его себестоимости в чеке нет — берём нынешнюю из карточки
          const p = await tx.product.findUnique({ where: { id: pid }, select: { cost: true } })
          cost = D(p?.cost ?? 0)
        }
        await addUnits(tx, pid, units, cost, null, null, 'Удаление чека')
      }

      if (sale.payment === 'debt' && sale.customerId) {
        await tx.customer.update({ where: { id: sale.customerId }, data: { debt: { decrement: sale.total } } })
        // Долг уже успели погасить — в минус покупателя не уводим
        await tx.customer.updateMany({ where: { id: sale.customerId, debt: { lt: 0 } }, data: { debt: 0 } })
      }

      // Расхождения по этому чеку — тоже след: убираем вместе с ним
      await tx.discrepancy.deleteMany({ where: { docId: id } })
      await tx.sale.delete({ where: { id } })
      // Смена уже закрыта — её итоги записаны с этим чеком. Пересчитываем, иначе отчёты
      // показывали бы выручку, которой больше нет (1.8.34)
      await recountClosedShift(tx, sale.shiftId)
      return { ok: true, id }
    }, TX)
  }
}
