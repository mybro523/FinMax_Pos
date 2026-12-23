// ── Файл товаров для весов с печатью этикеток (1.8.49) ──
//
// Весы сами считают сумму и печатают этикетку, но товары в них надо загрузить: номер,
// название и цену за килограмм. Программа весов берёт их из TXT, и формат у неё свой.
// Владелец прислал образец из своих весов — ниже он разобран по знакам. Строка — товар:
//
//   1P 0084 A 22 00084 005350 0000000000 22 000…000 ##Казы из курицы 600гр####
//   │  │    │ │  │     │      │          │  │         └ название, следом два пустых поля
//   │  │    │ │  │     │      │          │  └ 48 нулей
//   │  │    │ │  │     │      │          └ «22» — в образце одинаково во всех строках
//   │  │    │ │  │     │      └ 10 нулей (первый — «товар весовой»)
//   │  │    │ │  │     └ цена за 1 кг в дирамах, 6 цифр: 005350 — 53,50
//   │  │    │ │  └ код товара, 5 цифр: он попадёт в штрихкод этикетки
//   │  │    │ └ первые две цифры штрихкода этикетки (их же ждёт касса — lib/vesy.js)
//   │  │    └ буква-разделитель
//   │  └ номер товара в весах, 4 цифры
//   └ начало строки
//
// Номер и код в образце всегда одно и то же число, поэтому и здесь оно одно: то, что
// записано в поле «Штрихкод» весового товара. Отсюда предел — 9999.
//
// Модуль без React и без сети: его целиком проверяют тесты (test/vesy-fayl.test.js).
import { isInternalBarcode } from './barcode.js'
import { isKg, pricePerPiece } from './units.js'
import { kodVesov } from './vesy.js'

export const NOMER_MAX = 9999
export const CENA_MAX = 9999.99

const kop = (v) => Math.round((Number(v) || 0) * 100)
const nuli = (n, len) => String(n).padStart(len, '0')

// Цена за 1 кг. У товара на вес цена и так за килограмм; у мешка — своя цена за 1 кг или
// цена мешка, делённая на килограммы в нём. Та же, по которой килограмм продаёт касса
export const cenaZaKg = (p) => kop(pricePerPiece(p)) / 100

// ── Кто попадёт в файл, а кто нет и почему ──
// Причины: net — кода нет; svoy — код придумала программа (13 цифр на «2»), его можно
// заменить коротким; dlinnyy — заводской штрихкод или код с буквами; bolshe — число больше
// 9999; dva — тот же номер у другого весового товара; cena — цены нет; dorogo — цена не
// влезает в 6 цифр. mozhno — такому товару программа может дать номер сама
export const PRICHINY = {
  net: 'нет кода',
  svoy: 'код придуман программой, для весов он длинный',
  dlinnyy: 'стоит заводской или длинный штрихкод',
  bolshe: 'код больше 9999',
  dva: 'такой же номер у другого товара',
  cena: 'не указана цена',
  dorogo: 'цена за 1 кг больше 9999,99',
}

function prichinaKoda(barcode) {
  const s = String(barcode ?? '').trim()
  if (!s) return 'net'
  if (isInternalBarcode(s)) return 'svoy'
  const k = kodVesov(s)
  if (k === null) return 'dlinnyy'
  return k > NOMER_MAX ? 'bolshe' : null
}

export function razobratTovary(products) {
  // «84» и «0084» — для базы разные штрихкоды, а для весов один номер. Кто из двоих
  // лежит на весах, касса не угадает — в файл не идёт ни один. Сырьё не в счёт: касса
  // сначала ищет среди того, что продаётся (lib/vesy.js)
  const skolko = new Map()
  for (const p of products || []) {
    if (!isKg(p) || p.forSale === false || prichinaKoda(p.barcode)) continue
    const k = kodVesov(p.barcode)
    skolko.set(k, (skolko.get(k) || 0) + 1)
  }
  const goda = []
  const net = []
  for (const p of products || []) {
    // Сырьё покупателю не взвешивают — в весах ему делать нечего
    if (!isKg(p) || p.forSale === false) continue
    const cena = cenaZaKg(p)
    let why = prichinaKoda(p.barcode)
    if (!why && skolko.get(kodVesov(p.barcode)) > 1) why = 'dva'
    if (!why && !(cena > 0)) why = 'cena'
    if (!why && cena > CENA_MAX) why = 'dorogo'
    if (why) net.push({ product: p, why, mozhno: why === 'net' || why === 'svoy' })
    else goda.push({ product: p, id: p.id, nomer: kodVesov(p.barcode), name: imyaDlyaVesov(p.name), cena })
  }
  goda.sort((a, b) => a.nomer - b.nomer)
  net.sort((a, b) => String(a.product.name).localeCompare(String(b.product.name), 'ru'))
  return { goda, net }
}

