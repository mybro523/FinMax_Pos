// ── Товары: завести, поправить, удалить — и без связи ──
//
// Перенос серверной карточки товара (server/src/products/products.service.ts). Карточка
// ложится поправкой поверх данных сервера (edits.mjs), остаток — движением товара
// (stock.mjs), и всё уходит на сервер, когда появится связь.
//
// Что решает сервер, когда операция до него дойдёт:
//   • правку решает время: если то же поле поправили и на сайте, остаётся последняя по
//     времени правка, а владелец видит столкновение в «Расхождениях»;
//   • товар, чей штрихкод за это время заняли, сервер заведёт с внутренним кодом —
//     вместе со всеми чеками по нему; владелец объединит карточки;
//   • остаток, вписанный в карточку, — это пересчёт одного товара на момент правки.
// Поэтому касса присылает не только «что стало», но и «что было у неё» и «когда».
import { bodyOf, checker, expiryOk, MAX_MONEY, MAX_UPP, unitsOk } from '../check.mjs'
import { ApiError, bad, inTx, newId, notFound, q } from '../db.mjs'
import { enqueue } from '../docs.mjs'
import { productByBarcode, productView1, recipeOf } from '../catalog.mjs'
import { recordEdit } from '../edits.mjs'
import { fromCents, toCents } from '../money.mjs'
import { isDrob, opensPack, packFor, pieceCentsIn } from '../piece.mjs'
import { move, productById, unitsOf } from '../stock.mjs'
import { isoOrNull } from '../time.mjs'
import { uppOf } from '../units.mjs'
import { reorderProducts } from '../snapshot.mjs'
import { zabytOtlozhennyy } from './deferred.mjs'

// Касса магазина без интернета: остаток меняют на главном (текст — и в словаре окна)
export const REGISTER_STOCK = 'Пересчёт и остаток товара меняют на главном компьютере магазина.'

// Тексты отказов — слово в слово как у сервера
export const BARCODE_TAKEN = 'Товар с таким штрихкодом уже существует'
const IMAGE = /^$|^data:image\/(jpeg|png|webp);base64,/

// Поле карточки: как его называет сервер → столбец локальной базы и перевод значения
const FIELDS = {
  name: { col: 'name' },
  barcode: { col: 'barcode' },
  category: { col: 'category' },
  type: { col: 'type' },
  price: { col: 'priceC', toDb: (v) => toCents(v), fromRow: (r) => fromCents(r.priceC) },
  // Своя цена штуки (1.5.11): пусто — своей нет (NULL)
  piecePrice: { col: 'pieceC', toDb: (v) => pieceCentsIn(v), fromRow: (r) => (r.pieceC === null || r.pieceC === undefined ? null : fromCents(r.pieceC)) },
  // Розничная цена в долларах (1.8.37): число — товар продаётся за доллары; пусто — обычный
  priceUsd: { col: 'priceUsdC', toDb: (v) => pieceCentsIn(v), fromRow: (r) => (r.priceUsdC === null || r.priceUsdC === undefined ? null : fromCents(r.priceUsdC)) },
  // Закупочная цена — основа для пересчёта средней цены: что «знает сервер» (sCostC)
  cost: { col: 'sCostC', also: 'costC', toDb: (v) => toCents(v), fromRow: (r) => fromCents(r.costC) },
  minStock: { col: 'minStock' },
  unit: { col: 'unit' },
  unitsPerPack: { col: 'unitsPerPack' },
  dosage: { col: 'dosage' },
  analogIds: { col: 'analogIds', toDb: (v) => JSON.stringify(v), fromRow: (r) => analogsOf(r.analogIds) },
  image: { col: 'image', fromRow: (r) => r.image || '' },
  // Сырьё/полуфабрикат (1.8.5): да/нет — числом в базе, булевым в запросе
  forSale: { col: 'forSale', toDb: (v) => (v ? 1 : 0), fromRow: (r) => r.forSale !== 0 },
  // Когда списывается сырьё по техкарте (1.8.33): при продаже или при выпуске
  recipeMode: { col: 'recipeMode', fromRow: (r) => (r.recipeMode === 'production' ? 'production' : 'sale') },
}
function analogsOf(text) {
  try {
    const a = JSON.parse(text || '[]')
    return Array.isArray(a) ? a : []
  } catch {
    return []
  }
}
const valueOf = (row, f) => (FIELDS[f].fromRow ? FIELDS[f].fromRow(row) : row[FIELDS[f].col] ?? '')
// Строка таблицы → поля запроса (1.8.34): снимок «как было» из истории активности
// становится такой же формой, какую присылает окно, — и правка отменяется тем же
// обработчиком, без второго набора правил
export function fieldsFromRow(row) {
  const out = {}
  if (!row || typeof row !== 'object') return out
  for (const k of Object.keys(FIELDS)) {
    if (!(FIELDS[k].col in row)) continue
    out[k] = valueOf(row, k)
  }
  return out
}
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

