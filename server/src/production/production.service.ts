import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { D } from '../common/money'
import { TX } from '../common/tx'
import { MAX_ROWS, PeriodQuery, periodFilter } from '../common/period'
import { weightedPackCost } from '../common/cost'
import { loadRecipes } from '../common/recipe'
import { addUnits, consumeUnits, expiryFrom, lockProducts, totalUnits, uppOf } from '../common/stock'
import { same, stamp } from '../common/stamps'
import { takeFromSklad, unitsText } from '../sklad/sklad.service'
import { CreateProductionDto } from './dto'

// ── Выпуск продукции (1.8.33) ──
//
// Торт испекли, кирпич отлили: сырьё по техкарте списалось, а готовый товар встал на
// остаток магазина. До этой версии товар с техкаркой существовал только одним способом —
// собирался в момент продажи и своего остатка не имел. Так удобно кофе с молоком, но не
// тортам: их пекут заранее, сырьё уходит утром, а торты лежат на витрине и считаются
// поштучно. Поэтому у товара появился признак recipeMode:
//   'sale'       — как было: собирается в чеке, своего остатка нет;
//   'production' — делается выпуском: свой остаток есть, сырьё ушло при выпуске.
// Выпускать можно только второй: у первого остатка нет, и выпуск было бы некуда класть.
//
// Откуда берётся сырьё, выбирает владелец на форме: со склада (SkladBatch) или из
// магазина (обычные партии). Просроченные партии не трогаем ни там, ни там — печь из
// просроченной муки нельзя.
//
// Себестоимость готового — сумма стоимости СНЯТЫХ партий сырья, а не «цена из карточки
// × количество»: если половину муки купили дороже, это попадёт в торт честно.
//
// Та же логика у программы для Windows без связи (desktop/src/local/ops/production.mjs)
// и у операций, которые касса присылает потом (sync.service.ts, 'production').

type Tx = Prisma.TransactionClient

export const PRODUCTION_WITH_USER = { user: { select: { id: true, name: true } } } as const

export type ProductionInput = {
  id?: string | null
  clientId?: string | null
  date?: Date
  productId: string
  units: number
  src?: string | null
  expiryDate?: string | Date | null
  note?: string | null
  // Кто изготовил (1.8.47): сотрудник из списка или имя, вписанное руками
  madeById?: string | null
  madeName?: string | null
}

// Строка документа: что именно списали и почём (цена — за упаковку ингредиента)
type Line = { productId: string; name: string; units: number; cost: number }

type Ing = { id: string; name: string; unit: string | null; unitsPerPack: number | null; cost: Prisma.Decimal }

// Повтор: тот же выпуск уже записан (clientId с кассы или с сайта, id с кассы)
async function already(tx: Tx, id?: string | null, clientId?: string | null) {
  if (clientId) {
    const p = await tx.production.findUnique({ where: { clientId }, include: PRODUCTION_WITH_USER })
    if (p) return p
  }
  if (id) {
    const p = await tx.production.findUnique({ where: { id }, include: PRODUCTION_WITH_USER })
    if (p) return p
  }
  return null
}

// Сколько годного сырья лежит там, откуда выпуск берёт
async function haveUnits(tx: Tx, ing: Ing, src: string): Promise<number> {
  if (src === 'sklad') {
    const rows = await tx.skladBatch.findMany({ where: { productId: ing.id }, select: { units: true, expiryDate: true } })
    const now = Date.now()
    return rows.reduce((s, r) => s + (r.expiryDate && r.expiryDate.getTime() < now ? 0 : Math.max(0, r.units)), 0)
  }
  const p = await tx.product.findUnique({ where: { id: ing.id }, select: { stock: true, looseUnits: true, unitsPerPack: true, expiredUnits: true } })
  return p ? Math.max(0, totalUnits(p) - Math.max(0, p.expiredUnits || 0)) : 0
}

// Где искали сырьё. 'shop' — рабочий запас, тот самый раздел «Сырьё» в меню: с 1.8.43
// приход своего товара берёт сырьё оттуда, и говорить «в магазине» значило бы посылать
// владельца не на тот экран
export const GDE = (src: string) => (src === 'sklad' ? 'на складе сырья' : 'в «Сырье»')
// Куда идти за недостающим. Со склада сырья переносят в «Сырьё» руками — так владелец
// видит, сколько запаса ушло в работу (решение 19.12.2026)
export const KUDA_IDTI = 'Перенесите недостающее со склада сырья в «Сырьё».'

