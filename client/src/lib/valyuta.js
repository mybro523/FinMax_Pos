// ── Доллар в цене товара (1.8.37) ──
//
// Товар можно продавать по доллару: у карточки есть priceUsd — розничная цена в долларах.
// Обычная цена (price, сомони) у такого товара тоже есть — это снимок по курсу последнего
// прихода: по нему печатают ценники и считают стоимость остатка. А на кассе цена берётся
// в долларах и переводится в сомони по курсу ЧЕКА — курс кассир видит и может поправить.
//
// Чек от этого становится двухвалютным: сомониевые строки считаются в один итог,
// долларовые — в другой, в долларах. Складывать их нельзя — это разные деньги и разные
// ящики, поэтому и платят за них отдельно (payment и paymentUsd). Решение владельца
// 12.12.2026: «Два итога: отдельно $ и отдельно сомони».
//
// Долг ведётся только в сомони: долларовую часть чека в долг не берут. Возврат долларовой
// строки считается в сомони по курсу того же чека — покупатель получает ровно то, что
// заплатил, а касса и Z-отчёт остаются в одной валюте.

// ── Сообщения про доллар ──
// Слово в слово как на сервере (sales.service.ts) и в кассе без связи (local/ops/sale.mjs):
// кассир видит одно и то же, где бы ни пробил чек
export const NUZHEN_KURS = 'В чеке есть товар по доллару — укажите курс'
export const DOLG_TOLKO_SOMONI = 'Долларовую часть в долг не берут — за неё надо заплатить'

const num = (v) => Number(v) || 0
const kop = (v) => Math.round((num(v) + Number.EPSILON) * 100) / 100

// Товар продаётся по доллару: у карточки задана цена в долларах больше нуля. Ноль — это
// «цены нет»: иначе товар ушёл бы с кассы за 0 долларов (так же считают сервер и касса)
export const tovarVUsd = (p) => Number(p?.priceUsd) > 0

// Строка корзины или чека продана по доллару: валюта — снимок на момент продажи.
// Смотрим именно на неё, а не на карточку: цену товара могли перевести в сомони уже
// после чека, и старый чек не должен от этого поменяться
export const strokaVUsd = (i) => i?.currency === 'usd'

// Цена, по которой товар уходит с кассы: у долларового — в долларах, у обычного — в сомони
export const cenaTovara = (p) => (tovarVUsd(p) ? num(p.priceUsd) : num(p?.price))

// ── Цены строки корзины ──
// Одно место на всю кассу: по карточке товара — валюта строки, цена и цена штуки.
// У долларового товара своей цены штуки не бывает: штука стоит доллар за упаковку / штук
// в упаковке. Так же считают сервер (sales.service) и касса без связи (local/ops/sale)
export const cenyStroki = (p) =>
  tovarVUsd(p)
    ? { currency: 'usd', price: num(p.priceUsd), piecePrice: null }
    : { currency: '', price: num(p?.price), piecePrice: p?.piecePrice ?? null }

// Сумма в долларах — короткой строкой, как money() пишет сомони
const USD_NF = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })
export const dollary = (v) => '$' + USD_NF.format(kop(v))

// ── Весь чек в сомони ──
// Там, где отчёт ведётся в сомони и нужна одна цифра (графики, выгрузки, итоги за день),
// долларовая часть переводится по курсу СВОЕГО чека. Так же считает periodFinance
export const chekVSomoni = (sale) => kop(num(sale?.total) + num(sale?.totalUsd) * num(sale?.rate))

// ── Сумма чека для списков и подтверждений ──
// У двухвалютного чека одной суммы не бывает: показываем сомониевую и долларовую части
// рядом. money — как магазин пишет сомони (db/store): сюда его передают, чтобы этот файл
// оставался чистым расчётом и проверялся без окна
export const summaCheka = (sale, money) => {
  const tjs = num(sale?.total)
  const usd = num(sale?.totalUsd)
  return usd > 0 ? (tjs > 0 ? `${money(tjs)} + ${dollary(usd)}` : dollary(usd)) : money(tjs)
}

// Курс: больше нуля и в разумных пределах (тот же потолок, что у прихода). Негодный — ноль
export const MAX_RATE = 100000
export const kursNum = (v) => {
  const n = Number(String(v ?? '').replace(',', '.')) || 0
  return n > 0 && n <= MAX_RATE ? n : 0
}

// Доллары → сомони и обратно. Без курса — ноль: пересчитать нечем
export const usdVSomoni = (usd, rate) => kop(Math.max(0, num(usd)) * kursNum(rate))
export const somoniVUsd = (tjs, rate) => {
  const r = kursNum(rate)
  return r > 0 ? kop(Math.max(0, num(tjs)) / r) : 0
}

// Сколько строк корзины идут по доллару
export const estUsd = (cart) => (Array.isArray(cart) ? cart.some(strokaVUsd) : false)

// ── Два итога чека ──
// summaStroki — чем считать сумму строки (lib/units: lineNet). Возвращает { tjs, usd }:
// сомониевая часть и долларовая, каждая в своей валюте
export function itogi(cart, summaStroki) {
  let tjs = 0
  let usd = 0
  for (const i of Array.isArray(cart) ? cart : []) {
    const s = num(summaStroki(i))
    if (strokaVUsd(i)) usd += s
    else tjs += s
  }
  return { tjs: kop(tjs), usd: kop(usd) }
}

// Запомненный курс: кассир вводит его один раз, дальше он подставляется сам (решение
// владельца 12.12.2026). Своя запись у каждого магазина — курс у них разный
const KLYUCH = (code) => 'apteka_kurs_' + (code || 'net')
export function chitatKurs(code) {
  try {
    return localStorage.getItem(KLYUCH(code)) || ''
  } catch {
    return ''
  }
}
export function pisatKurs(code, value) {
  try {
    const k = kursNum(value)
    if (k > 0) localStorage.setItem(KLYUCH(code), String(k))
  } catch {
    /* приватный режим — курс просто не запомнится */
  }
}
