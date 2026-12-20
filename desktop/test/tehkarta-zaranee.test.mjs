// ── Техкарта всегда «делается заранее» (1.8.45) ──
//
// Выбора «собирается при продаже / делается заранее» больше нет (решение владельца
// 20.12.2026: «убери собирается при продаже, оставь только делается заранее»). Правила,
// которые нельзя нарушить молча:
//   • есть техкарта — режим 'production', каким бы окно его ни прислало;
//   • нет техкарты — 'sale': выпускать нечего, и товар не должен числиться «своим»;
//   • при обновлении уже заведённые товары переводятся миграцией — иначе касса без
//     связи продолжала бы списывать состав в чеке;
//   • прислать 'sale' у товара с составом нельзя: окно прежней версии так и делает.
//
// Запуск: npm test (в папке desktop)
import test from 'node:test'
import assert from 'node:assert/strict'
import { openDb, q } from '../src/local/db.mjs'
import { PHARMACY_SCHEMA } from '../src/local/schema.mjs'
import { createProduct, updateProduct } from '../src/local/ops/products.mjs'
import { ctx, pharmacy, product, row } from '../test-support/pharmacy.mjs'

// Шаг схемы ищем по тексту: «последний в списке» уже обманул тест переезда склада сырья
const NOMER = PHARMACY_SCHEMA.findIndex((s) => s.includes("UPDATE products SET recipeMode = 'production'"))
const PEREVOD = PHARMACY_SCHEMA[NOMER]

const rejim = (db, id) => row(db, 'SELECT recipeMode FROM products WHERE id = ?', id).recipeMode

test('перевод при обновлении: товар с техкартой становится «делается заранее»', () => {
  // Настоящая база прежней версии: все шаги до перевода
  const db = openDb(':memory:', PHARMACY_SCHEMA.slice(0, NOMER))
  const put = (p) =>
    q(db, 'INSERT INTO products (id, ord, name, barcode, category, type, priceC, pieceC, priceUsdC, minStock, unit, unitsPerPack, dosage, image, analogIds, forSale, recipeMode, createdAt, sCostC, costC, sExpiry, expiryDate) VALUES (?, 0, ?, ?, ?, ?, ?, NULL, NULL, 5, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)').run(
      p.id, p.name, p.barcode, 'Прочее', '', 10000, 'шт', 1, '', '', '[]', 1, p.recipeMode, '2026-01-01T00:00:00.000Z', 0, 0,
    )
  put({ id: 'tort', name: 'Торт', barcode: '4600000000011', recipeMode: 'sale' })
  put({ id: 'kofe', name: 'Кофе', barcode: '4600000000028', recipeMode: 'sale' })
  put({ id: 'kola', name: 'Кола', barcode: '4600000000035', recipeMode: 'sale' })
  put({ id: 'pustoy', name: 'Пустой выпуск', barcode: '4600000000042', recipeMode: 'production' })
  put({ id: 'muka', name: 'Мука', barcode: '4600000000059', recipeMode: 'sale' })
  for (const [p, i] of [['tort', 'muka'], ['kofe', 'muka']]) {
    q(db, 'INSERT INTO recipe (productId, ingredientId, units, ord) VALUES (?, ?, 100, 0)').run(p, i)
  }

  db.exec(PEREVOD)

  // Оба товара с техкартой переведены — и тот, что собирался в чеке, тоже
  assert.equal(rejim(db, 'tort'), 'production')
  assert.equal(rejim(db, 'kofe'), 'production')
  // Обычный товар без состава не тронут
  assert.equal(rejim(db, 'kola'), 'sale')
  // «Делается заранее» без техкарты — бессмыслица: выпускать нечего
  assert.equal(rejim(db, 'pustoy'), 'sale')
  // Сырьё — тоже обычный товар без состава
  assert.equal(rejim(db, 'muka'), 'sale')
  db.close()
})

test('повторный перевод ничего не портит', () => {
  const db = openDb(':memory:', PHARMACY_SCHEMA.slice(0, NOMER))
  q(db, 'INSERT INTO products (id, ord, name, barcode, category, type, priceC, pieceC, priceUsdC, minStock, unit, unitsPerPack, dosage, image, analogIds, forSale, recipeMode, createdAt, sCostC, costC, sExpiry, expiryDate) VALUES (?, 0, ?, ?, ?, ?, ?, NULL, NULL, 5, ?, 1, ?, ?, ?, 1, ?, ?, 0, 0, NULL, NULL)').run(
    'tort', 'Торт', '4600000000011', 'Прочее', '', 10000, 'шт', '', '', '[]', 'sale', '2026-01-01T00:00:00.000Z',
  )
  q(db, 'INSERT INTO products (id, ord, name, barcode, category, type, priceC, pieceC, priceUsdC, minStock, unit, unitsPerPack, dosage, image, analogIds, forSale, recipeMode, createdAt, sCostC, costC, sExpiry, expiryDate) VALUES (?, 0, ?, ?, ?, ?, ?, NULL, NULL, 5, ?, 1, ?, ?, ?, 1, ?, ?, 0, 0, NULL, NULL)').run(
    'muka', 'Мука', '4600000000059', 'Прочее', '', 100, 'шт', '', '', '[]', 'sale', '2026-01-01T00:00:00.000Z',
  )
  q(db, 'INSERT INTO recipe (productId, ingredientId, units, ord) VALUES (?, ?, 100, 0)').run('tort', 'muka')
  db.exec(PEREVOD)
  db.exec(PEREVOD)
  assert.equal(rejim(db, 'tort'), 'production')
  assert.equal(rejim(db, 'muka'), 'sale')
  db.close()
})

test('заведение товара с составом: режим «заранее», даже если окно прислало «при продаже»', () => {
  const db = pharmacy({ products: [product({ id: 'muka', name: 'Мука', unit: 'кг', unitsPerPack: 1000, cost: 6, forSale: false })] })
  const c = ctx(db)
  // Окно прежней версии шлёт recipeMode: 'sale' — ему верить нельзя
  const tort = createProduct(c, {
    name: 'Торт', barcode: '4600000000011', price: 300, cost: 0,
    recipeMode: 'sale', recipe: [{ ingredientId: 'muka', units: 300 }],
  })
  assert.equal(rejim(db, tort.id), 'production')
  assert.equal(tort.recipeMode, 'production')
})

test('товар без состава остаётся обычным, даже если прислали «заранее»', () => {
  const db = pharmacy({ products: [] })
  const c = ctx(db)
  const kola = createProduct(c, { name: 'Кола', barcode: '4600000000035', price: 10, cost: 7, recipeMode: 'production' })
  assert.equal(rejim(db, kola.id), 'sale')
})

test('техкарту убрали — товар перестаёт быть «своим»', () => {
  const db = pharmacy({ products: [product({ id: 'muka', name: 'Мука', unit: 'кг', unitsPerPack: 1000, cost: 6, forSale: false })] })
  const c = ctx(db)
  const tort = createProduct(c, {
    name: 'Торт', barcode: '4600000000011', price: 300, cost: 0,
    recipe: [{ ingredientId: 'muka', units: 300 }],
  })
  assert.equal(rejim(db, tort.id), 'production')
  updateProduct(c, tort.id, { recipe: [] })
  assert.equal(rejim(db, tort.id), 'sale')
})