// ── Строка и файл ──
// Решётка в этом формате — граница названия, перевод строки — конец товара: и то и другое
// внутри названия сломало бы строку, поэтому заменяется пробелом
export const imyaDlyaVesov = (name) =>
  [...String(name ?? '')]
    .map((ch) => (ch === '#' || ch.codePointAt(0) < 32 || ch.codePointAt(0) === 127 ? ' ' : ch))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()

const dveCifry = (v) => (/^\d{2}$/.test(String(v)) ? String(v) : '22')

export function strokaVesov({ nomer, name, cena }, prefix = '22') {
  const n = Number(nomer)
  const c = kop(cena)
  if (!Number.isInteger(n) || n < 1 || n > NOMER_MAX) throw new Error('Номер товара для весов — от 1 до 9999')
  if (!(c > 0) || c > kop(CENA_MAX)) throw new Error('Цена за 1 кг для весов — до 9999,99')
  return `1P${nuli(n, 4)}A${dveCifry(prefix)}${nuli(n, 5)}${nuli(c, 6)}${'0'.repeat(10)}22${'0'.repeat(48)}##${imyaDlyaVesov(name)}####`
}

export const tekstVesov = (goda, { prefix = '22', eol = '\r\n' } = {}) =>
  goda.map((x) => strokaVesov(x, prefix) + eol).join('')

// ── Кодировка ──
// Обычная для русских весов — Windows-1251: один знак — один байт. Таджикских букв
// (ғ ӣ қ ӯ ҳ ҷ) в ней нет, поэтому они пишутся ближайшими русскими — так названия
// и набраны в образце: «Биринчи», «Чаккаи хонаги», «Гушти мург»
export const KODIROVKI = { win: 'Windows (1251)', utf8: 'UTF-8' }
const TJ = { 'ғ': 'г', 'ӣ': 'и', 'қ': 'к', 'ӯ': 'у', 'ҳ': 'х', 'ҷ': 'ч', 'Ғ': 'Г', 'Ӣ': 'И', 'Қ': 'К', 'Ӯ': 'У', 'Ҳ': 'Х', 'Ҷ': 'Ч' }

let tablica = null
function winTablica() {
  if (tablica) return tablica
  tablica = new Map()
  const dec = new TextDecoder('windows-1251')
  for (let b = 128; b < 256; b++) {
    const ch = dec.decode(new Uint8Array([b]))
    // Одно место в таблице пустое (0x98) — там управляющий знак, а не буква
    if (ch.charCodeAt(0) > 0x9f) tablica.set(ch, b)
  }
  return tablica
}

export function vBayty(text, kod = 'win') {
  if (kod === 'utf8') return new TextEncoder().encode(text)
  const tab = winTablica()
  const out = []
  for (const raw of String(text).normalize('NFC')) {
    const ch = TJ[raw] || raw
    const c = ch.codePointAt(0)
    if (c < 128) out.push(c)
    else out.push(tab.get(ch) ?? 0x20) // знака нет в кодировке (смайлик) — пробел
  }
  return new Uint8Array(out)
}

// ── Файл, сохранённый ИЗ весов ──
// Нужен, чтобы не занять номер, под которым в весах уже лежит другой товар. Заодно из
// него видно то, чего не видно на снимке экрана: кодировка и перевод строки — берём их
// такими же. Возвращает { kod, eol, stroki: [{ nomer, kodTovara, cena, name }], neponyatno }
const STROKA = /^\d?P(\d{4})A(\d{2})(\d{5})(\d{6})\d*##(.*?)##/

