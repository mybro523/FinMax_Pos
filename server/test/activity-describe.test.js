// ── Что попадает в историю активности ──
// Журнал пишется из перехватчика: он видит только метод, путь и ответ. Здесь проверяем,
// что из них получается верная строка — раздел, сумма и, главное, признак документа:
// по нему запись удаляют вместе с документом, и по нему же она исчезает из журнала.
const test = require('node:test')
const assert = require('node:assert/strict')
const { describe: opisat } = require('../dist/activity/describe')

test('чтение в журнал не попадает', () => {
  assert.equal(opisat('GET', '/api/sales', null, null), null)
  assert.equal(opisat('GET', '/api/expenses?days=30', null, null), null)
})

test('вход, обмен с кассой и сам журнал не записываются', () => {
  for (const p of ['/api/auth/login', '/api/sync', '/api/activity', '/api/backup/restore', '/api/admin/pharmacies']) {
    assert.equal(opisat('POST', p, {}, { id: 'x' }), null, p)
  }
})

test('расход: раздел, сумма и документ — по ним потом удаляют', () => {
  const z = opisat('POST', '/api/expenses', { amount: 500 }, { id: 'exp1', category: 'Аренда', amount: 500 })
  assert.equal(z.section, 'expense')
  assert.equal(z.kind, 'expense.create')
  assert.equal(z.docId, 'exp1')
  assert.equal(z.doc, true)
  assert.equal(z.amount, 500)
  assert.match(z.title, /Расход «Аренда»/)
})

test('удаление документа узнаётся по пути — номер берётся оттуда', () => {
  const z = opisat('DELETE', '/api/expenses/exp1', null, null)
  assert.equal(z.kind, 'expense.delete')
  assert.equal(z.docId, 'exp1')
  assert.equal(z.doc, true)
})

test('правка справочника: документа нет, но номер записи храним — по нему отменяют правку', () => {
  const z = opisat('PATCH', '/api/products/par123', { price: 10 }, { id: 'par123', name: 'Парацетамол' })
  assert.equal(z.section, 'product')
  assert.equal(z.kind, 'product.update')
  assert.equal(z.doc, false, 'справочник — не документ: удаляется он иначе')
  // 1.8.34: номер нужен отмене («вернуть прежнюю цену»), поэтому пишется и у справочника
  assert.equal(z.docId, 'par123')
  assert.match(z.title, /Товар «Парацетамол»/)
})

test('длинные пути разбираются раньше коротких', () => {
  assert.equal(opisat('POST', '/api/supplier-payments', {}, { id: 'p1' }).section, 'supplierpayment')
  assert.equal(opisat('POST', '/api/supplier-returns', {}, { id: 'r1' }).section, 'supplierreturn')
  assert.equal(opisat('POST', '/api/suppliers', {}, { id: 's1' }).section, 'supplier')
  assert.equal(opisat('POST', '/api/expense-categories', {}, { id: 'c1' }).section, 'expensecategory')
  assert.equal(opisat('POST', '/api/shifts/cash', { amount: 100 }, { id: 'cm1' }).section, 'cashmove')
})

test('поставщики из Excel: в журнале видно число, а не «заведено» в единственном числе', () => {
  const z = opisat('POST', '/api/suppliers/import', { suppliers: [{ name: 'A' }] }, { created: 135, existed: 2, dropped: 1 })
  assert.equal(z.section, 'supplier')
  assert.equal(z.kind, 'supplier.create')
  assert.equal(z.title, 'Поставщики из Excel — заведено 135')
  // Это не документ: удалять по нему нечего, и номера в пути нет («import» — не номер)
  assert.equal(z.doc, false)
  assert.equal(z.docId, null)
  // Ноль заведённых — тоже запись: попытка была
  assert.equal(opisat('POST', '/api/suppliers/import', {}, { created: 0, existed: 135, dropped: 0 }).title, 'Поставщики из Excel — заведено 0')
  // Обычное заведение поставщика этим не затронуто
  assert.equal(opisat('POST', '/api/suppliers', { name: 'Опт-Маркет' }, { id: 's1', name: 'Опт-Маркет' }).title, 'Поставщик «Опт-Маркет» — заведено')
})

