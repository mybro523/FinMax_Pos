// ── Надписи на плитках главного меню (31.10.2026) ──
//
// Владелец: надписи как можно крупнее, слово целиком (не влезает — переходит на следующую
// строку), у всех плиток один размер, растут вместе с экраном; «КАССА» — в полтора раза
// крупнее; цифра в углу на надпись не налезает. 1.5.10: «чуть-чуть меньше» — на 15 % мельче
// самого крупного размера, но не мельче 11 px, если столько помещается. 1.6.4: «ещё меньше» —
// 0,65 самого крупного (на экране владельца 16,5 px вместо 21,5). Ширины слов — в em
// шрифта Inter 700 с интервалом −0,02 em, мерены на странице (canvas и страница сходятся до 0,1 %).
//
// Запуск: npm test (в папке client)
import test from 'node:test'
import assert from 'node:assert/strict'
import { hubSizes, lineCount, badgeGeom, badgeWidth, picClear, LINE, FILL, GOLD, MIN_FS, SCALE, READABLE } from '../src/lib/hubFont.js'

const SAFE = 0.99 // как в hubFont.js
const SPACE = 0.217
const INV = 8.18 // «Инвентаризация» — самое длинное русское слово
const tile = (words, badgeEm = null) => ({ words, badgeEm })
const RU = [
  tile([3.62, 5.83]), // Панель управления
  tile([3.25, 3.05]), // Смена кассы
  tile([3.07, 4.54]), // Долги клиентов
  tile([4.14, 3.51]), // История скидок
  tile([6.35, 5.67], 0.43), // Отложенные штрихкоды + значок «1»
  tile([2.89, 4.44]), // Отчёт продажи
  tile([INV]), // Инвентаризация
  tile([2.49, 4.51], 0.65), // Срок годности + значок «3»
  tile([2.89, 6.51]), // Отчёт поставщиков
  tile([5.33]), // Настройки
]
const KASSA = (w, h) => ({ w, h, words: [3.6], space: SPACE })
// Плитка на экране владельца (окно 1526 px): 238×146, поля 14/12/12 и рамка → место 212×120
const BOX = { w: 212, h: 120 }
const fltFor = (t, fs) => {
  const g = badgeGeom(fs)
  return t.badgeEm == null ? null : { w: badgeWidth(g, t.badgeEm) + g.gap, bottom: g.mt + g.bh }
}
// 1.6.4: 0,65 самого крупного (1.5.10 — 0,85), шагом 0,5 px, но не мельче 11 px, если столько помещается
const smaller = (max) => Math.max(Math.floor((max * 0.65) / 0.5) * 0.5, Math.min(max, 11))

test('самый крупный размер: самое длинное слово («Инвентаризация») во всю ширину плитки', () => {
  const r = hubSizes({ box: BOX, tiles: RU, space: SPACE, gold: null })
  assert.ok(INV * r.max <= BOX.w, `слово ${INV * r.max} px шире плитки ${BOX.w} px`)
  assert.ok(INV * (r.max + 0.5) > BOX.w * SAFE, 'размер не самый крупный из возможных')
  assert.ok(r.max >= 25 && r.max <= 26, `самый крупный на экране владельца — около 25,5 px (как в 1.5.9), а не ${r.max}`)
})

test('1.6.4: надпись — 0,65 самого крупного: на экране владельца 16,5 px (было 21,5)', () => {
  assert.equal(SCALE, 0.65)
  assert.equal(READABLE, 11)
  const r = hubSizes({ box: BOX, tiles: RU, space: SPACE, gold: KASSA(300, 120) })
  assert.equal(r.fs, smaller(r.max))
  assert.equal(r.fs, 16.5, `на экране владельца ${r.fs} px вместо 16,5`)
  const share = (INV * r.fs) / BOX.w
  assert.ok(share > 0.6 && share <= 0.65, `«Инвентаризация» занимает ${share.toFixed(3)} ширины, а не ~0,64`)
  for (const t of RU) assert.notEqual(lineCount(t.words, SPACE, r.fs, BOX.w * SAFE, fltFor(t, r.fs)), Infinity, 'какое-то слово рвётся')
  // «КАССА» уменьшилась вместе со всеми и осталась в 1,5 раза крупнее: 24,5 px вместо 32
  assert.equal(r.gold, Math.floor((r.fs * GOLD) / 0.5) * 0.5)
  assert.equal(r.gold, 24.5)
})

