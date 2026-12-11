// ── Отчёт о прибылях и убытках: прибыли и убытки за период ──
//
// Вид и строки повторяют отчёт, к которому привыкли владельцы магазинов:
// продажа, себестоимость, валовой доход, оплата поставщику, расходы по статьям,
// чистый доход и касса. Формулы — владельца (26.10.2026), и на листе они сходятся
// простым вычитанием строк:
//   Валовой доход = Выручка − Себестоимость
//   Чистый доход  = Выручка − Себестоимость − Оплата поставщику − Все расходы + Прочие доходы
//   Касса         = Продажа − Оплата поставщику − Все расходы + Прочие доходы
// Выручка и продажа — одно число: все продажи за период минус деньги, возвращённые
// покупателям. Себестоимость — проданное по закупочной цене минус вернувшееся от
// покупателей плюс списанное (просрочка, бой, недостача): товар пропал — его цена
// здесь, а не в расходах (денег при списании не тратят, и касса от него не меняется).
// Поэтому валовой доход сходится с «Прибылью» во вкладке «Подробно» (общий расчёт
// periodFinance) — с точностью до дирамов округления: там прибыль складывается из
// округлённой прибыли каждого чека, здесь — из округлённых итогов.
//
// Прочие доходы (раздел «Доходы»: аренда, услуги, бонусы поставщиков) прибавляются
// и к чистому доходу, и к кассе: это тоже деньги магазина за период.

import { periodFinance } from './finance.js'

const num = (v) => Number(v) || 0
// Копейки: суммы складываются из дробных, а на листе строки должны вычитаться ровно
const kop = (v) => Math.round(num(v) * 100) / 100
const inRange = (date, from, to) => {
  const t = new Date(date).getTime()
  return t >= from.getTime() && (!to || t < to.getTime())
}

// Статьи, по которым отчёт раскладывает расходы. Сами статьи заводятся на сервере
// миграцией — здесь только их имена. Сравнение без регистра: владелец мог завести
// «зарплата» руками ещё до обновления
export const OPU_ZARPLATA = 'Зарплата'
export const OPU_NALOGI = 'Налоги'
export const OPU_MAGAZIN = 'Расход магазина'
const norm = (s) => String(s || '').trim().toLowerCase()

