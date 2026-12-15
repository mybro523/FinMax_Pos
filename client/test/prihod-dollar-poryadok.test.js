// ── Приход в долларах не зависит от порядка действий (1.8.39) ──
// Поле курса появляется в форме только ПОСЛЕ того, как строку переключили на «Доллар».
// Значит обычный порядок у человека такой: выбрал товар → нажал «Доллар» → вписал курс.
// В миг переключения курса ещё нет, пересчитывать нечего — и раньше долларовые поля
// оставались пустыми навсегда: приход проходил, но товар молча оставался сомониевым, а
// на кассе продавался по сомони. dostroitUsd закрывает эту дыру: как только курс стал
// известен, пустые долларовые поля достраиваются из сомони.
//
// Запуск: npm test (в папке client)
import test from 'node:test'
import assert from 'node:assert/strict'
import { dostroitUsd, toItem, usdPriceChanged } from '../src/lib/prihod.js'

// Строка формы так, как её видит store: сомони уже есть (цены товара), долларов ещё нет
const forma = (p = {}) => ({ cur: 'usd', base: '1200', price: '13340', usd: '', priceUsd: '', ...p })

test('курс вписали после переключения на «Доллар» — долларовые цены достраиваются из сомони', () => {
  const o = dostroitUsd(forma(), '9.2')
  assert.equal(o.priceUsd, '1450')
  assert.equal(o.usd, '130.43')
})

test('курса ещё нет — не достраиваем: делить на ноль нечего', () => {
  const o = forma()
  assert.equal(dostroitUsd(o, ''), o)
  assert.equal(dostroitUsd(o, '0'), o)
})

test('строка в сомони — доллары не достраиваем даже при известном курсе', () => {
  const o = forma({ cur: 'tjs' })
  assert.equal(dostroitUsd(o, '9.2'), o)
})

test('вписанное человеком всегда главнее: заполненные долларовые поля не трогаем', () => {
  const o = dostroitUsd(forma({ usd: '1000', priceUsd: '1500' }), '9.2')
  assert.equal(o.usd, '1000')
  assert.equal(o.priceUsd, '1500')
})

test('цены в сомони нет — достраивать нечего, поле остаётся пустым', () => {
  const o = dostroitUsd(forma({ base: '', price: '' }), '9.2')
  assert.equal(o.usd, '')
  assert.equal(o.priceUsd, '')
})

test('пустой строки нет — помощник не падает', () => {
  assert.equal(dostroitUsd(null, '9.2'), null)
  assert.equal(dostroitUsd(undefined, '9.2'), undefined)
})

test('после достройки товар становится долларовым: цена продажи уходит на сервер', () => {
  // Было (жалоба владельца): долларовая цена пуста → цена продажи не отправляется,
  // сервер смотрит на priceUsd только у строк с ценой продажи — товар остаётся в сомони
  const bylo = { cur: 'usd', base: '1200', price: '13340', price0: 13340, usd: '130.43', priceUsd: '', priceUsd0: null }
  assert.equal(usdPriceChanged(bylo), false)
  assert.equal(toItem(bylo, '9.2').price, undefined)

  // Стало: курс достроил долларовую цену — цена продажи уходит вместе с priceUsd
  const stalo = { ...dostroitUsd(bylo, '9.2'), price0: 13340, priceUsd0: null }
  assert.equal(usdPriceChanged(stalo), true)
  const it = toItem(stalo, '9.2')
  assert.equal(it.currency, 'usd')
  assert.equal(it.rate, 9.2)
  assert.equal(it.priceUsd, 1450)
  assert.equal(it.price, 13340)
})

test('долларовый товар: своя долларовая цена остаётся, её не переписываем', () => {
  // priceUsd у такой строки подставлен из карточки (priceUsd0) — достраивать нечего
  const o = dostroitUsd({ cur: 'usd', base: '1200', price: '13340', usd: '', priceUsd: '1450', priceUsd0: 1450 }, '10')
  assert.equal(o.priceUsd, '1450')
})