test('длинное название уходит на вторую строку целыми словами и не выше доли плитки', () => {
  const r = hubSizes({ box: BOX, tiles: RU, space: SPACE, gold: null })
  for (const t of RU) {
    const n = lineCount(t.words, SPACE, r.fs, BOX.w * SAFE, fltFor(t, r.fs))
    assert.ok(n >= 1 && n <= 2, `строк ${n}`)
    assert.ok(n * r.fs * LINE <= BOX.h * FILL + 1e-9, 'надпись выше допустимого')
  }
  // При 16,5 px (1.6.4) «Отложенные штрихкоды» без цифры в углу встаёт в одну строку, а с
  // цифрой — в две (цифра отнимает начало первой строки); «Панель управления» — в одну
  assert.equal(lineCount([6.35, 5.67], SPACE, r.fs, BOX.w * SAFE, null), 1)
  assert.equal(lineCount([6.35, 5.67], SPACE, r.fs, BOX.w * SAFE, fltFor(tile([6.35, 5.67], 0.43), r.fs)), 2)
  assert.equal(lineCount([3.62, 5.83], SPACE, r.fs, BOX.w * SAFE, null), 1)
})

test('надпись растёт и уменьшается вместе с плиткой — на любом экране та же пропорция', () => {
  const sizes = [
    { w: 128, h: 116 }, // 1024×768
    { w: 185, h: 116 }, // 1366×768
    { w: 212, h: 120 }, // 1526 (владелец)
    { w: 275, h: 195 }, // 1920×1080
  ].map((box) => ({ box, ...hubSizes({ box, tiles: RU, space: SPACE, gold: null }) }))
  for (let i = 1; i < sizes.length; i++) assert.ok(sizes[i].fs > sizes[i - 1].fs, 'на большем экране надпись не крупнее')
  for (const s of sizes) {
    // самый крупный — во всю ширину; надпись — 0,65 от него (шаг 0,5 px чуть сдвигает долю)
    const most = (INV * s.max) / s.box.w
    assert.ok(most > 0.95 && most <= 1, `самый крупный: доля ${most.toFixed(3)} при ${s.box.w} px`)
    assert.equal(s.fs, smaller(s.max), `при ${s.box.w} px надпись ${s.fs} px, а самый крупный ${s.max}`)
    const share = (INV * s.fs) / s.box.w
    // 1024×768: 0,65 дало бы 9,5 px — встаёт нижняя граница 11 px, доля выходит больше
    if (s.max * SCALE < READABLE) assert.equal(s.fs, READABLE, `при ${s.box.w} px — не мельче 11 px`)
    else assert.ok(share > 0.6 && share <= 0.65, `пропорция ${share.toFixed(3)} при ${s.box.w} px`)
  }
  // Размеры на экранах из заметок к 1.6.4
  assert.deepEqual(sizes.map((s) => s.fs), [11, 14, 16.5, 21])
})

test('узкий экран (планшет стоя): уменьшение не делает надпись мельче 11 px', () => {
  // место 102,7 px, как на экране 800×1280: самый крупный 11 px (рядом с цифрой) — его и оставляем
  const narrow = hubSizes({ box: { w: 102.7, h: 256 }, tiles: RU, space: SPACE, gold: null })
  assert.equal(narrow.max, 11)
  assert.equal(narrow.fs, 11)
  // самый крупный 12 px: 0,65 от него было бы 7,5 px — встаёт 11
  const tiles = [tile([INV])]
  const w12 = hubSizes({ box: { w: (INV * 12.2) / 0.99, h: 256 }, tiles, space: SPACE, gold: null })
  assert.equal(w12.max, 12)
  assert.equal(w12.fs, READABLE)
  // самый крупный и так меньше 11 px — не уменьшаем вовсе
  const w10 = hubSizes({ box: { w: (INV * 10.2) / 0.99, h: 256 }, tiles, space: SPACE, gold: null })
  assert.equal(w10.max, 10)
  assert.equal(w10.fs, 10)
})

test('«КАССА» — в полтора раза крупнее остальных, если помещается левее тележки', () => {
  const r = hubSizes({ box: BOX, tiles: RU, space: SPACE, gold: KASSA(300, 120) })
  assert.equal(r.gold, Math.floor((r.fs * GOLD) / 0.5) * 0.5)
  // тесно (узкое окно): «КАССА» меньше, но целиком левее тележки
  const tight = hubSizes({ box: BOX, tiles: RU, space: SPACE, gold: KASSA(110, 120) })
  assert.ok(tight.gold < tight.fs * GOLD)
  assert.ok(3.6 * tight.gold <= 110, '«КАССА» налезла на тележку')
})

