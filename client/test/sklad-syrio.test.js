// ── Склад сырья: два склада вместо одного (1.8.43) ──
//
// Решение владельца: на складе остаются только товары, а запас сырья живёт своим
// разделом меню. Экран у них один (pages/Sklad.jsx) — разный только отбор строк и
// надписи, поэтому важно, чтобы отбор и адрес не разъехались:
//   • адрес /sklad-syrio принадлежит СРАЗУ двум модулям — «Складу» и «Сырью»;
//   • на складе товаров сырья нет, на складе сырья нет товаров;
//   • приход торта смотрит на остаток «Сырья», а не на склад.
//
// Запуск: npm test (в папке client)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { routeOn } from '../src/lib/moduli.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (p) => readFileSync(join(ROOT, p), 'utf8')

const owner = (off = []) => ({ role: 'founder', modulesOff: off })

test('адрес склада сырья закрыт и без «Склада», и без «Сырья»', () => {
  assert.equal(routeOn(owner(), '/sklad-syrio'), true)
  assert.equal(routeOn(owner(['sklad']), '/sklad-syrio'), false)
  assert.equal(routeOn(owner(['raw']), '/sklad-syrio'), false)
  // Обычный склад от «Сырья» не зависит: товарный запас есть и без него
  assert.equal(routeOn(owner(['raw']), '/sklad'), true)
  assert.equal(routeOn(owner(['sklad']), '/sklad'), false)
})

test('склад сырья — тот же экран склада, открыт по праву «Склад: просмотр»', () => {
  const app = read('src/App.jsx')
  // 1.8.48: нужны оба права — «Склад: просмотр» и «Сырьё: разделы…»
  assert.match(app, /path="\/sklad-syrio" element=\{guarded2\('sklad\.view', 'raw\.view', <Sklad raw \/>\)\}/)
  const nav = read('src/components/Layout.jsx')
  assert.match(nav, /to: '\/sklad-syrio'[^\n]*perm: 'sklad\.view'/)
})

test('отбор строк: на складе сырья — только сырьё, на складе товаров — только товары', () => {
  // Отбор написан один раз и для строк склада, и для поиска в «Поправить остаток»:
  // иначе правка завела бы строку не в тот раздел
  const src = read('src/pages/Sklad.jsx')
  const otbory = src.match(/raw \? r\.product\.forSale === false : r\.product\.forSale !== false/g) || []
  assert.equal(otbory.length, 1, 'отбор строк склада по «не для продажи» пропал')
  const spravochnik = src.match(/raw \? p\.forSale === false : p\.forSale !== false/g) || []
  assert.equal(spravochnik.length, 1, 'поиск товара в «Поправить остаток» отбирает не то')
  // Модуль «Сырьё» выключен — склад один, как было: иначе товары «не для продажи»
  // пропали бы со склада совсем
  assert.match(src, /if \(!rawOn\) return vse/)
})

test('приход торта смотрит на остаток «Сырья», а не на склад', () => {
  const src = read('src/pages/prihod/NewArrival.jsx')
  // Остаток в работе берётся из карточки товара (stockUnits), склад здесь ни при чём
  assert.match(src, /const vRabote = \(id\) => Math\.max\(0, Math\.trunc\(stockUnits\(byId\.get\(id\)\)\)\)/)
  assert.ok(!src.includes("useCollectionIf('skladBatches'"), 'техкарта в приходе снова читает склад')
  // И подсказка, что делать, если не хватило
  assert.match(src, /Перенесите недостающее со склада сырья в «Сырьё»\./)
})

test('«Куда» в сырьевой накладной: «В сырьё» стоит первым, то есть по умолчанию', () => {
  const src = read('src/pages/prihod/NewArrival.jsx')
  const i = src.indexOf('const KNOPKI = syrio')
  assert.ok(i > 0, 'выбор «Куда» больше не различает сырьевую накладную')
  const blok = src.slice(i, i + 400)
  assert.ok(blok.indexOf("'shop'") < blok.indexOf("'sklad'"), '«В сырьё» должно стоять первым — это умолчание')
  assert.match(blok, /tr\('В сырьё'\)/)
  assert.match(blok, /tr\('На склад сырья'\)/)
})

test('«Приход со своего склада» в приходе товара сырья не показывает', () => {
  // Сырьё переносят в работу в своём разделе, а не отсюда
  const src = read('src/pages/Arrivals.jsx')
  assert.match(src, /return rawOn \? vse\.filter\(\(r\) => r\.product\.forSale !== false\) : vse/)
})
