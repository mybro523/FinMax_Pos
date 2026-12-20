import { useSyncExternalStore } from 'react'
import { getUser } from '../../db/auth'
import { dostroitUsd, rateNum, tjsToUsd, usdToTjs } from '../../lib/prihod'
import { blankPay, smenaRejima } from '../../lib/prihodDraft'

export { stashLines } from '../../lib/prihodDraft'

// ── Приход, начатый, но ещё не оформленный ──
// Новый приход — вкладка экрана, а не всплывающее окно. Раньше окно закрывалось от
// Esc или щелчка мимо — и набранная накладная пропадала целиком. Теперь черновик
// живёт здесь, в памяти программы, а не в самом экране: переключились на
// «Поступления», ушли в кассу и вернулись — строки на месте.
//
// На диск черновик не пишется намеренно: данные магазина в браузере не хранятся.
// Закрыли программу (вкладку сайта) — черновика нет. Он привязан к сотруднику и
// магазину: вошёл другой человек — начинает с чистого листа, чужую накладную не видит.
//
// Здесь же — что выбрано на экране: поставщик слева (он же поставщик нового прихода),
// открытая вкладка и вкладка формы под таблицей. Вернулись в раздел — всё как было.

export const blankForm = () => ({
  productId: '', // товар, выбранный в форме
  code: '', // поле «Штрихкод»: отсканированный или вписанный код
  q: '', // поле «Наименование»: название выбранного товара или то, что набрали для поиска
  qty: '1',
  pieces: '',
  base: '', // цена поставщика за упаковку (до скидки), ВСЕГДА в сомони
  // Накладная в долларах (1.8.26): что вписали в валюте. base при этом — пересчёт по курсу.
  // Пусто — цену вводили прямо в сомони
  usd: '',
  disc: '', // скидка поставщика, %
  price: '', // цена продажи
  price0: 0, // цена продажи до прихода
  // ── Валюта строки (1.8.37) ──
  // Какой валютой вводят ЭТУ строку и розничная цена в долларах. Переключатель стоит в
  // самой форме: телефон вводят по доллару, воду — по сомони, обе в одной накладной
  cur: 'tjs',
  priceUsd: '',
  priceUsd0: null, // цена в долларах до прихода (null — товар был сомониевым)
  piece: '', // своя цена за 1 шт (1.5.11): пусто — по расчёту (цена / штук в упаковке)
  piece0: null, // своя цена штуки до прихода (null — своей не было)
  mk: null, // наценка, пока её вписывают
  expiryDate: '',
  editKey: '', // строка таблицы, открытая в форме для правки
  // Поле «Кол-во в упаковке» (1.5.12): null — как в карточке (не трогали); иначе — что
  // вписали: штук в упаковке, у весового — кг в мешке (пусто — на вес). Упаковку можно
  // поменять и у товара из базы — карточка получит её при проведении прихода
  pack: null,
  // Количество набрали руками (а не «1» по умолчанию): при переходе весового «на вес» ↔ «в
  // мешке» набранное переводится из килограммов в мешки, а «1» по умолчанию — нет
  qtyTouched: false,
  // Упаковку сменили у товара с ценами: прежние цены были за прежнюю упаковку (scale — перевести)
  // или уже за новую (keep). Пока не ответили, строку не добавить (lib/prihod, packAsk)
  packScale: null,
  // Новый товар: кода или названия нет в базе — товар заводится прямо из формы
  // («Завести и добавить»). Его единица и категория; упаковка — в поле pack
  nov: false,
  // По умолчанию — штуки (17.11.2026, просьба владельца)
  novUnit: 'шт',
  novCat: '',
  // Состав нового товара (1.8.7): строки { ingredientId, units, qty }. Задан — товар
  // составной, остаток ему не начисляется (у составного своего остатка нет)
  // Состав задан — товар делается заранее (1.8.45): остаток у него свой, а сырьё
  // спишется, когда приход проведут. Поля «когда списывается сырьё» тут больше нет —
  // режим считается по самому составу (lib/recipe, recipeModeFor)
  recipe: [],
  // Новый товар — сырьё (не для продажи, скрыт из кассы). 1.8.8
  novRaw: false,
  // Полная карточка нового товара прямо в приходе (1.8.17): те же поля, что в «Товарах» —
  // вид (тип), дозировка, мин. остаток, фото, аналоги
  novType: '',
  novDosage: '',
  novMinStock: '',
  novImage: '',
  novAnalogs: [],
})