// ── Выпуск ──
// tolerant — операция, которая УЖЕ случилась на кассе без связи: торты испекли и, может
// быть, продали. Отказать задним числом нельзя — берём сколько есть, а нехватку сырья
// считаем по нынешней закупочной: она попадёт в себестоимость и в отчёты
export async function proizvestiIn(tx: Tx, input: ProductionInput, userId: string | null, opts: { tolerant?: boolean } = {}) {
  const dup = await already(tx, input.id, input.clientId)
  if (dup) return dup

  // ── Кто изготовил (1.8.47) ──
  // Выпуск записывается на выбранного сотрудника, а не на того, кто оформил документ:
  // торт пёк пекарь, приход провёл кассир — бонус за штуку должен достаться пекарю.
  // Сотрудника могли удалить, пока касса была без связи: тогда выпуск остаётся за тем,
  // кто его провёл, а имя сохраняем подписью, чтобы след не потерялся
  const vybran = String(input.madeById || '').trim()
  const madeBy = vybran ? await tx.user.findUnique({ where: { id: vybran }, select: { id: true } }) : null
  const madeName = String(input.madeName || '').trim().slice(0, 120)

  const units = Math.trunc(Number(input.units) || 0)
  if (units <= 0) throw new BadRequestException('Укажите, сколько выпустить')
  const src = input.src === 'shop' ? 'shop' : 'sklad'

  const product = await tx.product.findUnique({ where: { id: input.productId } })
  if (!product) throw new NotFoundException('Товар не найден')

  const recipes = await loadRecipes(tx, [product.id])
  const recipe = recipes.get(product.id) || []
  if (!recipe.length) throw new BadRequestException(`У «${product.name}» нет техкарты — заполните её в карточке товара`)
  if (product.recipeMode !== 'production') {
    throw new BadRequestException(
      `«${product.name}» собирается при продаже — выпускать его не нужно. Чтобы делать заранее, переключите техкарту на «делается выпуском»`,
    )
  }

  // Замок — на готовый товар и на всё сырьё сразу: иначе продажа того же сырья
  // в эту же секунду записала бы свой остаток поверх нашего
  const ingredientIds = recipe.map((r) => r.ingredientId)
  await lockProducts(tx, [product.id, ...ingredientIds])

  const rows = await tx.product.findMany({
    where: { id: { in: ingredientIds } },
    select: { id: true, name: true, unit: true, unitsPerPack: true, cost: true },
  })
  const byId = new Map(rows.map((p) => [p.id, p as Ing]))

  // ── Хватит ли сырья ──
  // Отказываем ДО того, как хоть что-то списали, и говорим, чего не хватает и на
  // сколько штук хватит: «муки нужно 2 кг, есть 1,4 кг · хватит на 6 шт»
  if (!opts.tolerant) {
    const malo: string[] = []
    let mozhno = Infinity
    for (const r of recipe) {
      const ing = byId.get(r.ingredientId)
      if (!ing) throw new BadRequestException('Ингредиент техкарты не найден — проверьте состав товара')
      const need = r.units * units
      const have = await haveUnits(tx, ing, src)
      mozhno = Math.min(mozhno, Math.floor(have / r.units))
      if (have < need) malo.push(`${ing.name}: нужно ${unitsText(need, ing)}, есть ${unitsText(have, ing)}`)
    }
    if (malo.length) {
      const hvatit = Number.isFinite(mozhno) ? Math.max(0, mozhno) : 0
      throw new BadRequestException(
        `Не хватает сырья ${GDE(src)} на ${unitsText(units, product)}.\n${malo.join('\n')}\nХватит на ${unitsText(hvatit, product)}` +
          (src === 'shop' ? `\n${KUDA_IDTI}` : ''),
      )
    }
  }

  // ── Списываем сырьё и считаем, во что обошлась партия ──
  const lines: Line[] = []
  let sebes = D(0)
  for (const r of recipe) {
    const ing = byId.get(r.ingredientId)
    if (!ing) throw new BadRequestException('Ингредиент техкарты не найден — проверьте состав товара')
    const need = r.units * units
    const upp = uppOf(ing)
    // Партии сырья, из которых взяли: у каждой своя цена — её и ставим в строку
    const chunks: { units: number; cost: Prisma.Decimal }[] = []
    if (src === 'sklad') {
      const { taken, short } = await takeFromSklad(tx, ing, need, { tolerant: opts.tolerant, skipExpired: true })
      for (const t of taken) chunks.push({ units: t.units, cost: D(t.cost) })
      if (short > 0) chunks.push({ units: short, cost: D(ing.cost) })
    } else {
      const taken = await consumeUnits(tx, ing.id, need, ing.name, { skipExpired: true })
      for (const t of taken) chunks.push({ units: t.units, cost: D(t.cost) })
    }
    for (const c of chunks) {
      sebes = sebes.plus(c.cost.times(c.units).dividedBy(upp))
      lines.push({ productId: ing.id, name: ing.name, units: c.units, cost: Number(c.cost.toDecimalPlaces(2)) })
    }
  }
  sebes = sebes.toDecimalPlaces(2)

  // ── Готовое — на полку ──
  // Цена партии хранится ЗА УПАКОВКУ, как у прихода: себестоимость штуки × штук в упаковке
  const uppOut = uppOf(product)
  const packCost = sebes.dividedBy(units).times(uppOut).toDecimalPlaces(2)
  const at = input.date ?? new Date()
  const exp = input.expiryDate ? expiryFrom(input.expiryDate as any) : null
  if (exp && Number.isNaN(exp.getTime())) throw new BadRequestException('Срок годности: неверная дата')

  // Средняя закупочная готового — как у прихода: от остатка ДО выпуска
  const weighted = weightedPackCost({
    stock: product.stock,
    looseUnits: product.looseUnits,
    unitsPerPack: product.unitsPerPack,
    cost: product.cost,
    addPacks: Number(D(units).dividedBy(uppOut)),
    addValue: sebes,
  }).toDecimalPlaces(2)
  if (!same(product.cost, weighted)) {
    await tx.product.update({ where: { id: product.id }, data: { cost: weighted } })
    await stamp(tx, 'Product', product.id, ['cost'], at)
  }
  await addUnits(tx, product.id, units, packCost, exp, null, 'Выпуск продукции')

  return tx.production.create({
    data: {
      ...(input.id ? { id: input.id } : {}),
      clientId: input.clientId ?? null,
      date: input.date ?? new Date(),
      userId: madeBy?.id ?? userId ?? null,
      madeName: madeBy ? '' : madeName,
      productId: product.id,
      name: product.name,
      units,
      src,
      cost: sebes,
      note: (input.note || '').trim().slice(0, 500),
      expiryDate: exp,
      items: lines as unknown as Prisma.InputJsonValue,
    },
    include: PRODUCTION_WITH_USER,
  })
}

