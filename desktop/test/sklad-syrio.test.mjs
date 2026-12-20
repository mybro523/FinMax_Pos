// ── Переезд сырья со склада в «Сырьё» при обновлении (1.8.43) ──
//
// Приход готового товара теперь берёт сырьё из рабочего запаса — раздела меню «Сырьё».
// Значит, сырьё, лежащее на складе у тех, кто обновился, обязано туда переехать: иначе
// наутро после обновления приход торта перестал бы находить муку там, где она лежит.
//
// Главное в этом переезде — партия сохраняет свой id. Такая же миграция есть на сервере
// (prisma/migrations/20261219_sklad_syrya): касса без связи переложит партии сама, и,
// когда связь появится, журнал изменений принесёт ровно те же id — партия обновится,
// а не задвоится. Проверяем на НАСТОЯЩЕЙ базе прежней версии: берём схему без
// последнего шага, наполняем её и делаем этот шаг.
//
// Запуск: npm test (в папке desktop)
import test from 'node:test'
import assert from 'node:assert/strict'
import { openDb } from '../src/local/db.mjs'
import { PHARMACY_SCHEMA } from '../src/local/schema.mjs'
import { applySnapshot } from '../src/local/snapshot.mjs'
import { skladUnitsOf, unitsOf } from '../src/local/stock.mjs'
import { NOW, day, product, rows, row } from '../test-support/pharmacy.mjs'

// Последний шаг схемы и есть переезд
// Искать шаг по его тексту, а не «последний в списке»: каждая следующая версия
// дописывает свой шаг в конец, и тест молча проверял бы чужую миграцию (поймано в 1.8.45)
const NOMER = PHARMACY_SCHEMA.findIndex((s) => s.includes('FROM sklad_batches b JOIN products p'))
const PEREEZD = PHARMACY_SCHEMA[NOMER]

const shelf = (db, id) => unitsOf(db, id, NOW).units

// База прежней версии: всё, кроме последнего шага
function doObnovleniya() {
  const db = openDb(':memory:', PHARMACY_SCHEMA.slice(0, NOMER))
  applySnapshot(
    db,
    {
      products: [
        product({ id: 'muka', name: 'Мука', unit: 'кг', unitsPerPack: 1000, cost: 6, price: 9, stock: 0, looseUnits: 0, forSale: false }),
        product({ id: 'yaico', name: 'Яйцо', unit: 'шт', unitsPerPack: 1, cost: 2, price: 3, stock: 0, looseUnits: 0, forSale: false }),
        product({ id: 'cola', name: 'Кола', unit: 'шт', unitsPerPack: 1, cost: 5, price: 9, stock: 0, looseUnits: 0 }),
      ],
      skladBatches: [
        { id: 'sb-muka-srok', productId: 'muka', units: 2000, cost: 6, expiryDate: day('2027-03-01'), arrivalId: 'arr-1', createdAt: '2026-09-02T08:00:00.000Z' },
        { id: 'sb-muka-bez', productId: 'muka', units: 5000, cost: 5, expiryDate: null, arrivalId: null, createdAt: '2026-09-01T08:00:00.000Z' },
        { id: 'sb-yaico', productId: 'yaico', units: 30, cost: 2, expiryDate: null, arrivalId: null, createdAt: '2026-09-01T08:00:00.000Z' },
        { id: 'sb-cola', productId: 'cola', units: 48, cost: 5, expiryDate: null, arrivalId: 'arr-2', createdAt: '2026-09-01T08:00:00.000Z' },
      ],
      customers: [],
      deferred: [],
    },
    { now: NOW },
  )
  return db
}

test('обновление: сырьё со склада встало в «Сырьё», товары на складе остались', () => {
  const db = doObnovleniya()
  // До обновления сырьё лежало на складе, в работе его не было
  assert.equal(skladUnitsOf(db, 'muka'), 7000)
  assert.equal(shelf(db, 'muka'), 0)

  db.exec(PEREEZD)

  // Мука и яйца — в работе, склад сырья пуст
  assert.equal(shelf(db, 'muka'), 7000)
  assert.equal(shelf(db, 'yaico'), 30)
  assert.equal(skladUnitsOf(db, 'muka'), 0)
  assert.equal(skladUnitsOf(db, 'yaico'), 0)
  // Кола — товар: её склад не тронут, и в магазин она не переехала
  assert.equal(skladUnitsOf(db, 'cola'), 48)
  assert.equal(shelf(db, 'cola'), 0)
})

test('партия переехала целиком: тот же id, цена, срок и приход', () => {
  const db = doObnovleniya()
  db.exec(PEREEZD)

  const muka = rows(db, 'SELECT id, units, costC, expiryDate, arrivalId FROM batches WHERE productId = ? ORDER BY id', 'muka')
  assert.deepEqual(muka, [
    { id: 'sb-muka-bez', units: 5000, costC: 500, expiryDate: null, arrivalId: null },
    { id: 'sb-muka-srok', units: 2000, costC: 600, expiryDate: day('2027-03-01'), arrivalId: 'arr-1' },
  ])
  // Тот же id — это и есть защита от двойного переезда: когда связь появится, сервер
  // пришлёт партию с этим же номером, и она обновится, а не ляжет второй
  assert.equal(row(db, 'SELECT COUNT(*) AS n FROM batches WHERE productId = ?', 'muka').n, 2)
  assert.equal(row(db, 'SELECT COUNT(*) AS n FROM sklad_batches').n, 1)
})

test('повторный переезд ничего не портит: партия уже на месте', () => {
  // Схема помнит, какой шаг сделан, и второй раз его не повторяет. Но если бы
  // повторила — INSERT по тому же id не задвоил бы остаток
  const db = doObnovleniya()
  db.exec(PEREEZD)
  const bylo = shelf(db, 'muka')
  db.exec(PEREEZD.replace('INSERT INTO batches', 'INSERT OR REPLACE INTO batches'))
  assert.equal(shelf(db, 'muka'), bylo)
})

test('база заводится с нуля: переезду нечего переносить', () => {
  // Новая касса выполняет ВСЕ шаги схемы подряд, в том числе этот — на пустых таблицах
  const db = openDb(':memory:', PHARMACY_SCHEMA)
  assert.equal(row(db, 'SELECT COUNT(*) AS n FROM batches').n, 0)
  assert.equal(row(db, 'SELECT COUNT(*) AS n FROM sklad_batches').n, 0)
})