export function prochitatFaylVesov(bytes) {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let text
  let kod = null
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf)
    // Одни латинские знаки в обеих кодировках одинаковы — значит, по файлу не узнать
    if (buf.some((b) => b > 127)) kod = 'utf8'
  } catch {
    text = new TextDecoder('windows-1251').decode(buf)
    kod = 'win'
  }
  const eol = text.includes('\r\n') ? '\r\n' : text.includes('\n') ? '\n' : null
  const stroki = []
  let neponyatno = 0
  for (const line of text.split(/\r\n|\n|\r/)) {
    if (!line.trim()) continue
    const m = STROKA.exec(line)
    if (!m) { neponyatno++; continue }
    stroki.push({ nomer: Number(m[1]), kodTovara: Number(m[3]), cena: Number(m[4]) / 100, name: m[5].trim() })
  }
  if (!stroki.length) throw new Error('Это не файл товаров из весов: ни одной знакомой строки в нём нет')
  return { kod, eol, stroki, neponyatno }
}

// ── Одинаковые ли названия ──
// Без регистра, лишних пробелов, точек и таджикских букв: «Помидор» и «помидор.» — одно
const klyuchImeni = (s) =>
  [...imyaDlyaVesov(s).toLowerCase()].map((ch) => TJ[ch] || ch).join('').replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/g, ' ').trim()

export const odnoImya = (a, b) => klyuchImeni(a) === klyuchImeni(b)

// Номера, под которыми в весах сейчас ДРУГОЙ товар: загрузка файла заменит его нашим
export function zamenit(goda, fayl) {
  if (!fayl) return []
  const vVesah = new Map(fayl.stroki.map((s) => [s.nomer, s.name]))
  return goda.filter((x) => vVesah.has(x.nomer) && !odnoImya(vVesah.get(x.nomer), x.name)).map((x) => ({ ...x, vVesah: vVesah.get(x.nomer) }))
}

// ── Раздать номера ──
// Свободный — тот, которого нет ни у одного товара магазина и нет в весах. Товар, который
// в весах уже лежит под тем же названием, получает СВОЙ тамошний номер: иначе он оказался
// бы в весах дважды, под старым номером и под новым.
// Возвращает [{ id, product, byl, stanet, izVesov }]; stanet null — номера кончились
export function razdatNomera(net, products, fayl) {
  const zanyato = new Set()
  for (const p of products || []) {
    const k = kodVesov(p.barcode)
    if (k !== null) zanyato.add(k)
  }
  const komu = net.filter((x) => x.mozhno)

  // Имя → номер в весах. Два товара с одним именем — непонятно, чей номер: не угадываем
  const poImeni = new Map()
  for (const s of fayl?.stroki || []) {
    const k = klyuchImeni(s.name)
    if (k) poImeni.set(k, poImeni.has(k) ? null : s.nomer)
  }
  const tezok = new Map()
  for (const p of products || []) {
    if (isKg(p)) tezok.set(klyuchImeni(p.name), (tezok.get(klyuchImeni(p.name)) || 0) + 1)
  }

  const vVesah = new Set()
  for (const s of fayl?.stroki || []) { vVesah.add(s.nomer); vVesah.add(s.kodTovara) }

  let sled = 1
  const svobodnyy = () => {
    while (sled <= NOMER_MAX && (zanyato.has(sled) || vVesah.has(sled))) sled++
    return sled <= NOMER_MAX ? sled++ : null
  }
  return komu.map(({ product }) => {
    const k = klyuchImeni(product.name)
    const svoy = tezok.get(k) === 1 ? poImeni.get(k) : null
    const izVesov = !!svoy && !zanyato.has(svoy)
    return { id: product.id, product, byl: String(product.barcode || ''), stanet: izVesov ? svoy : svobodnyy(), izVesov }
  })
}

// ── Запомнить кодировку и перевод строки на этом устройстве ──
const KEY = 'finmax_vesy_fayl'
export const FORMAT_PUSTO = { kod: 'win', eol: '\r\n' }
export function getFormat() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null')
    return { kod: v?.kod === 'utf8' ? 'utf8' : 'win', eol: v?.eol === '\n' ? '\n' : '\r\n' }
  } catch {
    return { ...FORMAT_PUSTO }
  }
}
export function saveFormat(v) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ kod: v.kod, eol: v.eol }))
  } catch {
    /* негде хранить — выберут заново */
  }
}