test('цифра в углу не налезает на надпись: первое слово стоит рядом с ней целиком', () => {
  // Широкое первое слово + трёхзначное число: при самом крупном размере не влезло бы рядом
  // с цифрой — размер уменьшается, а не опускает слово под цифру
  const tiles = [tile([7.6, 3.0], 1.9), tile([INV])]
  const r = hubSizes({ box: BOX, tiles, space: SPACE, gold: null })
  const g = badgeGeom(r.fs)
  const room = BOX.w * SAFE - (badgeWidth(g, 1.9) + g.gap)
  assert.ok(7.6 * r.fs <= room, 'первое слово не помещается рядом с цифрой')
  const noBadge = hubSizes({ box: BOX, tiles: [tile([7.6, 3.0]), tile([INV])], space: SPACE, gold: null })
  assert.ok(r.max < noBadge.max && r.fs < noBadge.fs, 'с цифрой размер должен был уменьшиться')
  assert.equal(r.fs, smaller(r.max))
})

test('значок высокий (мелкий экран) — обтекание и во второй строке', () => {
  // 16 px: строка 18,4 px, значок 24 px — он закрывает и начало второй строки
  const g = badgeGeom(16)
  assert.equal(g.bh, 24)
  assert.equal(g.mt, 0)
  const flt = { w: 40, bottom: g.mt + g.bh }
  // вторая строка при обтекании уже: слово 6 em (96 px) не встаёт в 100 − 40 px
  assert.equal(lineCount([1, 6], 0.27, 16, 100, flt), Infinity)
  assert.equal(lineCount([1, 6], 0.27, 16, 100, null), 2)
})

test('низкая плитка: надпись ограничена высотой, а не шириной', () => {
  const box = { w: 380, h: 60 }
  const r = hubSizes({ box, tiles: RU, space: SPACE, gold: null })
  const most = Math.max(...RU.map((t) => lineCount(t.words, SPACE, r.fs, box.w * SAFE, fltFor(t, r.fs))))
  assert.ok(most * r.fs * LINE <= box.h * FILL + 1e-9, 'надпись выше допустимого')
  assert.ok(r.max < (box.w * SAFE) / INV, 'размер должна была ограничить высота')
  assert.equal(r.fs, smaller(r.max))
})

test('уменьшенный размер проверяется заново: слово рядом с цифрой не опускается под неё', () => {
  // Плитка ~100 px, цифра «120»: значок не мельче 24 px и не уменьшается вместе с надписью
  const box = { w: 100, h: 200 }
  const tiles = [tile([6.0, 2.0], 1.9), tile([7.0])]
  const r = hubSizes({ box, tiles, space: SPACE, gold: null })
  assert.ok(r.fs <= r.max)
  for (const t of tiles) assert.notEqual(lineCount(t.words, SPACE, r.fs, box.w * SAFE, fltFor(t, r.fs)), Infinity, 'слово не встаёт рядом с цифрой')
})

test('крошечное окно: не мельче нижней границы', () => {
  const r = hubSizes({ box: { w: 40, h: 30 }, tiles: RU, space: SPACE, gold: KASSA(30, 30) })
  assert.equal(r.max, MIN_FS)
  assert.equal(r.fs, MIN_FS)
  assert.equal(r.gold, MIN_FS)
})

// ── 17.11.2026: сайт в окне браузера — надписи как в программе на весь экран ──
// Владелец: «сайт — точь-в-точь как программа, без прокрутки, шрифт такой же большой». Экран
// 1536×864: в программе (на весь экран) плитка 290×131 — место под надпись 264×103; на сайте
// вкладки, адрес и панель задач забирают ~165 px — плитка 290×98, место 264×70.
const APP = { w: 264, h: 103 }
const SITE = { w: 264, h: 70 }
// Картинка обычной плитки на сайте: плитка без рамки 288×96, поля 14 (верх) и 12 (слева);
// как в программе — половина плитки на весь экран (129 px), прежняя — половина настоящей
const PIC_SITE = { cw: 288, ch: 96, pt: 14, px: 12, w: 264, max: Math.min(0.5 * 129, 108), min: Math.min(0.5 * 96, 108) }