// Поля из запроса окна — с теми же пределами, что у сервера (products/dto.ts)
function readFields(raw) {
  const dto = bodyOf(raw)
  const c = checker()
  const out = {}
  const opt = { optional: true }
  const take = (k, v) => {
    if (v !== undefined) out[k] = v
  }
  take('name', c.str(dto.name, 'name', opt))
  take('barcode', c.str(dto.barcode, 'barcode', opt))
  take('category', c.str(dto.category, 'category', opt))
  take('type', c.str(dto.type, 'type', opt))
  take('cost', c.num(dto.cost, 'cost', { ...opt, max: MAX_MONEY }))
  take('price', c.num(dto.price, 'price', { ...opt, max: MAX_MONEY }))
  // Своя цена штуки: пусто или ноль — своей нет; не прислана — не трогали
  if (dto.piecePrice === null || dto.piecePrice === '' || dto.piecePrice === 0) out.piecePrice = null
  else take('piecePrice', c.num(dto.piecePrice, 'piecePrice', { ...opt, max: MAX_MONEY }))
  // Цена в долларах: пусто или ноль — товар обычный, сомониевый; не прислана — не трогали
  if (dto.priceUsd === null || dto.priceUsd === '' || dto.priceUsd === 0) out.priceUsd = null
  else take('priceUsd', c.num(dto.priceUsd, 'priceUsd', { ...opt, max: MAX_MONEY }))
  take('minStock', c.int(dto.minStock, 'minStock', opt))
  take('unit', c.str(dto.unit, 'unit', opt))
  take('unitsPerPack', c.int(dto.unitsPerPack, 'unitsPerPack', { ...opt, min: 1, max: MAX_UPP }))
  take('dosage', c.str(dto.dosage, 'dosage', opt))
  take('image', c.str(dto.image, 'image', opt))
  const stock = c.int(dto.stock, 'stock', opt)
  const looseUnits = c.int(dto.looseUnits, 'looseUnits', opt)
  const expiry = c.str(dto.expiryDate, 'expiryDate', opt)
  if (dto.analogIds !== undefined) {
    if (!Array.isArray(dto.analogIds) || dto.analogIds.some((x) => typeof x !== 'string')) c.str(1, 'analogIds')
    else out.analogIds = dto.analogIds.slice(0, 500)
  }
  // Сырьё (1.8.5): не для продажи
  if (dto.forSale !== undefined) out.forSale = dto.forSale !== false
  // Когда списывается сырьё: с 1.8.45 присланному значению НЕ верим — режим
  // выводится из самой техкарты (writeRecipe). Окно прежней версии всё ещё присылает
  // 'sale', и товар собирался бы в чеке вместо того, чтобы делаться заранее
  // Состав (1.8.5): [{ ingredientId, units }] — чистые строки, без повторов и нулей
  let recipe
  if (dto.recipe !== undefined) {
    if (!Array.isArray(dto.recipe)) c.str(1, 'recipe')
    else {
      const seen = new Set()
      recipe = dto.recipe
        .slice(0, 200)
        .map((r) => ({ ingredientId: String(r?.ingredientId || '').trim(), units: Math.max(0, Math.trunc(Number(r?.units) || 0)) }))
        .filter((r) => r.ingredientId && r.units > 0 && !seen.has(r.ingredientId) && seen.add(r.ingredientId))
    }
  }
  c.done()
  if (out.name !== undefined) out.name = out.name.trim()
  if (out.barcode !== undefined) out.barcode = out.barcode.trim()
  if (out.category !== undefined) out.category = out.category.trim()
  if (out.type !== undefined) {
    out.type = out.type.trim()
    if (out.type.length > 40) throw bad('Тип: не длиннее 40 символов')
  }
  // Пусто — единица по умолчанию (17.11.2026): штуки, а упаковка из нескольких штук — «уп»
  if (out.unit !== undefined) out.unit = out.unit.trim() || (Number(out.unitsPerPack) > 1 ? 'уп' : 'шт')
  if (out.image !== undefined && (out.image.length > 200_000 || !IMAGE.test(out.image))) throw bad('Фото: не тот вид')
  if (out.name !== undefined && !out.name) throw bad('Укажите название товара')
  if (out.barcode !== undefined && !out.barcode) throw bad('Укажите штрихкод')
  if (out.name && out.name.length > 300) throw bad('Название: не длиннее 300 символов')
  if (out.barcode && out.barcode.length > 200) throw bad('Штрихкод: не длиннее 200 символов')
  // Срок годности: пусто — без срока; не прислан — не трогали
  let expiryDate
  if (dto.expiryDate !== undefined) {
    expiryDate = expiry ? isoOrNull(expiry) : null
    if (expiry && !expiryDate) throw bad('Срок годности: неверная дата')
    expiryOk(expiryDate)
  }
  return { fields: out, stock, looseUnits, expiryDate, recipe }
}