// ── Возврат поставщику, начатый, но не оформленный ──
// Строки (lib/prihod.js: retLineFromProduct), форма добавления, как поставщик вернул
// деньги (debt · cash · own · card) и причина
export const blankRetForm = () => ({ productId: '', code: '', q: '', qty: '1', pieces: '', price: '', editKey: '' })
const blankRet = (sourceId = '') => ({ lines: [], form: blankRetForm(), refund: '', note: '', sourceId })

const blank = (owner = '') => ({
  owner,
  supplierId: '',
  period: null, // период сверху; пусто — текущий месяц
  tab: 'journal', // journal · new · newRaw · balance · reports
  sub: 'add', // add · sel · finish — вкладка под таблицей
  lines: [],
  checked: [], // отмеченные галочкой строки
  discAll: false, // скидка «на все товары»
  form: blankForm(),
  pay: blankPay(),
  flash: '', // строка, которую только что добавили или нашли сканером
  ret: blankRet(), // возврат поставщику (вкладка «Возврат»)
  // Склад (1.8.0): куда кладётся новый приход — 'shop' (магазин) или 'sklad' (склад).
  // Не запоминается: после проведения снова «Магазин»
  kuda: 'shop',
  // ── Валюта накладной (1.8.26) ──
  // 'tjs' — цены поставщика вводят в сомони (как было), 'usd' — в долларах по курсу.
  // В базе и во всех расчётах всегда сомони: курс только пересчитывает ввод.
  cur: 'tjs',
  rate: '', // курс доллара к сомони, например 9.20
  // Слева выбран «Свой склад»: экран прихода — перенос со склада в магазин
  svoySklad: false,
  // Какая накладная сейчас в работе: 'tovar' или 'syrio' (1.8.30)
  rejim: 'tovar',
  // Отложенная накладная — та, что не в работе. null — её ещё не начинали
  stash: null,
})

// Переключили вкладку «Новое поступление» ⇄ «Приход сырья» — накладные меняются
// местами (lib/prihodDraft.js: там же и список полей накладной)
export function setRejim(rejim) {
  setPrihod((s) => smenaRejima(s, rejim, blankForm()))
}

let state = blank()
const subs = new Set()
const ownerNow = () => {
  const u = getUser()
  return u ? `${u.id}:${u.pharmacy?.id || u.pharmacy?.name || ''}` : ''
}

// Сменился сотрудник или магазин — черновик прежнего не показываем
function snapshot() {
  const owner = ownerNow()
  if (state.owner !== owner) state = blank(owner)
  return state
}
function subscribe(cb) {
  subs.add(cb)
  return () => subs.delete(cb)
}

export function usePrihod() {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}
export const getPrihod = snapshot

// patch — объект или функция от нынешнего состояния
export function setPrihod(patch) {
  const s = snapshot()
  state = { ...s, ...(typeof patch === 'function' ? patch(s) : patch) }
  subs.forEach((f) => f())
}
export const setForm = (patch) => setPrihod((s) => ({ form: { ...s.form, ...(typeof patch === 'function' ? patch(s.form) : patch) } }))
export const setPay = (patch) => setPrihod((s) => ({ pay: { ...s.pay, ...patch } }))

// Приход оформлен — чистый лист. Выбранный поставщик и касса оплаты остаются:
// следующую накладную того же поставщика часто принимают сразу
export function resetDraft() {
  setPrihod((s) => ({ lines: [], checked: [], discAll: false, form: blankForm(), pay: blankPay(s.pay.sourceId), sub: 'add', flash: '', kuda: 'shop' }))
}

