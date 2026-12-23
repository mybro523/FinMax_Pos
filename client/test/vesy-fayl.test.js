// Файл товаров для весов (1.8.49): строки — знак в знак как в образце, который прислал
// владелец из своих весов; кто попадает в файл; раздача номеров, не задевающая чужие.
// Запуск: npm test (в папке client)
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  CENA_MAX, cenaZaKg, imyaDlyaVesov, odnoImya, prochitatFaylVesov, razdatNomera, razobratTovary, strokaVesov, tekstVesov, vBayty, zamenit,
} from '../src/lib/vesyFayl.js'
import { kodVesov, parseVesEtiketku, productPoVesKodu } from '../src/lib/vesy.js'
import { ean13CheckDigit } from '../src/lib/barcode.js'

const kg = (id, name, barcode, price, x = {}) => ({ id, name, barcode, price, unit: 'кг', unitsPerPack: 1000, ...x })
const win = (bytes) => new TextDecoder('windows-1251').decode(bytes)

// Переписано со снимка файла весов руками, целиком — 80 знаков до названия
const OBRAZEC = [
  '1P0300A2200300003300000000000022000000000000000000000000000000000000000000000000##Сыр Янтарный####',
  '1P0084A2200084005350000000000022000000000000000000000000000000000000000000000000##Казы из курицы 600гр####',
  '1P0204A2200204001670000000000022000000000000000000000000000000000000000000000000##Наботи Шиша вес.####',
  '1P0041A2200041011000000000000022000000000000000000000000000000000000000000000000##Конф. Чернослив и абрикос в глазури вес.####',
  '1P3555A2203555009000000000000022000000000000000000000000000000000000000000000000##Панир Душанбе####',
]

test('строка файла — знак в знак как в образце из весов', () => {
  for (const s of OBRAZEC) assert.equal(s.indexOf('##'), 80, 'образец переписан верно')
  assert.equal(strokaVesov({ nomer: 300, name: 'Сыр Янтарный', cena: 33 }), OBRAZEC[0])
  assert.equal(strokaVesov({ nomer: 84, name: 'Казы из курицы 600гр', cena: 53.5 }), OBRAZEC[1], 'дирамы')
  assert.equal(strokaVesov({ nomer: 204, name: 'Наботи Шиша вес.', cena: 16.7 }), OBRAZEC[2])
  assert.equal(strokaVesov({ nomer: 41, name: 'Конф. Чернослив и абрикос в глазури вес.', cena: 110 }), OBRAZEC[3])
  assert.equal(strokaVesov({ nomer: 3555, name: 'Панир Душанбе', cena: 90 }), OBRAZEC[4])
})

test('края: самый большой номер и цена влезают, больше — отказ, а не сдвиг строки', () => {
  const s = strokaVesov({ nomer: 9999, name: 'X', cena: CENA_MAX })
  assert.equal(s.slice(0, 20), '1P9999A2209999999999')
  assert.equal(s.indexOf('##'), 80)
  for (const bad of [{ nomer: 10000, cena: 1 }, { nomer: 0, cena: 1 }, { nomer: 1.5, cena: 1 }, { nomer: 1, cena: 10000 }, { nomer: 1, cena: 0 }, { nomer: 1, cena: NaN }]) {
    assert.throws(() => strokaVesov({ name: 'X', ...bad }), JSON.stringify(bad))
  }
  // Копейки не теряются на дробях двоичного счёта
  assert.equal(strokaVesov({ nomer: 1, name: 'X', cena: 1.15 }).slice(14, 20), '000115')
  assert.equal(strokaVesov({ nomer: 1, name: 'X', cena: 0.29 }).slice(14, 20), '000029')
})

test('название не ломает строку: решётка и перевод строки — пробелом', () => {
  assert.equal(imyaDlyaVesov(' Сыр #1\r\nтвёрдый\t45% '), 'Сыр 1 твёрдый 45%')
  assert.equal(strokaVesov({ nomer: 1, name: 'А##Б####', cena: 1 }).slice(80), '##А Б####')
})

test('в файл идут только весовые: штучные и сырьё — нет, мешок — ценой за килограмм', () => {
  const { goda, net } = razobratTovary([
    kg('a', 'Сахар', '8', 13),
    { id: 'b', name: 'Кола', barcode: '9', price: 10, unit: 'шт', unitsPerPack: 1 },
    { id: 'l', name: 'Масло', barcode: '11', price: 10, unit: 'л', unitsPerPack: 1000 },
    kg('c', 'Мука для цеха', '10', 5, { forSale: false }),
    kg('d', 'Мука', '7', 190, { unit: 'мешок', unitsPerPack: 50000, piecePrice: 4 }),
    kg('e', 'Рис', '6', 500, { unit: 'мешок', unitsPerPack: 50000 }),
  ])
  assert.deepEqual(net, [])
  assert.deepEqual(goda.map((x) => [x.nomer, x.name, x.cena]), [[6, 'Рис', 10], [7, 'Мука', 4], [8, 'Сахар', 13]], 'по порядку номеров')
  assert.equal(cenaZaKg(kg('z', 'z', '1', 53.5)), 53.5)
})