test('служебные хвосты пути за номер документа не принимаются', () => {
  const z = opisat('POST', '/api/inventory/inv12345/apply', {}, null)
  assert.equal(z.docId, 'inv12345')
})

test('сумма берётся из ответа, а нулевая не пишется', () => {
  assert.equal(opisat('POST', '/api/sales', {}, { id: 's1', total: 1234.5 }).amount, 1234.5)
  assert.equal(opisat('POST', '/api/sales', {}, { id: 's1', total: 0 }).amount, null)
})

// ── Операции касс с Windows (1.8.34) ──
// До 1.8.34 журнал видел только работу через сайт: обмен с кассами перехватчик проходит
// мимо, и у магазина, который работает на кассах, история была почти пустой. Теперь каждая
// принятая операция ложится своей строкой — с именем кассира и кассы
const { describeOp, opSectionOf } = require('../dist/activity/describe')

test('чек с кассы: раздел, сумма и номер документа — как у чека с сайта', () => {
  const z = describeOp('sale', { sale: { id: 'sale1', total: 250 } }, 'sale1')
  assert.equal(z.section, 'sale')
  assert.equal(z.kind, 'sale.create')
  assert.equal(z.doc, true)
  assert.equal(z.docId, 'sale1')
  assert.equal(z.amount, 250)
  assert.equal(z.title, 'Продажа — заведено')
})

test('смена кассы: открыта и закрыта — разными словами, иначе в журнале не разобрать', () => {
  assert.equal(describeOp('shift.open', { shift: { id: 'sh1' } }, 'sh1').title, 'Смена кассы — открыта')
  assert.equal(describeOp('shift.close', { id: 'sh1' }, 'sh1').title, 'Смена кассы — закрыта')
  assert.equal(describeOp('inventory.apply', { id: 'inv1' }, 'inv1').title, 'Пересчёт остатков — применён')
})

test('погашение долга с кассы — свой раздел, а не «покупатель заведён»', () => {
  const z = describeOp('debt.pay', { payment: { id: 'pay1', amount: 200, customer: { name: 'Фируз' } } }, 'pay1')
  assert.equal(z.section, 'debtpay')
  assert.equal(z.docId, 'pay1')
  assert.equal(z.amount, 200)
})

test('правка справочника с кассы: номер записи сохраняется — по нему её потом отменяют', () => {
  const z = describeOp('product.update', { id: 'p1', set: { price: 999 }, base: { price: 150 } }, 'p1')
  assert.equal(z.section, 'product')
  assert.equal(z.kind, 'product.update')
  assert.equal(z.doc, false, 'справочник — не документ: удаляют не его, а отменяют правку')
  assert.equal(z.docId, 'p1')
})

test('расход и приход с кассы: статья и сумма видны в строке', () => {
  assert.equal(describeOp('expense', { expense: { id: 'e1', category: 'Аренда', amount: 1500 } }, 'e1').title, 'Расход «Аренда» — заведено')
  assert.equal(describeOp('arrival', { arrival: { id: 'a1', total: 5000 } }, 'a1').amount, 5000)
  assert.equal(describeOp('cash.move', { move: { id: 'cm1', amount: 300 } }, 'cm1').section, 'cashmove')
})

test('операции, которых в журнале быть не должно, не записываются', () => {
  for (const t of ['products.pull', 'sync.ping', 'неизвестно', '']) {
    assert.equal(describeOp(t, {}, null), null, t)
    assert.equal(opSectionOf(t), null, t)
  }
})

test('раздел операции узнаётся до её применения — чтобы успеть снять «как было»', () => {
  assert.equal(opSectionOf('product.update'), 'product')
  assert.equal(opSectionOf('category.delete'), 'category')
  assert.equal(opSectionOf('sale'), 'sale')
})