test('сайт: надпись того же размера, что в программе на весь экран, а не мельче', () => {
  const app = hubSizes({ box: APP, tiles: RU, space: SPACE, gold: KASSA(450, 75) })
  const old = hubSizes({ box: SITE, tiles: RU, space: SPACE, gold: KASSA(450, 42) })
  const site = hubSizes({ box: APP, real: SITE, tiles: RU, space: SPACE, gold: KASSA(450, 42) })
  assert.equal(site.fs, app.fs, `на сайте ${site.fs} px, в программе ${app.fs}`)
  assert.equal(site.gold, app.gold, '«КАССА» на сайте не как в программе')
  assert.ok(old.fs < app.fs - 3, `прежний расчёт по низкой плитке давал ${old.fs} px — мельче программы`)
  // и встаёт в настоящую плитку
  for (const t of RU) {
    const n = lineCount(t.words, SPACE, site.fs, SITE.w * SAFE, fltFor(t, site.fs))
    assert.ok(n * site.fs * LINE <= SITE.h * FILL + 1e-9, 'надпись выше допустимого в низкой плитке')
  }
})

test('программа на весь экран: без «сайта» всё как было (картинка не считается)', () => {
  const a = hubSizes({ box: APP, tiles: RU, space: SPACE, gold: KASSA(450, 75) })
  const b = hubSizes({ box: APP, real: APP, tiles: RU, space: SPACE, gold: KASSA(450, 75), pic: PIC_SITE })
  assert.deepEqual(b, a)
  assert.equal(a.pic, null)
})

test('сайт: картинка — самая крупная, что не задевает надписи и цифру, не меньше прежней', () => {
  const r = hubSizes({ box: APP, real: SITE, tiles: RU, space: SPACE, gold: null, pic: PIC_SITE })
  assert.ok(r.pic >= PIC_SITE.min && r.pic <= PIC_SITE.max, `картинка ${r.pic} px вне ${PIC_SITE.min}–${PIC_SITE.max}`)
  assert.ok(picClear(RU, SPACE, r.fs, APP.w * SAFE, PIC_SITE, r.pic), 'картинка задевает надпись')
  if (r.pic + 1 <= PIC_SITE.max) assert.ok(!picClear(RU, SPACE, r.fs, APP.w * SAFE, PIC_SITE, r.pic + 1), 'картинка могла быть крупнее')
})

test('сайт: короткие надписи — картинка как в программе', () => {
  const short = [tile([3.25, 3.05]), tile([2.4]), tile([INV])]
  const r = hubSizes({ box: APP, real: SITE, tiles: short, space: SPACE, gold: null, pic: PIC_SITE })
  assert.equal(r.pic, Math.floor(PIC_SITE.max))
})

test('сайт: цифра в углу над картинкой — картинка ниже цифры', () => {
  // одно короткое слово и цифра: строка надписи левее картинки, мешает только цифра
  const r = hubSizes({ box: APP, real: SITE, tiles: [tile([2.4], 0.43), tile([INV])], space: SPACE, gold: null, pic: PIC_SITE })
  const g = badgeGeom(r.fs)
  const picTop = PIC_SITE.ch * 0.95 - r.pic
  assert.ok(picTop >= PIC_SITE.pt + g.mt + g.bh + 4 - 1e-9, `картинка (верх ${picTop}) заходит на цифру`)
})

test('сайт: не встаёт и прежняя картинка — надпись мельче, но не мельче прежнего расчёта', () => {
  // длинная надпись во всю ширину и в две строки — рядом с картинкой ей места нет
  const wide = [tile([7.9, 7.9]), tile([INV])]
  const floor = hubSizes({ box: SITE, tiles: wide, space: SPACE, gold: null }).fs
  const r = hubSizes({ box: APP, real: SITE, tiles: wide, space: SPACE, gold: null, pic: PIC_SITE })
  assert.ok(r.fs >= floor, `надпись ${r.fs} px мельче прежней ${floor}`)
  assert.ok(r.pic >= PIC_SITE.min, 'картинка меньше прежней')
})

test('сайт 1366×768: цифра в углу мешает и прежней картинке — надпись из-за неё не мельчает', () => {
  // программа: плитка 256×112 — место 230×84; сайт: плитка 256×83 — место 230×55
  const app = hubSizes({ box: { w: 230, h: 84 }, tiles: RU, space: SPACE, gold: null })
  const pic = { cw: 254, ch: 81, pt: 14, px: 12, w: 230, max: Math.min(0.5 * 110, 108), min: Math.min(0.5 * 81, 108) }
  const r = hubSizes({ box: { w: 230, h: 84 }, real: { w: 230, h: 55 }, tiles: RU, space: SPACE, gold: null, pic })
  assert.equal(r.fs, app.fs, `на сайте ${r.fs} px, в программе ${app.fs}`)
  // картинка — прежняя: цифра (24 px) задевает и её, как было до 17.11
  assert.equal(r.pic, pic.min)
  // строки надписи картинку не задевают
  assert.ok(picClear(RU, SPACE, r.fs, 230 * SAFE, pic, r.pic, false))
})