test('кто не попал — с причиной', () => {
  const { goda, net } = razobratTovary([
    kg('1', 'а придуман', '2123456789012', 5),
    kg('2', 'б заводской', '4870204010060', 5),
    kg('3', 'в буквы', 'SAHAR', 5),
    kg('4', 'г большой', '12345', 5),
    kg('5', 'д двойник', '84', 5),
    kg('6', 'е двойник', '0084', 5),
    kg('7', 'ж без цены', '70', 0),
    kg('8', 'з дорогой', '71', 10000),
    kg('9', 'и пустой', '', 5),
    kg('10', 'к годный', '00072', 5),
  ])
  assert.deepEqual(net.map((x) => [x.product.id, x.why, x.mozhno]), [
    ['1', 'svoy', true], ['2', 'dlinnyy', false], ['3', 'dlinnyy', false], ['4', 'bolshe', false],
    ['5', 'dva', false], ['6', 'dva', false], ['7', 'cena', false], ['8', 'dorogo', false], ['9', 'net', true],
  ])
  assert.deepEqual(goda.map((x) => x.nomer), [72])
})

test('файл: по строке на товар, CRLF, Windows-1251 — байт на знак', () => {
  const { goda } = razobratTovary([kg('a', 'Казы из курицы 600гр', '84', 53.5), kg('b', 'Сыр Янтарный', '300', 33)])
  const bytes = vBayty(tekstVesov(goda))
  assert.equal(win(bytes), OBRAZEC[1] + '\r\n' + OBRAZEC[0] + '\r\n')
  assert.equal(bytes.length, OBRAZEC[0].length + OBRAZEC[1].length + 4)
  assert.equal(new TextDecoder().decode(vBayty(tekstVesov(goda, { eol: '\n' }), 'utf8')), OBRAZEC[1] + '\n' + OBRAZEC[0] + '\n')
  assert.equal(tekstVesov(goda, { prefix: '21' }).slice(6, 14), 'A2100084', 'первые цифры — из настройки весов')
})

test('таджикские буквы — ближайшими русскими, прочие знаки не сдвигают строку', () => {
  assert.equal(win(vBayty('Гӯшти мурғ, биринҷ, қанд, ҳалво, чаккаи хонагӣ')), 'Гушти мург, биринч, канд, халво, чаккаи хонаги')
  assert.equal(win(vBayty('ҒӢҚӮҲҶ')), 'ГИКУХЧ')
  assert.equal(win(vBayty('Ёж «Ё» № 5 — 20°')), 'Ёж «Ё» № 5 — 20°')
  assert.equal(win(vBayty('Сыр 🧀!')), 'Сыр  !')
  assert.equal(win(vBayty('и\u0306од')), 'йод', 'буква из двух знаков — одна')
})

test('файл из весов читается: номера, названия, кодировка и перевод строки', () => {
  const a = prochitatFaylVesov(vBayty(OBRAZEC.join('\r\n') + '\r\n'))
  assert.equal(a.kod, 'win')
  assert.equal(a.eol, '\r\n')
  assert.equal(a.neponyatno, 0)
  assert.deepEqual(a.stroki[1], { nomer: 84, kodTovara: 84, cena: 53.5, name: 'Казы из курицы 600гр' })
  const b = prochitatFaylVesov(new TextEncoder().encode('\uFEFF' + OBRAZEC.join('\n') + '\nмусор\n'))
  assert.equal(b.kod, 'utf8')
  assert.equal(b.eol, '\n')
  assert.equal(b.stroki.length, 5)
  assert.equal(b.neponyatno, 1, 'о чужой строке скажем человеку')
  assert.equal(prochitatFaylVesov(vBayty(strokaVesov({ nomer: 1, name: 'Tea', cena: 1 }))).kod, null, 'по одной латинице кодировку не узнать')
  assert.throws(() => prochitatFaylVesov(vBayty('Просто текст')), /не файл товаров/)
  assert.throws(() => prochitatFaylVesov(new Uint8Array(0)), /не файл товаров/)
})

test('раздача: чужих номеров не занимает ни в магазине, ни в весах', () => {
  const products = [
    kg('a', 'Чай', '1', 5),
    { id: 's', name: 'Штучный с коротким кодом', barcode: '0003', unit: 'шт', unitsPerPack: 1, price: 1 },
    kg('r', 'Сырьё', '4', 5, { forSale: false }),
    kg('n1', 'Абрикос', '2000000000015', 5),
    kg('n2', 'Банан', '2000000000022', 5),
    kg('z', 'Заводской', '4870204010060', 5),
  ]
  const { net } = razobratTovary(products)
  const fayl = { stroki: [{ nomer: 2, kodTovara: 5, name: 'Киви', cena: 1 }, { nomer: 6, kodTovara: 6, name: 'Лимон', cena: 1 }] }
  const plan = razdatNomera(net, products, fayl)
  assert.deepEqual(plan.map((x) => [x.id, x.byl, x.stanet]), [['n1', '2000000000015', 7], ['n2', '2000000000022', 8]], '1,3,4 — в магазине, 2,5,6 — в весах; заводской не тронут')
})