export function opuFinance({ sales = [], returns = [], writeOffs = [], expenses = [], incomes = [], supplierPayments = [], arrivals = [], supplierReturns = [], from, to }) {
  const fin = periodFinance({ sales, returns, writeOffs, expenses, incomes, from, to })

  // Расходы по статьям: зарплата, налоги, магазин, всё прочее — «другие»
  let zarplata = 0
  let nalogi = 0
  let magazin = 0
  let other = 0
  for (const e of expenses) {
    if (!e || !e.date || !inRange(e.date, from, to)) continue
    const a = num(e.amount)
    const c = norm(e.category)
    if (c === norm(OPU_ZARPLATA)) zarplata += a
    else if (c === norm(OPU_NALOGI)) nalogi += a
    else if (c === norm(OPU_MAGAZIN)) magazin += a
    else other += a
  }
  const allExpenses = zarplata + nalogi + magazin + other

  // Деньги, отданные поставщикам за период:
  //   • записи «оплата поставщику» (погашения долгов и оплаты приходов из кассы);
  //   • плюс оплаченная сразу часть приходов, у которых записи оплаты нет
  //     (наличными своими, картой и старые приходы): total − debt − уже записанное.
  // Оплата прихода «из кассы» записана с clientId = id прихода + ':pay' — по нему
  // и вычитаем, чтобы не посчитать те же деньги дважды.
  const paidByClient = new Map()
  for (const p of supplierPayments) {
    if (p && p.clientId) paidByClient.set(p.clientId, num(p.amount))
  }
  let paidZapisi = 0 // записи «оплата поставщику»: погашения долгов и оплаты из кассы
  for (const p of supplierPayments) {
    const d = p && (p.date || p.createdAt)
    if (d && inRange(d, from, to)) paidZapisi += num(p.amount)
  }
  let paidPriPrihode = 0 // оплачено прямо при приходе (наличными своими, картой)
  for (const a of arrivals) {
    if (!a || !a.date || !inRange(a.date, from, to)) continue
    const paidNow = num(a.total) - num(a.debt) - (paidByClient.get(a.id + ':pay') || 0)
    if (paidNow > 0) paidPriPrihode += paidNow
  }
  // Возврат товара поставщику: деньги, которые он отдал назад (в кассу, наличными, на
  // карту), уменьшают отданное поставщикам. Возврат в счёт долга денег не двигает —
  // уменьшается только долг, а он в кассовый чистый доход не входит
  let vozvratDengami = 0
  for (const r of supplierReturns) {
    if (r && r.date && inRange(r.date, from, to) && r.refund && r.refund !== 'debt') vozvratDengami += num(r.total)
  }
  const supplierPaid = kop(paidZapisi + paidPriPrihode - vozvratDengami)

  // ── Товары, проданные по доллару (1.8.37) ──
  // Отчёт ведётся в сомони, и деньги за долларовый товар из него не теряются: в строки
  // «Продажа» и «Себестоимость» они уже вошли по курсу СВОЕГО чека — это делает
  // periodFinance (lib/finance.js), один раз для всех отчётов. А сколько из этого продано
  // по доллару — видно отдельно, в долларах: prodazhaUsd и рядом с ней (решение владельца
  // 12.12.2026)
  //
  // Строки листа — в копейках: каждая следующая считается из уже округлённых, и на
  // бумаге вычитание сходится до дирама
  const prodazha = kop(fin.revenue)
  const sebestoimost = kop(fin.cost - fin.returnedCost + fin.writeOffCost)
  const valovoy = kop(prodazha - sebestoimost)
  const prochieDohody = kop(fin.incomes)
  const vseRashody = kop(allExpenses)
  const chistiy = kop(valovoy - supplierPaid - vseRashody + prochieDohody)
  const kassa = kop(prodazha - supplierPaid - vseRashody + prochieDohody)

  return {
    prodazha,
    sebestoimost,
    valovoy,
    // Долларовая часть — отдельно и в долларах: сколько продано, во сколько обошлось
    // и сколько на этом заработано. Рядом — та же продажа в сомони по курсам чеков
    prodazhaUsd: kop(fin.revenueUsd),
    sebestoimostUsd: kop(fin.costUsd),
    valovoyUsd: kop(fin.revenueUsd - fin.costUsd),
    prodazhaUsdTjs: kop(fin.revenueUsdTjs),
    supplierPaid,
    // Составляющие — модалка «из чего сложилось» показывает их по отдельности
    paidZapisi: kop(paidZapisi),
    paidPriPrihode: kop(paidPriPrihode),
    vozvratDengami: kop(vozvratDengami),
    zarplata: kop(zarplata),
    nalogi: kop(nalogi),
    magazin: kop(magazin),
    other: kop(other),
    allExpenses: vseRashody,
    prochieDohody,
    dohodyByCategory: fin.incomesByCategory,
    chistiy,
    kassa,
    fin,
  }
}

// ── Лист «Отчёт о прибылях и убытках» для печати ──
// Те же строки и суммы, что в таблице вкладки «Отчёт о прибылях и убытках» (и «Касса» из карточек), —
// разложенные по разделам, как в привычной бумажной форме владельца: доходы, оплата
// поставщику, расходы, внизу крупно итог. Бумага и экран не спорят: суммы берутся из
// того же расчёта.
// kind: section — полоса раздела; row — строка; total — итог раздела; gap — пустая
// полоса между разделами; final — крупные строки в самом низу. Подписи — по-русски,
// перевод — в словаре (lib/i18n.js)
export function opuSheet(d) {
  return [
    { kind: 'section', label: 'Доходы' },
    { kind: 'row', label: 'Продажа', value: d.prodazha },
    { kind: 'row', label: 'Себестоимость', value: d.sebestoimost },
    { kind: 'total', label: 'Валовой доход', value: d.valovoy },
    { kind: 'row', label: 'Прочие доходы', value: d.prochieDohody },
    { kind: 'gap' },
    { kind: 'row', label: 'Оплата поставщику', value: d.supplierPaid },
    { kind: 'gap' },
    { kind: 'section', label: 'Расходы' },
    { kind: 'row', label: 'Расход магазина', value: d.magazin },
    { kind: 'row', label: 'Налоги', value: d.nalogi },
    { kind: 'row', label: 'Зарплата', value: d.zarplata },
    { kind: 'row', label: 'Другие расходы', value: d.other },
    { kind: 'total', label: 'Все расходы', value: d.allExpenses },
    { kind: 'gap' },
    { kind: 'final', label: 'Чистый доход', value: d.chistiy },
    { kind: 'final', label: 'Касса', value: d.kassa },
  ]
}
