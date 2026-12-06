// ── Две накладные прихода: товарная и сырьевая (1.8.30) ──
//
// «Приход сырья» — отдельная вкладка и отдельная накладная. Набрали товары, перешли на
// сырьё, вернулись — товарная накладная цела. Проверяем сам обмен черновиками: именно
// на нём теряются строки, если ошибиться.
//
// Запуск: npm test (в папке client)
import test from 'node:test'
import assert from 'node:assert/strict'
import { POLYA_NAKLADNOY, blankDraft, blankPay, pickDraft, smenaRejima, stashLines } from '../src/lib/prihodDraft.js'

// Форму экран передаёт свою (store.js: blankForm) — здесь довольно пустышки
const forma = () => ({ q: '', qty: '1', nov: false })
const stroka = (name) => ({ key: name, productId: name, name })
// Состояние прихода: рабочая накладная плюс то, что к ней не относится
const sostoyanie = (over = {}) => ({
  supplierId: 'sup-1',
  period: null,
  tab: 'new',
  rejim: 'tovar',
  stash: null,
  ...blankDraft(forma()),
  ...over,
})
// Переключение вкладки так, как его делает store: заплатка поверх состояния
const pereklyuchit = (s, rejim) => ({ ...s, ...smenaRejima(s, rejim, forma()) })

test('набранное на одной вкладке не пропадает, пока работают на другой', () => {
  let s = sostoyanie({ lines: [stroka('Вода'), stroka('Сахар')] })

  // Перешли на «Приход сырья» — накладная чистая, товарная отложена
  s = pereklyuchit(s, 'syrio')
  assert.equal(s.rejim, 'syrio')
  assert.deepEqual(s.lines, [], 'сырьё начинается с пустой накладной')
  assert.equal(stashLines(s), 2, 'цифра на вкладке «Новое поступление» — 2 строки')

  // Набрали сырьё и вернулись к товарам
  s = { ...s, lines: [stroka('Мука')] }
  s = pereklyuchit(s, 'tovar')
  assert.deepEqual(s.lines.map((l) => l.name), ['Вода', 'Сахар'], 'товарная накладная цела')
  assert.equal(stashLines(s), 1, 'теперь отложено сырьё — одна строка')

  // И обратно: сырьё тоже на месте
  s = pereklyuchit(s, 'syrio')
  assert.deepEqual(s.lines.map((l) => l.name), ['Мука'])
})

test('у накладных свои «Куда», валюта и форма, а касса оплаты — общая', () => {
  // Товарный приход кладём на склад, цены в долларах
  let s = sostoyanie({
    kuda: 'sklad',
    cur: 'usd',
    rate: '9.2',
    form: { ...forma(), q: 'Вода', qty: '3' },
    pay: { method: 'cash', paid: '500', fromCash: true, sourceId: 'kassa-1' },
  })

  s = pereklyuchit(s, 'syrio')
  assert.equal(s.kuda, 'shop', 'сырьё по умолчанию кладётся в магазин')
  assert.equal(s.cur, 'tjs', 'и считается в сомони')
  assert.equal(s.form.q, '', 'форма чистая — чужой товар в ней не висит')
  assert.equal(s.pay.sourceId, 'kassa-1', 'касса оплаты — настройка человека, она переезжает')
  assert.equal(s.pay.method, '', 'а способ и сумма оплаты у каждой накладной свои')
  assert.equal(s.supplierId, 'sup-1', 'поставщик общий на весь раздел')

  s = pereklyuchit(s, 'tovar')
  assert.equal(s.kuda, 'sklad')
  assert.equal(s.cur, 'usd')
  assert.equal(s.rate, '9.2')
  assert.equal(s.form.qty, '3')
  assert.equal(s.pay.paid, '500')
})

test('нажали на вкладку, которая уже открыта, — ничего не стирается', () => {
  const s = sostoyanie({ lines: [stroka('Вода')] })
  assert.deepEqual(smenaRejima(s, 'tovar', forma()), {}, 'переключать нечего')
  const posle = pereklyuchit(s, 'tovar')
  assert.deepEqual(posle.lines.map((l) => l.name), ['Вода'])
  assert.equal(posle.stash, null, 'отложенной накладной не появилось')
})

test('отложенной накладной ещё нет — на вкладке нет цифры', () => {
  assert.equal(stashLines(sostoyanie()), 0)
  assert.equal(stashLines(null), 0, 'на пустом состоянии не падаем')
  assert.equal(stashLines({}), 0)
  assert.equal(stashLines({ stash: {} }), 0)
})

test('поля накладной и пустая накладная не расходятся', () => {
  // Добавили накладной новое поле, а в список не внесли — оно протечёт из товарной
  // накладной в сырьевую и обратно. Этот список и есть вся защита
  assert.deepEqual(Object.keys(blankDraft(forma())).sort(), [...POLYA_NAKLADNOY].sort())
  // А отложить — значит взять ровно те же поля
  assert.deepEqual(Object.keys(pickDraft(sostoyanie())).sort(), [...POLYA_NAKLADNOY].sort())
})

test('пустая накладная: ничего не набрано, деньги не внесены, касса — своя', () => {
  const d = blankDraft(forma(), 'kassa-2')
  assert.deepEqual(d.lines, [])
  assert.deepEqual(d.checked, [])
  assert.equal(d.discAll, false)
  assert.equal(d.kuda, 'shop')
  assert.equal(d.cur, 'tjs')
  assert.equal(d.sub, 'add')
  assert.deepEqual(d.pay, blankPay('kassa-2'))
  assert.deepEqual(blankPay(), { method: '', paid: '', fromCash: false, sourceId: '' })
})