// ── Отмена выпуска ──
// Документ удаляется начисто, как ошибочный чек (1.8.26): готовое снимается с остатка,
// сырьё возвращается туда, откуда его брали, теми же партиями — с их ценой и сроком.
// Готового уже нет на полке (успели продать) — отказываем: иначе остаток ушёл бы в минус
export async function otmenitVypuskIn(tx: Tx, id: string) {
  const doc = await tx.production.findUnique({ where: { id } })
  if (!doc) throw new NotFoundException('Выпуск не найден')
  const lines = (Array.isArray(doc.items) ? doc.items : []) as unknown as Line[]
  const ids = [doc.productId, ...lines.map((l) => l.productId)].filter(Boolean) as string[]
  await lockProducts(tx, ids)

  if (doc.productId) {
    const product = await tx.product.findUnique({ where: { id: doc.productId } })
    if (product) {
      const est = totalUnits(product)
      if (est < doc.units) {
        throw new BadRequestException(
          `Выпущенного уже нет на полке: было ${unitsText(doc.units, product)}, осталось ${unitsText(est, product)}. Отменить выпуск нельзя — спишите или оформите возврат`,
        )
      }
      await consumeUnits(tx, product.id, doc.units, product.name)
    }
  }

  // Сырьё — обратно теми же партиями
  for (const l of lines) {
    const ing = await tx.product.findUnique({ where: { id: l.productId }, select: { id: true } })
    if (!ing) continue
    if (doc.src === 'sklad') {
      await tx.skladBatch.create({ data: { productId: l.productId, units: l.units, cost: D(l.cost), expiryDate: null } })
    } else {
      await addUnits(tx, l.productId, l.units, D(l.cost), null, null, 'Отмена выпуска')
    }
  }

  await tx.production.delete({ where: { id } })
  return { ok: true, id }
}

@Injectable()
export class ProductionService {
  constructor(private prisma: PrismaService) {}

  findAll(q: PeriodQuery = {}) {
    return this.prisma.production.findMany({
      where: periodFilter(q, 180),
      include: PRODUCTION_WITH_USER,
      orderBy: { date: 'desc' },
      take: MAX_ROWS,
    })
  }

  // ── Кто может быть изготовителем (1.8.47) ──
  // Только имена: список нужен кассиру и пекарю, чтобы указать, кто пёк, а оклады,
  // бонусы и телефоны сотрудников им видеть незачем — для этого есть «Сотрудники»
  makers() {
    // Порядок — по тому имени, которое человек увидит в списке: у кого полного имени нет,
    // тот стоит по логину, а не первым (пустое поле сортируется раньше любых букв)
    const poImeni = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' })
    return this.prisma.user
      .findMany({ where: { active: true }, select: { id: true, name: true, fullName: true } })
      .then((rows) =>
        rows
          .map((u) => ({ id: u.id, name: u.name, fullName: u.fullName || '' }))
          .sort((a, b) => poImeni.compare(a.fullName || a.name, b.fullName || b.name)),
      )
  }

  create(dto: CreateProductionDto, userId?: string) {
    const input: ProductionInput = {
      id: dto.id,
      clientId: dto.clientId,
      date: dto.date ? new Date(dto.date) : undefined,
      productId: dto.productId,
      units: dto.units,
      src: dto.src,
      expiryDate: dto.expiryDate || null,
      note: dto.note,
      madeById: dto.madeById,
      madeName: dto.madeByName,
    }
    return this.prisma.$transaction((tx) => proizvestiIn(tx, input, userId ?? null), TX)
  }

  remove(id: string) {
    return this.prisma.$transaction((tx) => otmenitVypuskIn(tx, id), TX)
  }
}