// ── «Размер надписей меню» выше 100 % (04.12.2026) ──
// Владелец поставил 160 % и не увидел разницы: процент был только множителем к доле, а сам
// потолок — 60 % высоты плитки — не двигался, и выше ~154 % размер переставал меняться вовсе.
// Теперь потолок растёт вместе с процентом. Проверяем именно это: что крупнее — это крупнее.
const fsAt = (menu, box = BOX) => hubSizes({ box, tiles: RU, space: SPACE, gold: null, menu }).fs

test('160 % заметно крупнее 100 % — настройка чувствуется', () => {
  const sto = fsAt(1)
  const max = fsAt(1.6)
  assert.ok(max > sto * 1.3, `160 % дало ${max} px против ${sto} px при 100 % — прибавка почти не видна`)
})

test('мёртвой зоны наверху нет: каждый шаг крупнее предыдущего', () => {
  // Раньше 155 и 160 % давали ровно то же, что 150 %: множитель упирался в единицу
  let prev = 0
  for (let m = 100; m <= 160; m += 10) {
    const fs = fsAt(m / 100)
    assert.ok(fs >= prev, `${m} % дало ${fs} px, а ${m - 10} % — ${prev} px: размер уменьшился`)
    if (m > 100) assert.ok(fs > prev, `${m} % дало тот же размер, что ${m - 10} % (${fs} px) — шаг не чувствуется`)
    prev = fs
  }
})

test('до 100 % всё как было: настройку не трогали — размер прежний', () => {
  const было = hubSizes({ box: BOX, tiles: RU, space: SPACE, gold: null })
  assert.deepEqual(hubSizes({ box: BOX, tiles: RU, space: SPACE, gold: null, menu: 1 }), было)
  assert.ok(fsAt(0.7) < было.fs, 'уменьшение по-прежнему уменьшает')
})

test('даже при 160 % надпись остаётся внутри плитки', () => {
  const fs = fsAt(1.6)
  for (const t of RU) {
    const lines = lineCount(t.words, SPACE, fs, BOX.w * SAFE, fltFor(t, fs))
    assert.ok(Number.isFinite(lines), 'слово не поместилось в строку целиком')
    assert.ok(lines * fs * LINE <= BOX.h, `надпись ${lines * fs * LINE} px выше плитки ${BOX.h} px`)
  }
})

test('«КАССА» и при крупных надписях в полтора раза крупнее и влезает', () => {
  const gold = KASSA(450, 75)
  const r = hubSizes({ box: BOX, tiles: RU, space: SPACE, gold, menu: 1.6 })
  assert.ok(r.gold > r.fs, 'КАССА должна быть крупнее остальных')
  assert.ok(r.gold <= r.fs * GOLD, 'КАССА не крупнее полутора размеров надписи')
  assert.ok(lineCount(gold.words, gold.space, r.gold, gold.w * SAFE, null) * r.gold * LINE <= gold.h, 'КАССА выше своей плитки')
})

test('крупные надписи: картинка ужимается, но не исчезает и надпись на неё не налезает', () => {
  const pic = { ...PIC_SITE, min: Math.max(28, Math.round(PIC_SITE.min * 0.6)) }
  const r = hubSizes({ box: APP, real: APP, tiles: RU, space: SPACE, gold: null, menu: 1.6, pic })
  assert.ok(r.pic != null, 'при крупных надписях картинка должна считаться')
  assert.ok(r.pic >= pic.min && r.pic <= pic.max, `картинка ${r.pic} px вне ${pic.min}–${pic.max}`)
  assert.ok(picClear(RU, SPACE, r.fs, APP.w * SAFE, pic, r.pic), 'надпись налезает на картинку')
})

test('увеличив настройку, надпись не становится мельче прежней', () => {
  const pic = { ...PIC_SITE, min: Math.max(28, Math.round(PIC_SITE.min * 0.6)) }
  const было = hubSizes({ box: APP, real: APP, tiles: RU, space: SPACE, gold: null }).fs
  const стало = hubSizes({ box: APP, real: APP, tiles: RU, space: SPACE, gold: null, menu: 1.6, pic }).fs
  assert.ok(стало >= было, `при 160 % надпись ${стало} px мельче прежних ${было} px`)
})