// Поменялся ли состав: сравниваем как множество { ingredientId: units }
function recipeChanged(before, after) {
  if (!after) return false
  if (before.length !== after.length) return true
  const map = new Map(before.map((r) => [r.ingredientId, r.units]))
  return after.some((r) => map.get(r.ingredientId) !== r.units)
}
function writeRecipe(db, productId, recipe) {
  q(db, 'DELETE FROM recipe WHERE productId = ?').run(productId)
  ;(recipe || []).forEach((r, i) => q(db, 'INSERT OR REPLACE INTO recipe (productId, ingredientId, units, ord) VALUES (?, ?, ?, ?)').run(productId, r.ingredientId, r.units, i))
  // Режим — из самой техкарты (1.8.45), точно как у сервера в saveRecipe: есть состав —
  // делается заранее, нет состава — выпускать нечего. Выбора больше нет
  q(db, 'UPDATE products SET recipeMode = ? WHERE id = ?').run((recipe || []).length ? 'production' : 'sale', productId)
}

// ── Завести товар ──
// opts.id (1.8.34) — завести с ПРЕЖНИМ номером: так история активности возвращает
// на место товар, удалённый по ошибке. Чеки и приходы ссылаются на номер, и новый
// товар их бы не вернул
export function createProduct(ctx, raw, opts) {
  const { db, now } = ctx
  const { fields: f, stock = 0, looseUnits = 0, expiryDate = null, recipe } = readFields(raw)
  if (!f.name) throw bad('Укажите название товара')
  if (!f.barcode) throw bad('Укажите штрихкод')
  // Остаток — в штуках по упаковке из формы. Упаковка дробного товара — не меньше 1000
  // граммов, своя цена — только у товара, упаковку которого вскрывают (как у сервера)
  const units = stock * (f.unitsPerPack ?? 1) + looseUnits
  // Единица не пришла — штуки (17.11.2026), упаковка из нескольких штук — «уп»
  f.unit = f.unit ?? (Number(f.unitsPerPack) > 1 ? 'уп' : 'шт')
  const upp = packFor(f.unit, f.unitsPerPack ?? 1)
  if (!opensPack({ unit: f.unit, unitsPerPack: upp })) f.piecePrice = null
  unitsOk(units)

  return inTx(db, () => {
    if (productByBarcode(db, f.barcode)) throw new ApiError(409, BARCODE_TAKEN)
    const id = opts?.id || newId()
    const opId = newId()
    const at = new Date(now).toISOString()
    const costC = toCents(f.cost ?? 0)
    const row = {
      ord: 0,
      name: f.name,
      barcode: f.barcode,
      // Как у сервера: не прислали — «Прочее», прислали пусто — пусто
      category: f.category ?? 'Прочее',
      type: f.type ?? '',
      priceC: toCents(f.price ?? 0),
      pieceC: pieceCentsIn(f.piecePrice),
      priceUsdC: pieceCentsIn(f.priceUsd),
      minStock: f.minStock ?? 5,
      unit: f.unit,
      unitsPerPack: upp,
      dosage: f.dosage ?? '',
      analogIds: JSON.stringify(f.analogIds ?? []),
      image: f.image ?? '',
      // Сырьё (1.8.5): по умолчанию товар для продажи
      forSale: f.forSale === false ? 0 : 1,
      // Есть техкарта — делается заранее (1.8.45), выбора нет
      recipeMode: (recipe || []).length ? 'production' : 'sale',
      createdAt: at,
      sCostC: costC,
      costC,
      sExpiry: null,
      expiryDate: null,
    }
    recordEdit(db, { opId, tbl: 'products', rowId: id, action: 'put', data: { row }, now })
    // Состав (1.8.5): храним локально сразу — отдельной таблицей (её сервер вернёт при обмене)
    if (recipe && recipe.length) writeRecipe(db, id, recipe)
    reorderProducts(db)
    // Начальный остаток — партией, как у сервера: продажа берёт товар именно из партий
    if (units > 0) move(db, { opId, productId: id, kind: 'card', units, costC, expiryDate, note: 'Начальный остаток' }, { now })
    enqueue(db, {
      id: opId,
      type: 'product.create',
      accountId: ctx.user.accountId,
      payload: {
        product: {
          id,
          name: row.name,
          barcode: row.barcode,
          category: row.category,
          type: row.type,
          cost: f.cost ?? 0,
          price: f.price ?? 0,
          piecePrice: row.pieceC === null ? null : fromCents(row.pieceC),
          priceUsd: row.priceUsdC === null ? null : fromCents(row.priceUsdC),
          minStock: row.minStock,
          unit: row.unit,
          unitsPerPack: upp,
          dosage: row.dosage,
          analogIds: f.analogIds ?? [],
          image: row.image,
          // Сырьё/состав (1.8.5): сервер заведёт товар с теми же сырьём и составом
          forSale: f.forSale !== false,
          recipeMode: (recipe || []).length ? 'production' : 'sale',
          recipe: recipe ?? [],
          stock: Math.floor(units / upp),
          looseUnits: units % upp,
          expiryDate,
          createdAt: at,
        },
      },
      now,
    })
    // Код ждал в «Отложенных штрихкодах» — товар появился, строку убираем (1.8.42)
    zabytOtlozhennyy(ctx, row.barcode)
    return productView1(db, productById(db, id), now)
  })
}

