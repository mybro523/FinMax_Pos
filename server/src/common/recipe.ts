import { BadRequestException } from '@nestjs/common'
import { Prisma } from '@prisma/client'

// ── Состав товара (сырьё), версия 1.8.5 ──
// Составной товар собирается из других товаров-ингредиентов. При продаже списывается
// состав, а не остаток самого товара. units строки — сколько ШТУК ингредиента (у дробного —
// тысячных: граммов, миллилитров) нужно на ОДНУ штуку составного товара.

type Tx = Prisma.TransactionClient

export type RecipeLine = { ingredientId: string; units: number; ord: number }

const MAX_LINES = 200

// Из запроса ([{ ingredientId, units }]) — в чистые строки. Повторы одного ингредиента и
// нулевые количества отбрасываем. undefined/null — «состав не прислали» (пустой список)
export function normalizeRecipe(input: any): RecipeLine[] {
  if (input === undefined || input === null) return []
  if (!Array.isArray(input)) throw new BadRequestException('Состав: ожидался список')
  const out: RecipeLine[] = []
  const seen = new Set<string>()
  for (const raw of input.slice(0, MAX_LINES)) {
    const ingredientId = String(raw?.ingredientId || '').trim()
    const units = Math.trunc(Number(raw?.units) || 0)
    if (!ingredientId || units <= 0 || seen.has(ingredientId)) continue
    seen.add(ingredientId)
    out.push({ ingredientId, units, ord: out.length })
  }
  return out
}

// Сохранить состав товара (замена целиком). Ингредиент должен существовать, не быть самим
// товаром и не быть другим составным товаром — иначе получились бы кольца и вложенное
// списание, которое здесь намеренно не поддерживается.
export async function saveRecipe(tx: Tx, productId: string, recipe: RecipeLine[]) {
  await tx.recipeItem.deleteMany({ where: { productId } })
  // ── Режим техкарты задаётся здесь, а не приходит с окна (1.8.45) ──
  // Выбора «собирается при продаже / делается заранее» больше нет: есть техкарта —
  // значит делается заранее. Ставим сами, а не верим присланному: сайт или касса
  // прежней версии всё ещё пришлёт 'sale', и товар стал бы собираться в чеке.
  // Без техкарты — 'sale': товар без состава не должен числиться выпускаемым
  await tx.product.update({
    where: { id: productId },
    data: { recipeMode: recipe.length ? 'production' : 'sale' },
  })
  if (!recipe.length) return
  const ids = recipe.map((r) => r.ingredientId)
  if (ids.includes(productId)) throw new BadRequestException('Товар не может быть ингредиентом сам себя')
  const found = await tx.product.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, recipe: { select: { id: true }, take: 1 } },
  })
  const byId = new Map(found.map((p) => [p.id, p]))
  for (const r of recipe) {
    const ing = byId.get(r.ingredientId)
    if (!ing) throw new BadRequestException('Ингредиент не найден — обновите список товаров')
    if (ing.recipe.length) throw new BadRequestException(`«${ing.name}» сам состоит из сырья — его нельзя добавить в состав`)
  }
  await tx.recipeItem.createMany({
    data: recipe.map((r) => ({ productId, ingredientId: r.ingredientId, units: r.units, ord: r.ord })),
  })
}

// ── Состав для ПРОДАЖИ (1.8.33) ──
// Товар с техкаркой бывает двух видов. 'sale' — собирается в момент чека: своего остатка
// нет, продажа списывает ингредиенты (как было с 1.8.5). 'production' — его делают
// заранее, выпуском: сырьё ушло тогда, а на полке лежит готовый товар со своим остатком,
// и продавать его надо как обычный. Поэтому продажа, возврат и удаление чека спрашивают
// состав именно этой функцией: у выпускаемого товара она состава НЕ вернёт, иначе сырьё
// списалось бы дважды — и при выпуске, и в чеке.
export async function loadSaleRecipes(tx: Tx, productIds: string[]) {
  const map = await loadRecipes(tx, productIds)
  if (!map.size) return map
  const rows = await tx.product.findMany({ where: { id: { in: [...map.keys()] } }, select: { id: true, recipeMode: true } })
  for (const r of rows) if (r.recipeMode === 'production') map.delete(r.id)
  return map
}

// ── Товары, которые делают сами (1.8.36) ──
// Техкарта плюс признак 'production': такой товар делают заранее, и сырьё по техкарте
// списывается тогда, когда его оприходовали: приход торта и есть его выпуск. До 1.8.36
// для этого была отдельная накладная «Выпуск продукции» — владелец попросил её убрать:
// два документа на одно событие сложнее, чем один.
//
// Отдаёт состав ТОЛЬКО таких товаров: у собираемого в чеке ('sale') своего остатка нет,
// и сырьё ему списывает продажа — приход его трогать не должен
export async function loadMadeAheadRecipes(tx: Tx, productIds: string[]) {
  const map = await loadRecipes(tx, productIds)
  if (!map.size) return map
  const rows = await tx.product.findMany({ where: { id: { in: [...map.keys()] } }, select: { id: true, recipeMode: true } })
  const svoi = new Set(rows.filter((r) => r.recipeMode === 'production').map((r) => r.id))
  for (const id of [...map.keys()]) if (!svoi.has(id)) map.delete(id)
  return map
}

// Состав нескольких товаров сразу: productId -> [{ ingredientId, units }]
export async function loadRecipes(tx: Tx, productIds: string[]): Promise<Map<string, { ingredientId: string; units: number }[]>> {
  const map = new Map<string, { ingredientId: string; units: number }[]>()
  const wanted = [...new Set(productIds)]
  if (!wanted.length) return map
  const rows = await tx.recipeItem.findMany({
    where: { productId: { in: wanted } },
    orderBy: { ord: 'asc' },
    select: { productId: true, ingredientId: true, units: true },
  })
  for (const r of rows) {
    if (!map.has(r.productId)) map.set(r.productId, [])
    map.get(r.productId)!.push({ ingredientId: r.ingredientId, units: r.units })
  }
  return map
}
