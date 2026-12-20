// ── Состав товара (сырьё), версия 1.8.5 ──
// Составной товар (торт, кирпич) собирается из других товаров-ингредиентов. При продаже
// списывается состав, а не остаток самого товара. В строке состава units — сколько ШТУК
// ингредиента (у дробного — тысячных: граммов, миллилитров) нужно на ОДНУ штуку товара.
//
// Касса сама считает «можно собрать N» по остаткам ингредиентов: у неё есть весь список
// товаров, поэтому доступность обновляется сразу, как только ингредиенты продаются.

import { sellableUnits, unitCost, isVesovoy, gramsOfKg, kgText, opensPack, edinica, KG } from './units.js'

const num = (v) => Number(v) || 0
// Число из поля карточки: запятая — такая же десятичная точка (у дробного так считает
// gramsOfKg, и у целых единиц должно быть так же, иначе «7,9 г» превратилось бы в ноль)
const izPolya = (v) => Number(String(v ?? '').replace(',', '.')) || 0

// Составной ли товар: есть непустой состав
export const isComposite = (p) => Array.isArray(p?.recipe) && p.recipe.length > 0

// ── Когда списывается сырьё (1.8.33) ──
// Техкарта одна, а путей два. 'sale' — как с 1.8.5: товар собирается в момент продажи,
// своего остатка у него нет, касса показывает «собрать N». 'production' — товар делают
// заранее, документом «Выпуск продукции»: сырьё ушло при выпуске, а у товара обычный
// остаток, как у купленного. Старые товары без признака — по-прежнему 'sale'
export const madeAhead = (p) => p?.recipeMode === 'production'

// Собирается в чеке: только у такого касса списывает сырьё вместо остатка. У сделанного
// заранее сырьё уже списано выпуском — списать его второй раз было бы двойным расходом
export const isSaleComposite = (p) => isComposite(p) && !madeAhead(p)

// Режим, который карточка товара отправляет на сервер.
//
// 1.8.45 (решение владельца 20.12.2026): выбора больше нет — товар с техкартой ВСЕГДА
// «делается заранее»: сырьё уходит при приходе готового, а у самого товара обычный
// остаток. Аргумент mode оставлен ради прежних вызовов и больше ни на что не влияет.
// Без техкарты режим остаётся 'sale': товар без состава не должен числиться
// выпускаемым — выпускать тогда нечего
export const recipeModeFor = (recipe) =>
  (Array.isArray(recipe) ? recipe.length : 0) > 0 ? 'production' : 'sale'

// Ингредиент по id — из списка товаров (Map или массив)
export function ingredientOf(byId, id) {
  if (!byId) return null
  if (byId instanceof Map) return byId.get(id) || null
  if (Array.isArray(byId)) return byId.find((p) => p.id === id) || null
  return byId[id] || null
}

// Количество ингредиента из поля формы — в базовые единицы (штуки или тысячные у дробного).
// Яйца «10» → 10; мука (кг) «0.2» → 200 граммов; молоко (л) «1» → 1000
export const recipeBaseUnits = (ingredient, qty) =>
  isVesovoy(ingredient) ? gramsOfKg(qty) : Math.max(0, Math.trunc(izPolya(qty)))

// Базовые единицы обратно в число для поля формы: 200 (г) → «0,2»; 10 (шт) → «10»
export const recipeQtyText = (ingredient, units) => (isVesovoy(ingredient) ? kgText(units) : String(Math.max(0, Math.trunc(num(units)))))

// Подпись единицы, в которой задаётся количество ингредиента в техкарте.
// Дробный — своя единица («0,2 кг»). У остальных одна базовая единица — это одна штука
// из вскрытой упаковки («шт»), а если упаковку не вскрывают — сама единица товара:
// грамм муки, рулон плёнки, набор (1.8.32). Раньше тут всегда было «шт», и у сырья в
// граммах подпись врала: «7 шт» вместо «7 г»
export const recipeUnitLabel = (ingredient) => {
  // Не само слово единицы, а то, в чём считают: у мешка муки (1.8.45) это килограммы,
  // а не «мешок» — в техкарту вписывают 0,2 кг, а не 0,2 мешка
  if (isVesovoy(ingredient)) return edinica(ingredient) || 'кг'
  return opensPack(ingredient) ? 'шт' : edinica(ingredient)
}

// ── Сколько составного товара можно собрать ──
// По тому ингредиенту, которого хватает на наименьшее число штук. Нет ингредиента или
// количество в составе нулевое — собрать нельзя (0)
export function compositeBuildable(p, byId) {
  if (!isComposite(p)) return null
  let min = Infinity
  for (const line of p.recipe) {
    const need = Math.max(0, Math.trunc(num(line.units)))
    const ing = ingredientOf(byId, line.ingredientId)
    if (!ing || need <= 0) return 0
    const can = Math.floor(sellableUnits(ing) / need)
    if (can < min) min = can
  }
  return Number.isFinite(min) ? Math.max(0, min) : 0
}

// Себестоимость одной штуки составного товара — сумма стоимости ингредиентов
export function compositeCost(p, byId) {
  if (!isComposite(p)) return num(p?.cost)
  let c = 0
  for (const line of p.recipe) {
    const ing = ingredientOf(byId, line.ingredientId)
    if (!ing) continue
    c += unitCost(ing) * num(line.units)
  }
  return c
}

// Доступно к продаже: у собираемого в чеке — сколько можно собрать, у остальных
// (в том числе у сделанного заранее выпуском) — годный остаток
export const availUnitsOf = (p, byId) => (isSaleComposite(p) ? compositeBuildable(p, byId) : sellableUnits(p))

export { KG }
