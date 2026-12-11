import { useEffect, useMemo, useState } from 'react'
import {
  LuClock, LuWallet, LuBanknote, LuCreditCard, LuTrendingUp,
  LuCircleCheck, LuTriangleAlert, LuCalculator, LuReceipt, LuUsers,
  LuArrowDownToLine, LuArrowUpFromLine, LuTrash2, LuQrCode,
} from 'react-icons/lu'
import Layout from '../components/Layout'
import Metric from '../components/Metric'
import { Modal, useToast, useDialog } from '../components/ui'
import { Pagination, usePagination } from '../components/Pagination'
import { useCollection, money, loadSalesRange } from '../db/store'
import { useAuth, useCan, getUser } from '../db/auth'
import ExportPechat, { PrintSheet } from '../components/ExportPechat'
import { skachatXlsx } from '../lib/excel'
import { openShift, closeShift, cashMove, removeCashMove } from '../db/ops'
import { fmtDateTime, fmtShort, fmtTime, dayKey } from '../lib/time'
import { useT, translate as tr } from '../lib/i18n'
import { restockedCost, shiftTotals } from '../lib/finance'
import NumberInput from '../components/NumberInput'
import { shiftTicket } from '../lib/ticket'
import { isOtmena } from '../lib/otmena'
import { dollary } from '../lib/valyuta'
import TicketView from '../components/TicketView'
import PrintDoc from '../components/PrintDoc'
import { pechatTicket } from '../lib/pechat'
import { getRekvizity } from '../lib/rekvizity'
import { canCloseShift, shiftOpenerName } from '../lib/shiftOwner'
import { ChekiOkno, RasshifrovkaOkno } from '../components/Cheki'
import { useTelefon } from '../components/StickyBar'
import { isDesktop, bridge } from '../lib/desktop'
import { useModul } from '../lib/useModul'

// Сумма без слова валюты — числом так же, как его пишет money() («1 234,5»)
const SUMMA_NF = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })

export default function Shift() {
  const shifts = useCollection('shifts')
  const sales = useCollection('sales')
  const payments = useCollection('payments')
  const returns = useCollection('returns')
  // Внесения и изъятия наличных — чтобы показать, кто и сколько, по этой смене
  const cashMoves = useCollection('cashMoves')
  const toast = useToast()
  const dialog = useDialog()
  const t = useT()
  const [openCash, setOpenCash] = useState('')
  const [view, setView] = useState(null)
  // Карточка или строка истории, открытая окном: { kind, shift }
  const [okno, setOkno] = useState(null)

  const user = useAuth()
  const can = useCan()
  // Фискальный принтер (1.8.22): промежуточный отчёт (X) печатается на устройстве — только в
  // программе и когда включён модуль. Z-отчёт — это закрытие смены (кнопка ниже)
  const fiskalOn = useModul('fiskal')
  // Телефон (окно до 600 px): у карточки истории смен — своя кнопка «Чеки» (ниже)
  const phone = useTelefon()
  // Смены других кассиров и чужие внесения — по праву, а не по должности
  const isFounder = can('shift.others')
  // Прибыль — финансовый показатель: кассир её не видит (ни в смене, ни в Z-отчёте).
  // Показываем только тем, кому открыты финансы — панель или отчёты (1.8.13)
  const seeProfit = can('dashboard.view') || can('reports.view')
  const current = shifts.find((s) => !s.closedAt)
  const history = shifts.filter((s) => s.closedAt)
  // Закрыть можно свою смену; чужую — только по праву (владелец может всегда)
  const mayClose = canCloseShift(current, user, can)
  const pg = usePagination(history, 10)

  // Разбивка сегодняшних продаж по кассирам — для владельца
  const byCashier = useMemo(() => {
    if (!isFounder) return []
    const today = dayKey()
    const map = {}
    sales.filter((s) => s && s.date && dayKey(s.date) === today).forEach((s) => {
      const id = s.userId || 'none'
      map[id] = map[id] || { id, name: s.user?.name || '—', count: 0, total: 0, totalUsd: 0, cash: 0, card: 0, transfer: 0, debt: 0 }
      const m = map[id]
      m.count += 1
      m.total += s.total || 0
      // Долларовая часть (1.8.37) лежит в ящике отдельно и в сомони не переводится —
      // у кассира она стоит своей строкой под «Всего»
      m.totalUsd += Number(s.totalUsd) || 0
      if (s.payment === 'cash') m.cash += s.total || 0
      else if (s.payment === 'card') m.card += s.total || 0
      // Переводы — своей колонкой, как в карточках смены (live ниже). Раньше они падали в
      // «В долг», и владелец видел долг больше настоящего
      else if (s.payment === 'transfer') m.transfer += s.total || 0
      else m.debt += s.total || 0
    })
    return Object.values(map).sort((a, b) => b.total - a.total)
  }, [isFounder, sales])

  // Живой подсчёт по текущей смене — по shiftId (а не по времени), как на сервере
  const live = useMemo(() => {
    if (!current) return null
    const ss = sales.filter((s) => s.shiftId === current.id)
    let cash = 0, card = 0, debt = 0, transfer = 0, discount = 0, profit = 0
    // ── Долларовая часть смены (1.8.37) ──
    // Доллары лежат в ящике отдельно и в сомони не переводятся: своя выручка, свои
    // способы оплаты, своя прибыль. Так же считает сервер (shifts/totals.ts)
    let cashUsd = 0, cardUsd = 0, transferUsd = 0, profitUsd = 0
    // Переводы — ещё и по сервисам: кассир сверяет их с приложением каждого банка
    const transferBy = {}
    ss.forEach((s) => {
      if (s.payment === 'cash') cash += s.total
      else if (s.payment === 'card') card += s.total
      else if (s.payment === 'transfer') {
        transfer += s.total
        const via = s.payVia || '—'
        transferBy[via] = (transferBy[via] || 0) + s.total
      } else debt += s.total
      profit += s.profit || 0
      // Долларовую часть в долг не берут: способ — тот, что прислала касса
      const usd = Number(s.totalUsd) || 0
      if (usd > 0) {
        const sposob = s.paymentUsd || (s.payment === 'debt' ? 'cash' : s.payment)
        if (sposob === 'card') cardUsd += usd
        else if (sposob === 'transfer') transferUsd += usd
        else cashUsd += usd
        profitUsd += Number(s.profitUsd) || 0
      }
      // Скидка смены — только сомониевая: долларовые скидки в неё не складываем
      if (Array.isArray(s.items)) discount += s.items.reduce((a, i) => a + (i.currency === 'usd' ? 0 : i.discount || 0), 0)
    })
    // Погашения долгов наличными за смену — тоже деньги в кассе
    const debtPaid = payments
      .filter((p) => p.shiftId === current.id)
      .reduce((sum, p) => sum + (p.amount || 0), 0)
    // Возвраты: наличные ушли из кассы, картой и списанием долга — нет
    const rr = returns.filter((r) => r.shiftId === current.id)
    const refundTotal = rr.reduce((sum, r) => sum + (r.total || 0), 0)
    const refundCash = rr.filter((r) => r.refund === 'cash').reduce((sum, r) => sum + (r.total || 0), 0)
    // Отмены чеков кнопкой «Отмена» в кассе — среди возвратов, но видны отдельной строкой
    const otmeny = otmenySmeny(rr)
    // Себестоимость товара, вернувшегося на полку: он снова в продаже,
    // поэтому прибыль смены на неё не уменьшается
    const refundCost = rr.reduce((sum, r) => sum + restockedCost(r), 0)
    // Расходы магазина, оплаченные из этой кассы: сумму ведёт сервер прямо в смене.
    // Самих расходов страница не читает — раздел открыт только владельцу, а сколько
    // денег должно лежать в ящике, обязан видеть и кассир
    const expenseCash = Number(current.expenseCash) || 0
    // Внесено, изъято и оплачено поставщикам из кассы — тоже суммы самой смены
    const cashIn = Number(current.cashIn) || 0
    const cashOut = Number(current.cashOut) || 0
    const supplierCash = Number(current.supplierCash) || 0
    // Вернули поставщики наличными в ящик (возврат товара «в кассу») — тоже сумма смены
    const supplierRefund = Number(current.supplierRefund) || 0
    const total = cash + card + debt + transfer
    // Возврат долларовой строки отдают в сомони, по курсу чека (1.8.37) — поэтому
    // долларовую выручку возвраты не уменьшают, а сомониевую уменьшают, как и раньше
    const totalUsd = cashUsd + cardUsd + transferUsd
    return {
      cash, card, debt, transfer, transferBy, debtPaid, discount, profit, refundCash, refundTotal, refundCost, expenseCash, otmeny,
      cashIn, cashOut, supplierCash, supplierRefund,
      total,
      netSales: total - refundTotal,
      netProfit: profit - refundTotal + refundCost,
      count: ss.length,
      expectedCash: (current.openingCash || 0) + cash + debtPaid + cashIn + supplierRefund - refundCash - expenseCash - supplierCash - cashOut,
      // Доллары смены
      salesUsd: totalUsd,
      cashUsd, cardUsd, transferUsd, profitUsd,
      expectedCashUsd: (current.openingCashUsd || 0) + cashUsd,
    }
  }, [current, sales, payments, returns])

  // Движения наличных этой смены, новые сверху
  const moves = useMemo(() => (current ? cashMoves.filter((m) => m.shiftId === current.id) : []), [cashMoves, current])

  // ── Внести размен или изъять выручку ──
  async function doCash(kind) {
    const r = await dialog.prompt({
      title: kind === 'in' ? t('Внести наличные в кассу') : t('Изъять наличные из кассы'),
      message: kind === 'in'
        ? t('Размен или деньги, положенные в ящик помимо продаж. Сумма прибавится к «Ожидается в кассе».')
        : t('Выручка, забранная из ящика до закрытия смены. Сумма вычтется из «Ожидается в кассе».'),
      fields: [
        { name: 'amount', label: t('Сумма (сомони)'), type: 'number' },
        { name: 'note', label: t('Примечание (необязательно)'), placeholder: kind === 'in' ? t('напр. размен') : t('напр. забрал владелец') },
      ],
      confirmText: kind === 'in' ? t('Внести') : t('Изъять'),
    })
    if (!r) return
    const amount = Number(r.amount)
    if (!(amount > 0)) return toast(t('Укажите сумму'), 'err')
    try {
      await cashMove({ kind, amount, note: r.note })
      toast(kind === 'in' ? t('Наличные внесены') : t('Наличные изъяты'))
    } catch (e) {
      toast(t(e.message), 'err')
    }
  }

  async function undoCash(m) {
    const ok = await dialog.confirm({
      title: t('Отменить операцию?'),
      message: `${m.kind === 'in' ? t('Внесение') : t('Изъятие')} ${money(m.amount)} · ${fmtDateTime(m.date)}`,
      danger: true,
      confirmText: t('Отменить'),
    })
    if (!ok) return
    try {
      await removeCashMove(m.id)
      toast(t('Операция отменена'))
    } catch (e) {
      toast(t(e.message), 'err')
    }
  }

  // Промежуточный отчёт (X): печатается на фискальном устройстве, смену не закрывает
  async function doXReport() {
    try {
      const r = await bridge.fiskal.xReport()
      if (r?.ok) toast(t('X-отчёт отправлен на печать'))
      else toast(t(r?.message || 'Фискальный принтер не ответил. Повторите попытку.'), 'err')
    } catch {
      toast(t('Не получилось. Повторите.'), 'err')
    }
  }

  function doOpen() {
    try {
      // Смена открывается мгновенно, запись уходит в фоне
      const { synced } = openShift(Number(openCash) || 0, user)
      setOpenCash('')
      toast(t('Смена открыта'))
      synced.catch((e) => toast(t('Смена не открыта') + ': ' + e.message, 'err'))
    } catch (e) {
      toast(e.message, 'err')
    }
  }

  // «Наличные в кассе по факту» изменить нельзя (17.11.2026, просьба владельца): факт всегда
  // равен ожидаемому, его считают сами сайт, программа и сервер (server/src/shifts/totals.ts).
  // Поле в окне только показывает сумму — так же, как строкой выше («632,5»), а не числом для
  // ввода («632.5»); «сомони» — в подписи поля. Недостачу отмечают «Изъять» до закрытия
  async function doClose() {
    const expected = Math.round(live.expectedCash * 100) / 100
    const r = await dialog.prompt({
      title: t('Закрытие смены'),
      message: `${t('Ожидается в кассе')}: ${money(live.expectedCash)} (${t('касса на старте + наличные продажи + погашения долга + внесено + вернули поставщики − возвраты наличными − расходы и оплаты поставщикам из кассы − изъято')}). ${t('Сумма по факту считается сама и не меняется. Если в кассе денег меньше — до закрытия смены отметьте разницу кнопкой «Изъять».')}`,
      fields: [{ name: 'counted', label: t('Наличные в кассе по факту (сомони)'), type: 'text', defaultValue: SUMMA_NF.format(expected), readOnly: true }],
      confirmText: t('Закрыть смену'),
    })
    if (!r) return
    const counted = expected
    try {
      // Z-отчёт показываем сразу по данным кассы; сервер пришлёт сверенные цифры следом
      const { shift, synced } = closeShift(counted, {
        count: live.count,
        salesCash: live.cash,
        salesCard: live.card,
        salesDebt: live.debt,
        salesTransfer: live.transfer,
        transferBy: live.transferBy,
        cashIn: live.cashIn,
        cashOut: live.cashOut,
        supplierCash: live.supplierCash,
        supplierRefund: live.supplierRefund,
        debtPaid: live.debtPaid,
        refundCash: live.refundCash,
        refundTotal: live.refundTotal,
        refundCost: live.refundCost,
        expenseCash: live.expenseCash,
        discount: live.discount,
        profit: live.profit,
        totalSales: live.total,
        expectedCash: live.expectedCash,
        difference: counted - live.expectedCash,
        // Долларовая часть смены (1.8.37): сервер посчитает её сам, но Z-отчёт
        // показывается сразу — по этим числам
        salesUsd: live.salesUsd,
        salesCashUsd: live.cashUsd,
        salesCardUsd: live.cardUsd,
        salesTransferUsd: live.transferUsd,
        profitUsd: live.profitUsd,
        expectedCashUsd: live.expectedCashUsd,
      })
      toast(t('Смена закрыта'))
      setView({ ...shift, pending: true }) // pending — цифры ещё не сверены с сервером
      synced
        .then((confirmed) => setView((v) => (v ? { ...confirmed, pending: false } : v)))
        .catch((e) => {
          setView(null)
          toast(t('Смена не закрыта') + ': ' + e.message, 'err')
        })
    } catch (e) {
      toast(e.message, 'err')
    }
  }

  // ── Выгрузка и печать ──
  // История закрытых смен (Z-отчёты) — все сразу, а не одна страница списка. Смена
  // открыта — над таблицей её наличные: сколько сейчас должно лежать в кассе, и
  // ещё таблица с продажами смены по способам оплаты
  const kop = (x) => Math.round((Number(x) || 0) * 100) / 100
  const exCols = [
    { header: t('Открыта'), key: 'opened', width: 17 },
    { header: t('Закрыта'), key: 'closed', width: 17 },
    { header: t('Кассир'), key: 'who', width: 16 },
    { header: t('Касса'), key: 'till', width: 14 },
    { header: t('Чеков'), key: 'count', width: 9, num: true },
    { header: t('Выручка'), key: 'revenue', width: 14, money: true },
    // Продажи по доллару (1.8.37) — своим столбцом, и только если они были
    ...(history.some((s) => Number(s.salesUsd) > 0) ? [{ header: t('Выручка, $'), key: 'revenueUsd', width: 13, money: true }] : []),
    { header: t('Возвраты'), key: 'refunds', width: 13, money: true },
    { header: t('Наличные (факт)'), key: 'counted', width: 15, money: true },
    { header: t('Расхождение'), key: 'diff', width: 14, money: true },
  ]
  const exRows = history.map((s) => ({
    opened: fmtDateTime(s.openedAt), closed: s.closedAt ? fmtDateTime(s.closedAt) : '',
    who: s.user?.name || '', till: s.deviceName || '',
    count: s.count || 0, revenue: kop(shiftTotals(s).netSales), revenueUsd: Number(s.salesUsd) > 0 ? kop(s.salesUsd) : '',
    refunds: kop(s.refundTotal),
    counted: kop(s.countedCash), diff: kop(s.difference),
  }))
  const exSum = (k) => kop(exRows.reduce((a, r) => a + (Number(r[k]) || 0), 0))
  const exItogi = {
    opened: t('Итого'), count: exSum('count'), revenue: exSum('revenue'), refunds: exSum('refunds'),
    counted: exSum('counted'), diff: exSum('diff'), revenueUsd: exSum('revenueUsd') || '',
  }
  const exPodzag = [
    current ? `${t('Смена открыта')}: ${fmtDateTime(current.openedAt)}` : t('Смена закрыта'),
    `${t('Закрытых смен')}: ${history.length}`,
  ].join(' · ')
  const exSvodka = current && live ? {
    list: t('Наличные смены'),
    zagolovok: t('Наличные открытой смены'),
    podzag: `${t('Открыта')}: ${fmtDateTime(current.openedAt)}`,
    cols: [{ header: t('Показатель'), key: 'k', width: 30 }, { header: t('Сумма'), key: 'v', width: 16, money: true }],
    rows: [
      { k: t('Наличные на начало'), v: kop(current.openingCash) },
      { k: t('Продажи наличными'), v: kop(live.cash) },
      { k: t('Погашено долгов'), v: kop(live.debtPaid) },
      { k: t('Внесено'), v: kop(live.cashIn) },
      { k: t('Вернули поставщики'), v: kop(live.supplierRefund) },
      { k: t('Изъято'), v: -kop(live.cashOut) },
      { k: t('Расходы из кассы'), v: -kop(live.expenseCash) },
      { k: t('Оплачено поставщикам'), v: -kop(live.supplierCash) },
      { k: t('Возвраты наличными'), v: -kop(live.refundCash) },
    ],
    itogi: { k: t('Ожидается в кассе'), v: kop(live.expectedCash) },
  } : null
  const exListy = current && live ? [{
    list: t('Продажи смены'),
    zagolovok: t('Продажи открытой смены'),
    cols: [{ header: t('Способ оплаты'), key: 'k', width: 26 }, { header: t('Сумма'), key: 'v', width: 16, money: true }],
    rows: [
      { k: t('Наличными'), v: kop(live.cash) },
      { k: t('Картой'), v: kop(live.card) },
      { k: t('Переводом'), v: kop(live.transfer) },
      { k: t('В долг'), v: kop(live.debt) },
      { k: t('Возвраты'), v: -kop(live.refundTotal) },
    ],
    itogi: { k: `${t('Выручка')} (${t('чеков')}: ${live.count})`, v: kop(live.netSales) },
  }] : []
  const exportExcel = () =>
    skachatXlsx({ fayl: t('Смены кассы'), zagolovok: `${getUser()?.pharmacy?.name || ''} — ${t('Смена кассы')}`, podzag: exPodzag, cols: exCols, rows: exRows, itogi: exItogi, svodka: exSvodka, listy: exListy })

  return (
    <Layout
      title={t('Смена кассы')}
      subtitle={current ? t('Смена открыта') : t('Смена закрыта')}
      actions={
        <>
          <ExportPechat onExcel={exportExcel} />
          {current && (
          <>
            {can('shift.cash') && (
              <>
                <button className="btn ghost" data-tour="shift.cash-in" onClick={() => doCash('in')}><span className="ic"><LuArrowDownToLine size={16} /></span> {t('Внести')}</button>
                <button className="btn ghost" data-tour="shift.cash-out" onClick={() => doCash('out')}><span className="ic"><LuArrowUpFromLine size={16} /></span> {t('Изъять')}</button>
              </>
            )}
            {isDesktop && fiskalOn && (
              <button className="btn ghost" data-testid="shift-xreport" onClick={doXReport}><span className="ic"><LuReceipt size={16} /></span> {t('X-отчёт')}</button>
            )}
            {mayClose && (
              <button className="btn danger" data-tour="shift.close" onClick={doClose}><span className="ic"><LuClock size={16} /></span> {t('Закрыть смену')}</button>
            )}
          </>
          )}
        </>
      }
    >
      {/* Пока открыт Z-отчёт, на бумагу идёт он, а не история смен */}
      {!view && <PrintSheet zagolovok={t('Смена кассы')} podzag={exPodzag} cols={exCols} rows={exRows} itogi={exItogi} svodka={exSvodka} listy={exListy} />}
      {/* ── Открытие смены ── */}
      {!current && !can('shift.open') && (
        <div className="note info" style={{ maxWidth: 460, marginBottom: 16 }}>{t('Открыть смену может сотрудник с правом «Смена кассы: открыть и закрыть»')}</div>
      )}
      {!current && can('shift.open') && (
        <div className="panel" data-tour="shift.open" style={{ maxWidth: 460 }}>
          <h2><span className="h2-title"><span className="ic"><LuClock size={17} /></span>{t('Открыть смену')}</span></h2>
          <div className="field">
            <label htmlFor="openCash">{t('Наличные в кассе на начало (сомони)')}</label>
            <NumberInput id="openCash" value={openCash} onChange={(e) => setOpenCash(e.target.value)} placeholder="0" autoFocus />
          </div>
          <button className="btn gold block" onClick={doOpen}><span className="ic"><LuClock size={16} /></span> {t('Открыть смену')}</button>
        </div>
      )}

      {/* ── Текущая смена ── */}
      {current && can('shift.open') && !mayClose && (
        <div className="note info" data-tour="shift.not-yours" style={{ maxWidth: 640, marginBottom: 14 }}>
          {t('Эту смену открыл другой сотрудник')}{shiftOpenerName(current) ? <> — <b>{shiftOpenerName(current)}</b></> : null}. {t('Закрыть её может он сам или владелец.')}
        </div>
      )}
      {current && live && (
        <>
          <div className="tag-cat" style={{ marginBottom: 12 }}>
            {t('Открыта')}: {fmtDateTime(current.openedAt)} · {t('касса на старте')} {money(current.openingCash)}
          </div>
          {/* shift-cards — на телефоне у карточек, которые открывают окно, стрелка (m-smena.css) */}
          <div className="cards shift-cards">
            <Metric
              tour="shift.sales"
              testid="card-shift-sales"
              onClick={() => setOkno({ kind: 'all', shift: current })}
              label={t('Продажи за смену')}
              value={money(live.netSales)}
              Icon={LuTrendingUp}
              sub={live.refundTotal > 0
                ? `${live.count} ${t('чек(ов)')} · ${t('возвраты')} −${money(live.refundTotal)}`
                : `${live.count} ${t('чек(ов)')}`}
              warn={live.refundTotal > 0}
            />
            <Metric tour="shift.paysplit" testid="card-shift-cash" onClick={() => setOkno({ kind: 'cash', shift: current })} label={t('Наличными')} value={money(live.cash)} Icon={LuBanknote} />
            <Metric tour="shift.paysplit" testid="card-shift-card" onClick={() => setOkno({ kind: 'card', shift: current })} label={t('Картой')} value={money(live.card)} Icon={LuCreditCard} />
            <Metric
              tour="shift.paysplit"
              testid="card-shift-transfer"
              onClick={() => setOkno({ kind: 'transfer', shift: current })}
              label={t('Переводом')}
              value={money(live.transfer)}
              Icon={LuQrCode}
              sub={Object.entries(live.transferBy).map(([via, sum]) => `${via} ${money(sum)}`).join(' · ') || undefined}
            />
            <Metric tour="shift.expected" testid="card-shift-expected" onClick={() => setOkno({ kind: 'expected', shift: current })} label={t('Ожидается в кассе')} value={money(live.expectedCash)} Icon={LuWallet} tint="accent" />
          </div>
          {/* ── Доллары смены (1.8.37) ── */}
          {/* Долларовая выручка не складывается с сомониевой: это другие деньги и другой
              ящик. Долларовых продаж не было — этих карточек нет вовсе */}
          {live.salesUsd > 0 && (
            <div className="cards shift-cards" data-testid="shift-cards-usd">
              <Metric label={t('Продажи за смену, $')} value={dollary(live.salesUsd)} Icon={LuTrendingUp} />
              <Metric label={t('Наличными, $')} value={dollary(live.cashUsd)} Icon={LuBanknote} />
              <Metric label={t('Картой, $')} value={dollary(live.cardUsd)} Icon={LuCreditCard} />
              <Metric label={t('Переводом, $')} value={dollary(live.transferUsd)} Icon={LuQrCode} />
              <Metric label={t('Ожидается в кассе, $')} value={dollary(live.expectedCashUsd)} Icon={LuWallet} tint="accent" />
            </div>
          )}
          {(live.debt > 0 || live.debtPaid > 0 || live.refundTotal > 0 || live.expenseCash > 0 || live.cashIn > 0 || live.cashOut > 0 || live.supplierCash > 0 || live.supplierRefund > 0) && (
            <div className="panel mt shift-sums" style={{ maxWidth: 460 }}>
              {live.debt > 0 && <div className="total-row"><span>{t('В долг за смену')}</span><span>{money(live.debt)}</span></div>}
              {live.cashIn > 0 && (
                <div className="total-row" data-tour="shift.cash-rows"><span>{t('Внесено в кассу')}</span><span style={{ color: 'var(--green)' }}>+{money(live.cashIn)}</span></div>
              )}
              {live.cashOut > 0 && (
                <div className="total-row" data-tour="shift.cash-rows"><span>{t('Изъято из кассы')}</span><span style={{ color: 'var(--danger)' }}>−{money(live.cashOut)}</span></div>
              )}
              {live.supplierRefund > 0 && (
                <div className="total-row"><span>{t('Вернули поставщики (нал.)')}</span><span style={{ color: 'var(--green)' }}>+{money(live.supplierRefund)}</span></div>
              )}
              {live.supplierCash > 0 && (
                <div className="total-row"><span>{t('Оплачено поставщикам (нал.)')}</span><span style={{ color: 'var(--danger)' }}>−{money(live.supplierCash)}</span></div>
              )}
              {live.debtPaid > 0 && <div className="total-row"><span>{t('Погашено долгов (нал.)')}</span><span>{money(live.debtPaid)}</span></div>}
              {live.refundTotal > 0 && (
                <div className="total-row">
                  <span>{t('Возвраты за смену')}</span>
                  <span style={{ color: 'var(--danger)' }}>
                    −{money(live.refundTotal)}
                    {/* На телефоне пояснение — своей строкой под суммой, без «·» (m-smena.css) */}
                    {live.refundCash > 0 && live.refundCash !== live.refundTotal && (
                      <span className="tag-cat"><span className="shift-sums-dot"> · </span>{t('наличными')} {money(live.refundCash)}</span>
                    )}
                  </span>
                </div>
              )}
              {live.otmeny.total > 0 && (
                <div className="total-row">
                  <span className="tag-cat">{t('в т.ч. отмены чеков')} ({live.otmeny.count})</span>
                  <span className="tag-cat">−{money(live.otmeny.total)}</span>
                </div>
              )}
              {live.expenseCash > 0 && (
                <div className="total-row" data-tour="shift.expenses">
                  <span>{t('Расходы из кассы')}</span>
                  <span style={{ color: 'var(--danger)' }}>−{money(live.expenseCash)}</span>
                </div>
              )}
              {seeProfit && live.refundTotal > 0 && (
                <div className="total-row">
                  <span>{t('Прибыль за смену')}</span>
                  <span style={{ color: 'var(--green)' }}>{money(live.netProfit)}</span>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* ── Внесения и изъятия за смену ── */}
      {current && moves.length > 0 && (
        <div className="panel mt" data-tour="shift.cash-list" style={{ padding: 0, maxWidth: 720 }}>
          <h2 style={{ padding: '16px 16px 0' }}><span className="h2-title"><span className="ic"><LuBanknote size={17} /></span>{t('Наличные за смену')}</span></h2>
          {/* На телефоне строки — карточками (index.css, .table-cards): вбок ничего не листается */}
          <div className="table-cards-wrap">
          <table className="table-cards shift-moves">
            <thead><tr><th>{t('Время')}</th><th>{t('Что')}</th><th>{t('Кто')}</th><th className="num">{t('Сумма')}</th><th></th></tr></thead>
            <tbody>
              {moves.map((m) => (
                <tr key={m.id}>
                  <td data-label={t('Время')} style={{ whiteSpace: 'nowrap' }}>{fmtTime(m.date)}</td>
                  <td className="cell-main">
                    <b>{m.kind === 'in' ? t('Внесение') : t('Изъятие')}</b>
                    {m.note ? <div className="tag-cat">{m.note}</div> : null}
                  </td>
                  <td data-label={t('Кто')}>{m.user?.name || '—'}</td>
                  <td className="num" data-label={t('Сумма')} style={{ color: m.kind === 'in' ? 'var(--green)' : 'var(--danger)', whiteSpace: 'nowrap' }}>{m.kind === 'in' ? '+' : '−'}{money(m.amount)}</td>
                  <td className="num cell-actions">
                    {isFounder && (
                      <button className="btn ghost sm icon" onClick={() => undoCash(m)} title={t('Отменить')} aria-label={`${t('Отменить')} ${money(m.amount)}`}><LuTrash2 size={15} /></button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {/* ── Сегодня по кассирам (только владелец) ── */}
      {isFounder && byCashier.length > 0 && (
        <div className="panel mt" data-tour="shift.cashiers" style={{ padding: 0 }}>
          <h2 style={{ padding: '16px 16px 0' }}><span className="h2-title"><span className="ic"><LuUsers size={17} /></span>{t('Сегодня по кассирам')}</span></h2>
          <div className="table-cards-wrap">
          <table className="table-cards">
            <thead>
              <tr><th>{t('Кассир')}</th><th className="num">{t('Чеков')}</th><th className="num">{t('Наличными')}</th><th className="num">{t('Картой')}</th><th className="num">{t('Переводом')}</th><th className="num">{t('В долг')}</th><th className="num">{t('Всего')}</th></tr>
            </thead>
            <tbody>
              {byCashier.map((c) => (
                <tr key={c.id}>
                  <td className="cell-main"><b>{c.name}</b></td>
                  <td className="num" data-label={t('Чеков')}>{c.count}</td>
                  <td className="num" data-label={t('Наличными')}>{money(c.cash)}</td>
                  <td className="num" data-label={t('Картой')}>{money(c.card)}</td>
                  <td className="num" data-label={t('Переводом')}>{money(c.transfer)}</td>
                  <td className="num" data-label={t('В долг')}>{money(c.debt)}</td>
                  <td className="num" data-label={t('Всего')}>
                    <b>{money(c.total)}</b>
                    {c.totalUsd > 0 && <div className="tag-cat">{dollary(c.totalUsd)}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {/* ── История смен (Z-отчёты) ── */}
      <div className="panel mt" data-tour="shift.history" style={{ padding: 0 }}>
        <h2 style={{ padding: '16px 16px 0' }}><span className="h2-title"><span className="ic"><LuCalculator size={17} /></span>{t('История смен')}</span></h2>
        <div className="table-cards-wrap">
        <table className="table-cards shift-history">
          <thead>
            <tr>
              <th>{t('Период')}</th><th>{t('Кассир')}</th><th className="num">{t('Чеков')}</th><th className="num">{t('Выручка')}</th>
              <th className="num">{t('Наличные (факт)')}</th><th className="num">{t('Расхождение')}</th><th></th>
            </tr>
          </thead>
          <tbody>
            {pg.slice.map((s) => (
              <tr
                key={s.id}
                className="clickable"
                tabIndex={0}
                title={t('Показать чеки смены')}
                data-testid="shift-row"
                onClick={() => setOkno({ kind: 'all', shift: s })}
                onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setOkno({ kind: 'all', shift: s }) } }}
              >
                <td className="cell-main">
                  {fmtShort(s.openedAt)}{' — '}{s.closedAt && fmtTime(s.closedAt)}
                </td>
                <td data-label={t('Кассир')}>
                  {s.user?.name || '—'}
                  {/* Смена кассы (программа для Windows): на какой именно */}
                  {s.deviceName ? <div className="tag-cat">{s.deviceName}</div> : null}
                </td>
                <td className="num" data-label={t('Чеков')}>{s.count}</td>
                <td className="num" data-label={t('Выручка')}>
                  <b>{money(shiftTotals(s).netSales)}</b>
                  {/* Продажи по доллару (1.8.37): смена ведётся в двух валютах — Z-отчёт
                      этой смены покажет их полностью */}
                  {Number(s.salesUsd) > 0 && <div className="tag-cat">{t('по доллару')}: {dollary(s.salesUsd)}</div>}
                  {(s.refundTotal || 0) > 0 && (
                    <div className="tag-cat" style={{ color: 'var(--danger)' }}>{t('возвраты')} −{money(s.refundTotal)}</div>
                  )}
                </td>
                <td className="num" data-label={t('Наличные (факт)')}>{money(s.countedCash || 0)}</td>
                <td className="num" data-label={t('Расхождение')}>
                  <span className={'badge ' + (Math.abs(s.difference) < 0.01 ? 'ok' : 'debt')}>
                    {s.difference > 0 ? '+' : ''}{money(s.difference)}
                  </span>
                </td>
                <td className="num cell-actions">
                  {/* На телефоне карточка нажимается так же, как строка, но подсказки при наведении
                      там нет — что за карточкой есть чеки смены, говорит кнопка */}
                  {phone && (
                    <button className="btn ghost sm" data-testid="shift-row-cheki" onClick={(e) => { e.stopPropagation(); setOkno({ kind: 'all', shift: s }) }}>
                      <span className="ic"><LuReceipt size={15} /></span> {t('Чеки')}
                    </button>
                  )}
                  <button className="btn ghost sm" onClick={(e) => { e.stopPropagation(); setView(s) }}>{t('Z-отчёт')}</button>
                </td>
              </tr>
            ))}
            {history.length === 0 && <tr><td colSpan="7" className="empty">{t('Закрытых смен пока нет')}</td></tr>}
          </tbody>
        </table>
        </div>
        <Pagination {...pg} />
      </div>

      {view && <ZReport shift={view} onClose={() => setView(null)} seeProfit={seeProfit} />}
      {okno && okno.kind === 'expected' && live && current && okno.shift.id === current.id && (
        <OzhidaetsyaOkno shift={current} live={live} onClose={() => setOkno(null)} />
      )}
      {okno && okno.kind !== 'expected' && (
        <ChekiSmeny shift={okno.shift} kind={okno.kind} sales={sales} returns={returns} onClose={() => setOkno(null)} />
      )}
    </Layout>
  )
}

// Z-отчёт собирается в общий вид чека (lib/ticket.js): экран, лента и PDF
// печатают одно и то же. Зелёная или красная пометка — только на экране
function ZReport({ shift, onClose, seeProfit = false }) {
  const auth = useAuth()
  const toast = useToast()
  // Отмены чеков этой смены — из журнала возвратов устройства
  const returns = useCollection('returns')
  const print = (tk) => pechatTicket(tk).catch((e) => toast(tr(e.message), 'err'))
  const ok = Math.abs(shift.difference) < 0.01
  // Чистые числа считаем из сохранённых полей смены: у смен, закрытых до учёта
  // возвратов, они нулевые — и чистые значения совпадают с валовыми
  const totals = shiftTotals(shift)
  const ticket = shiftTicket(shift, totals, {
    t: tr,
    money,
    when: fmtDateTime,
    pharmacy: auth?.pharmacy?.name,
    rekvizity: getRekvizity(auth?.pharmacy?.code),
    otmeny: otmenySmeny(returns.filter((r) => r.shiftId === shift.id)),
    // Кассир не видит прибыль — ни на экране, ни на ленте Z-отчёта (1.8.13)
    hideProfit: !seeProfit,
  })
  return (
    // z-okno — правила для телефона (styles/m-smena.css)
    <Modal className="z-okno" title={<><span className="ic"><LuCalculator size={18} /></span>{tr('Z-отчёт смены')}</>} onClose={onClose}>
      {shift.pending && (
        <div className="note info no-print" style={{ marginBottom: 12 }}>
          {tr('Цифры предварительные — сверяются с сервером…')}
        </div>
      )}
      <div className={'note no-print ' + (ok ? 'info' : 'err')} style={{ marginBottom: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
        {ok ? <LuCircleCheck size={16} style={{ color: 'var(--green)' }} /> : <LuTriangleAlert size={16} style={{ color: 'var(--danger)' }} />}
        <span>{ok ? tr('Касса сошлась.') : tr('Есть расхождение — пересчитайте наличные.')}</span>
      </div>
      <TicketView ticket={ticket} />
      <PrintDoc prio={2} kind="ticket" title={tr('Z-отчёт смены')}><TicketView ticket={ticket} /></PrintDoc>
      <div className="modal-actions">
        <button className="btn ghost" onClick={() => print(ticket)}>
          <span className="ic"><LuReceipt size={16} /></span> {tr('Печать')}
        </button>
        <button className="btn" onClick={onClose}>{tr('Готово')}</button>
      </div>
    </Modal>
  )
}

// Отмены чеков среди возвратов смены: сколько и на какую сумму
function otmenySmeny(list) {
  const oo = (list || []).filter(isOtmena)
  return { count: oo.length, total: Math.round(oo.reduce((a, r) => a + (Number(r.total) || 0), 0) * 100) / 100 }
}

// ── Чеки смены ──
// «Продажи за смену», «Наличными», «Картой», «Переводом» и строка истории смен:
// чеки этой смены (по shiftId, как на сервере) — по клику чек целиком с повтором печати.
// Продажи старше кэша устройства (60 дней) догружаются с сервера за время смены
const KIND_TITLE = {
  all: 'Чеки смены',
  cash: 'Наличными — чеки смены',
  card: 'Картой — чеки смены',
  transfer: 'Переводом — чеки смены',
}
function ChekiSmeny({ shift, kind, sales, returns, onClose }) {
  const t = useT()
  const mine = useMemo(() => sales.filter((x) => x.shiftId === shift.id), [sales, shift.id])
  const [loaded, setLoaded] = useState(null)
  const need = mine.length === 0 && (Number(shift.count) || 0) > 0 && !!shift.closedAt
  useEffect(() => {
    if (!need) return undefined
    let alive = true
    const to = new Date(new Date(shift.closedAt).getTime() + 60000)
    loadSalesRange(shift.openedAt, to)
      .then((list) => alive && setLoaded(list.filter((x) => x.shiftId === shift.id)))
      .catch(() => alive && setLoaded([]))
    return () => {
      alive = false
    }
  }, [need, shift.id, shift.openedAt, shift.closedAt])
  const all = need ? loaded || [] : mine
  const list = kind === 'all' ? all : all.filter((x) => (x.payment || 'cash') === kind)
  const period = `${fmtShort(shift.openedAt)}${shift.closedAt ? ' — ' + fmtTime(shift.closedAt) : ''}`
  return (
    <ChekiOkno
      title={`${t(KIND_TITLE[kind] || KIND_TITLE.all)} · ${period}`}
      sales={list}
      returns={returns}
      onClose={onClose}
      top={
        <div className="tag-cat">
          {t('Кассир')}: {shift.user?.name || '—'}{shift.deviceName ? ` · ${shift.deviceName}` : ''}
        </div>
      }
      empty={need && loaded === null ? t('Загружаем…') : t('В этой смене таких чеков нет')}
    />
  )
}

// ── «Ожидается в кассе» по шагам ──
// Та же формула, что в карточке и при закрытии смены
function OzhidaetsyaOkno({ shift, live, onClose }) {
  const t = useT()
  const plus = (k, v) => (v > 0 ? { k, v: '+' + money(v), color: 'var(--green)' } : null)
  const minus = (k, v) => (v > 0 ? { k, v: '−' + money(v), color: 'var(--danger)' } : null)
  return (
    <RasshifrovkaOkno
      title={t('Ожидается в кассе')}
      Icon={LuWallet}
      note={t('Сколько наличных должно лежать в ящике прямо сейчас — по шагам.')}
      rows={[
        { k: t('Касса на старте'), v: money(shift.openingCash || 0) },
        plus(t('Наличные продажи'), live.cash),
        plus(t('Погашения долга'), live.debtPaid),
        plus(t('Внесено'), live.cashIn),
        plus(t('Вернули поставщики'), live.supplierRefund),
        minus(t('Возвраты наличными'), live.refundCash),
        minus(t('Расходы из кассы'), live.expenseCash),
        minus(t('Оплаты поставщикам из кассы'), live.supplierCash),
        minus(t('Изъято'), live.cashOut),
      ]}
      itog={{ k: t('Ожидается в кассе'), v: money(live.expectedCash) }}
      // Без этого окно не закрывалось ни кнопкой «Закрыть», ни Esc, ни нажатием мимо окна
      onClose={onClose}
    />
  )
}