// ── Валюта накладной (1.8.26) ──
// Цену поставщика можно вводить в долларах. В базе и во всех расчётах всегда сомони:
// курс только пересчитывает ввод. Рядом с ценой в сомони (base) у строки лежит и то, что
// вписали в валюте (usd), — поэтому, поправив курс, пересчитываем ВСЕ строки, а не только
// новые: иначе накладная осталась бы наполовину по старому курсу
// С 1.8.37 так же пересчитывается и розничная цена, вписанная в долларах
const reUsd = (o, rate) => {
  let next = o
  if (String(o.usd ?? '').trim() !== '') next = { ...next, base: String(usdToTjs(o.usd, rate)) }
  if (String(o.priceUsd ?? '').trim() !== '') next = { ...next, price: String(usdToTjs(o.priceUsd, rate)) }
  return next
}

// Курс вписывают ПОСЛЕ переключения на «Доллар» — долларовые поля формы достраиваются
// из сомони (dostroitUsd, 1.8.39). Достраивается только форма, то, что набирают сейчас:
// в уже добавленной строке пустая долларовая цена — решение человека, «эту не меняю»
export function setRate(rate) {
  setPrihod((s) => ({ rate, lines: s.lines.map((l) => reUsd(l, rate)), form: dostroitUsd(reUsd(s.form, rate), rate) }))
}

// ── Переключили валюту в форме (1.8.37) ──
// Валюта теперь у строки, а не у всей накладной: переключатель меняет только то, что
// сейчас набирают. Уже добавленные строки остаются как были — иначе переключение
// переписало бы цены товаров, которые давно привозят по сомони.
// Числа в форме не прыгают: та же цена, показанная в другой валюте
export function setCur(cur) {
  setPrihod((s) => {
    // Сравниваем с валютой ФОРМЫ, а не накладной: долларовый товар встаёт долларовой
    // строкой сам (NewArrival, choose), и накладная при этом остаётся сомониевой. Сравни
    // мы с ней — кнопка «Сомони» у такой строки не нажималась бы вовсе
    if (cur === s.form.cur) return {}
    const k = rateNum(s.rate)
    const conv = cur === 'usd'
      ? (o) => ({ ...o, cur, usd: k > 0 ? String(tjsToUsd(o.base, s.rate)) : '', priceUsd: k > 0 ? String(tjsToUsd(o.price, s.rate)) : '' })
      : (o) => ({ ...o, cur, usd: '', priceUsd: '' })
    return { cur, form: conv(s.form) }
  })
}

// Вписали цену в долларах — рядом сразу кладём пересчёт в сомони (считается по нему)
export function setUsdPrice(usd) {
  setPrihod((s) => ({ form: { ...s.form, usd, base: rateNum(s.rate) > 0 ? String(usdToTjs(usd, s.rate)) : '' } }))
}

// То же для РОЗНИЧНОЙ цены в долларах (1.8.37): рядом кладём сомони по курсу — по ним
// печатают ценники и считают стоимость остатка, а касса продаёт по доллару
export function setUsdRetail(priceUsd) {
  setPrihod((s) => ({ form: { ...s.form, priceUsd, mk: null, price: rateNum(s.rate) > 0 ? String(usdToTjs(priceUsd, s.rate)) : '' } }))
}

export const setRet = (patch) => setPrihod((s) => ({ ret: { ...s.ret, ...(typeof patch === 'function' ? patch(s.ret) : patch) } }))
export const setRetForm = (patch) => setRet((r) => ({ form: { ...r.form, ...(typeof patch === 'function' ? patch(r.form) : patch) } }))
// Возврат оформлен — чистый лист; касса, в которую клали деньги, остаётся
export const resetRet = () => setPrihod((s) => ({ ret: blankRet(s.ret.sourceId) }))