test('раздача: товар, который в весах уже есть под тем же названием, получает свой тамошний номер', () => {
  const products = [kg('p', 'Помидор', '2000000000015', 5), kg('b1', 'Банан', '2000000000022', 5), kg('b2', 'банан.', '2000000000039', 5), kg('l', 'Лимон', '2000000000046', 5), kg('x', 'Чай', '998', 5)]
  const fayl = { stroki: [{ nomer: 28, kodTovara: 28, name: ' ПОМИДОР. ', cena: 1 }, { nomer: 77, kodTovara: 77, name: 'Банан', cena: 1 }, { nomer: 998, kodTovara: 998, name: 'Лимон', cena: 1 }] }
  const plan = Object.fromEntries(razdatNomera(razobratTovary(products).net, products, fayl).map((x) => [x.id, [x.stanet, x.izVesov]]))
  assert.deepEqual(plan.p, [28, true])
  assert.deepEqual([plan.b1, plan.b2], [[1, false], [2, false]], 'двое тёзок — чей номер, не угадываем')
  assert.deepEqual(plan.l, [3, false], 'его номер в магазине уже занят чаем')
  assert.equal(odnoImya('Гӯшти мурғ', 'гушти  мург.'), true)
})

test('раздача: номера кончились — null, а не 10000', () => {
  const zanyatye = Array.from({ length: 9998 }, (_, i) => kg('k' + i, 'т' + i, String(i + 1), 1))
  const products = [...zanyatye, kg('n1', 'А', '', 1), kg('n2', 'Б', '', 1)]
  assert.deepEqual(razdatNomera(razobratTovary(products).net, products, null).map((x) => x.stanet), [9999, null])
})

test('предупреждение: под номером в весах другой товар', () => {
  const { goda } = razobratTovary([kg('a', 'Чай', '84', 5), kg('b', 'Сыр Янтарный', '300', 33), kg('c', 'Новый', '5', 1)])
  const fayl = prochitatFaylVesov(vBayty(OBRAZEC.join('\r\n')))
  assert.deepEqual(zamenit(goda, fayl).map((x) => [x.nomer, x.name, x.vVesah]), [[84, 'Чай', 'Казы из курицы 600гр']])
  assert.deepEqual(zamenit(goda, null), [])
})

test('круг замкнут: этикетка с выгруженным кодом находит на кассе тот же товар', () => {
  const products = [kg('a', 'Казы', '0084', 53.5), kg('b', 'Сахар', '8', 13), kg('c', 'Панир', '03555', 90)]
  const CFG = { on: true, prefix: '22', codeLen: 5 }
  for (const s of tekstVesov(razobratTovary(products).goda).trim().split('\r\n')) {
    // Весы печатают: первые цифры и код из файла + вес в граммах + контрольная
    const body = s.slice(7, 14) + '01250'
    const ves = parseVesEtiketku(body + ean13CheckDigit(body), CFG)
    assert.equal(ves.grams, 1250)
    assert.equal(imyaDlyaVesov(productPoVesKodu(products, ves.code).name), s.slice(82, -4))
  }
})

test('касса: «84», «0084» и «00084» в карточке — один номер, штучный и сырьё не подставляются', () => {
  for (const b of ['84', '084', '0084', '00084']) assert.equal(productPoVesKodu([kg('a', 'Казы', b, 1)], '00084')?.id, 'a', b)
  assert.equal(productPoVesKodu([kg('r', 'Сырьё', '84', 1, { forSale: false }), kg('a', 'Казы', '0084', 1)], '00084').id, 'a')
  assert.equal(productPoVesKodu([kg('a', 'Казы', '4870204010060', 1)], '00084'), null)
  assert.equal(kodVesov('00000'), null)
  assert.equal(kodVesov('8 4'), null)
})

test('кнопка стоит в «Товарах» и в настройках весов и закрыта правом на выгрузку', () => {
  const src = (p) => readFileSync(new URL('../src/' + p, import.meta.url), 'utf8')
  assert.match(src('pages/Products.jsx'), /estKg && <VesyKnopka/)
  assert.match(src('components/VesyPanel.jsx'), /<VesyKnopka/)
  assert.match(src('components/VesyKnopka.jsx'), /if \(!can\('export\.data'\)\) return null/)
  assert.match(src('components/VesyVygruzka.jsx'), /kandidaty\.length > 0 && can\('products\.edit'\)/)
})