// ── Поправить карточку ──
// Окно присылает форму целиком; на сервер уходит только то, что действительно поменяли,
// вместе с тем, что было в этих полях у кассы
export function updateProduct(ctx, id, raw) {
  const { db, now } = ctx
  const { fields: f, stock, looseUnits, expiryDate, recipe } = readFields(raw)
  // Сменили мешок, а прежние цены были за прежнюю упаковку: карточка уже перевела свои цены,
  // цены партий переведёт сервер (products.service, repack)
  const repackAsked = bodyOf(raw)?.repack
  const repack = repackAsked === 'scale' || repackAsked === 'keep' ? repackAsked : undefined

  return inTx(db, () => {
    const row = productById(db, id)
    if (!row) throw notFound('Товар не найден')
    const view = productView1(db, row, now)
    // Состав (1.8.5): поменялся ли — решаем до сборки правки
    const recipeChg = recipeChanged(recipeOf(db, id), recipe)
    const set = {}
    const base = {}
    for (const k of Object.keys(f)) {
      if (!FIELDS[k]) continue
      const was = valueOf(row, k)
      if (same(was, f[k])) continue
      set[k] = f[k]
      base[k] = was
    }
    if (set.barcode) {
      const other = productByBarcode(db, set.barcode)
      if (other && other.id !== id) throw new ApiError(409, BARCODE_TAKEN)
    }
    // Упаковка и своя цена — как у сервера (normalizePack): у дробного товара в упаковке не
    // меньше 1000 граммов (мешок 50 кг — 50 000), своя цена — только у товара, упаковку
    // которого вскрывают: убрали мешок — уходит и цена за 1 кг
    const unitNow = set.unit ?? row.unit
    if ('unitsPerPack' in set) {
      set.unitsPerPack = packFor(unitNow, set.unitsPerPack)
      if (set.unitsPerPack === row.unitsPerPack) {
        delete set.unitsPerPack
        delete base.unitsPerPack
      }
    }
    const ownNow = 'piecePrice' in set ? set.piecePrice : valueOf(row, 'piecePrice')
    if (ownNow !== null && ownNow !== undefined && !opensPack({ unit: unitNow, unitsPerPack: set.unitsPerPack ?? row.unitsPerPack })) {
      if (valueOf(row, 'piecePrice') === null) {
        delete set.piecePrice
        delete base.piecePrice
      } else {
        set.piecePrice = null
        base.piecePrice = valueOf(row, 'piecePrice')
      }
    }

    // Остаток: вписали число руками — или поменяли штук в упаковке, а упаковок столько же
    // (так считает и сервер: упаковки × новые штуки в упаковке + вскрытые)
    const oldUpp = uppOf(row)
    const newUpp = set.unitsPerPack ?? oldUpp
    const { units: haveUnits } = unitsOf(db, id, now)
    // Вписали другое число руками. Окно присылает форму целиком, поэтому «поле есть в
    // форме» ещё не значит «пересчитали»: при одной лишь смене упаковки число в форме прежнее.
    // Сервер по этому решает, ставить ли остаток, если упаковку оставили чужую (edits.ts)
    const explicit = (stock !== undefined && stock !== view.stock) || (looseUnits !== undefined && looseUnits !== view.looseUnits)
    let target = null
    // Дробный товар: смена мешка (килограмм → 50 кг, 1.5.12) остатка не меняет — граммы те
    // же, карточка лишь заново делит их на упаковки. Остаток считается, только если его
    // вписали (как у сервера, products.service, repackOnly)
    const drobRepack = isDrob(set.unit ?? row.unit) && isDrob(row.unit) && stock === undefined && looseUnits === undefined
    if (explicit || (newUpp !== oldUpp && !drobRepack)) {
      const packs = stock ?? view.stock
      const loose = looseUnits ?? view.looseUnits
      const t = packs * newUpp + loose
      unitsOk(t)
      if (t !== haveUnits) target = t
    }
    // Срок годности: прислали другой день, чем у товара сейчас
    const expiryChanged = expiryDate !== undefined && String(expiryDate || '').slice(0, 10) !== String(view.expiryDate || '').slice(0, 10)

    if (!Object.keys(set).length && target === null && !expiryChanged && !recipeChg) return view
    // Касса магазина без интернета (1.7.0): остаток — «столько на полке сейчас» — меняют на главном
    // компьютере: только у него все продажи всех касс
    if (target !== null && ctx.register) throw bad(REGISTER_STOCK)

    const opId = newId()
    const at = new Date(now).toISOString()
    if (Object.keys(set).length) {
      const dbSet = {}
      const dbWas = {}
      for (const [k, v] of Object.entries(set)) {
        const spec = FIELDS[k]
        dbSet[spec.col] = spec.toDb ? spec.toDb(v) : v
        dbWas[spec.col] = row[spec.col]
        if (spec.also) {
          dbSet[spec.also] = dbSet[spec.col]
          dbWas[spec.also] = row[spec.also]
        }
      }
      recordEdit(db, { opId, tbl: 'products', rowId: id, action: 'put', data: { set: dbSet, was: dbWas }, now })
      if ('name' in set) reorderProducts(db)
    }
    // Остаток — разницей, движением товара: поверх свежих данных сервера оно проиграется
    // заново, как продажа. Сервер получит само число — это пересчёт на момент правки
    if (target !== null) move(db, { opId, productId: id, kind: 'count', units: target - haveUnits, costC: row.costC, expiryDate: row.expiryDate ?? null, note: 'Правка остатка в карточке' }, { now })
    // Закупочная цена, вписанная руками, — тоже движением: при пересчёте полки оно ляжет после
    // приходов, сделанных раньше правки (их средняя цена её не перекроет), и до сделанных позже
    if ('cost' in set) move(db, { opId, productId: id, kind: 'cost', units: 0, costC: toCents(set.cost) }, { now })
    if (expiryChanged) move(db, { opId, productId: id, kind: 'expiry', units: 0, expiryDate }, { now })
    // Состав (1.8.5): храним локально сразу — сервер заменит его при обмене
    if (recipeChg) writeRecipe(db, id, recipe)

    enqueue(db, {
      id: opId,
      type: 'product.update',
      accountId: ctx.user.accountId,
      payload: {
        id,
        at,
        set,
        base,
        stock: target === null ? null : { units: target, explicit },
        ...(expiryChanged ? { expiryDate } : {}),
        // Касса знает упаковку дробного товара (1.5.12): сервер примет её правку упаковки и
        // своей цены и у товара с мешком (у прежних касс — нет, server/products, oldWindowPack)
        drobPack: true,
        ...(repack && 'unitsPerPack' in set ? { repack } : {}),
        // Состав (1.8.5): прислали — сервер заменит целиком
        ...(recipeChg ? { recipe } : {}),
      },
      now,
    })
    return productView1(db, productById(db, id), now)
  })
}

// ── Удалить товар ──
export function deleteProduct(ctx, id) {
  const { db, now } = ctx
  return inTx(db, () => {
    const row = productById(db, id)
    if (!row) throw notFound('Товар не найден')
    const opId = newId()
    const { id: _id, ...wasRow } = row
    recordEdit(db, { opId, tbl: 'products', rowId: id, action: 'del', data: { wasRow }, now })
    enqueue(db, { id: opId, type: 'product.delete', accountId: ctx.user.accountId, payload: { id, at: new Date(now).toISOString() }, now })
    return { ok: true }
  })
}
