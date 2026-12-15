import { useRef, useState, useMemo, useEffect } from 'react'
import { LuWallet, LuTrendingUp, LuBoxes, LuReceipt, LuUndo2, LuHandCoins, LuPiggyBank, LuTruck, LuUsers, LuCalculator, LuCoins, LuDollarSign } from 'react-icons/lu'
import { Link } from 'react-router-dom'
import Layout from '../components/Layout'
import StickyBar from '../components/StickyBar'
import Metric from '../components/Metric'
import { Modal, PayBadge } from '../components/ui'
import { Pagination, usePagination } from '../components/Pagination'
import { useCollection, money, loadRange, needsServerFor } from '../db/store'
import { stockUnits, stockValue, stockCost, lineUnits } from '../lib/units'
import { startOfDay, startOfDaysAgo, fmtShort, fmtDateTime } from '../lib/time'
import { useT } from '../lib/i18n'
import { periodFinance } from '../lib/finance'
import { opuFinance } from '../lib/opu'
import { dollary } from '../lib/valyuta'
import ExportPechat from '../components/ExportPechat'
import OpuSheet from '../components/OpuSheet'
import { ChekiOkno } from '../components/Cheki'
import { skachatXlsx } from '../lib/excel'
import { useCan, getUser } from '../db/auth'
import { useRouteOn } from '../lib/useModul'

const PERIODS = [
  { key: 'today', label: 'Сегодня', days: 0 },
  { key: '7', label: '7 дней', days: 6 },
  { key: '30', label: '30 дней', days: 29 },
  { key: 'all', label: 'Всё время', days: 100000 },
]

// Формулы упаковок и штук — общие, из lib/units
const valueOf = stockValue
const costValOf = stockCost

// mc-otchet — вид на телефоне (m-otchety.css)
function MC({ label, v, color }) {
  return <div className="mini-card mc-otchet"><div className="m-label">{label}</div><div className="m-value sm" style={color ? { color } : undefined}>{v}</div></div>
}

// ── Отчёт о прибылях и убытках (прибыли и убытки) ──
// Карточки и таблица «Показатель — Сумма» — вид, к которому привыкли владельцы
// магазинов. Формулы в lib/opu.js; кнопка «Печать» выводит лист с шапкой магазина.
// ── Модалка карточки ОПУ: из чего сложилось число и как оно считается ──
function OpuModal({ kind, d, onClose }) {
  const t = useT()
  const fin = d.fin
  const VIDY = {
    vyruchka: {
      title: 'Выручка',
      rows: [
        ['Продано на', fin.revenueGross],
        ...(fin.refunds > 0 ? [['Возвращено покупателям', -fin.refunds]] : []),
      ],
      total: ['Выручка', d.prodazha],
      text: 'Все продажи за период минус деньги, возвращённые покупателям.',
    },
    sebest: {
      title: 'Себестоимость',
      rows: [
        ['Проданный товар (закупочная)', fin.cost],
        ...(fin.returnedCost > 0 ? [['Товар вернулся от покупателей (закупочная)', -fin.returnedCost]] : []),
        ...(fin.writeOffCost > 0 ? [['Списано (просрочка, бой, недостача)', fin.writeOffCost]] : []),
      ],
      total: ['Себестоимость', d.sebestoimost],
      text: 'Во сколько магазину обошёлся товар за период по закупочной цене: проданный, минус вернувшийся от покупателей, плюс списанный.',
    },
    valovoy: {
      title: 'Валовой доход',
      rows: [
        ['Выручка', d.prodazha],
        ['Себестоимость', -d.sebestoimost],
      ],
      total: ['Валовой доход', d.valovoy],
      text: 'Валовой доход = Выручка − Себестоимость.',
    },
    postavshik: {
      title: 'Поставщик',
      rows: [
        ['Оплаты поставщикам (долги и «из кассы»)', d.paidZapisi],
        ['Оплачено сразу при приходе', d.paidPriPrihode],
        ...(d.vozvratDengami > 0 ? [['Вернули поставщики деньгами за возвращённый товар', -d.vozvratDengami]] : []),
      ],
      total: ['Отдано поставщикам', d.supplierPaid],
      text: 'Все деньги, отданные поставщикам за период: оплаты из раздела «Поставщики» и приходы, оплаченные сразу, минус деньги, которые поставщики вернули за возвращённый им товар. Долг перед поставщиком попадает сюда только после оплаты.',
    },
    dohody: {
      title: 'Прочие доходы',
      rows: (d.dohodyByCategory || []).map((c) => [c.category, c.amount]),
      total: ['Прочие доходы', d.prochieDohody],
      text: 'Деньги, полученные не за товар: аренда, услуги, бонусы поставщиков — по статьям раздела «Доходы». Прибавляются к чистому доходу и к кассе.',
    },
    zarplata: {
      title: 'Зарплата',
      rows: [],
      total: ['Зарплата', d.zarplata],
      text: 'Расходы по статье «Зарплата» за период. Записывайте зарплату в разделе «Расходы» со статьёй «Зарплата» — и она попадёт в эту строку.',
    },
    drugie: {
      title: 'Другие расходы',
      rows: [
        ['Налоги', d.nalogi],
        ['Расход магазина', d.magazin],
        ['Прочие статьи', d.other],
      ],
      total: ['Другие расходы', d.allExpenses - d.zarplata],
      text: 'Все расходы, кроме зарплаты. Налоги и расходы магазина записывайте в одноимённые статьи раздела «Расходы» — остальное попадает в «Прочие».',
    },
    vse: {
      title: 'Все расходы',
      rows: [
        ['Зарплата', d.zarplata],
        ['Налоги', d.nalogi],
        ['Расход магазина', d.magazin],
        ['Прочие статьи', d.other],
      ],
      total: ['Все расходы', d.allExpenses],
      text: 'Всё, что магазин потратил за период помимо закупки товара, — по статьям раздела «Расходы».',
    },
    chistiy: {
      title: 'Чистый доход',
      rows: [
        ['Выручка', d.prodazha],
        ['Себестоимость', -d.sebestoimost],
        ['Оплата поставщику', -d.supplierPaid],
        ['Все расходы', -d.allExpenses],
        ...(d.prochieDohody > 0 ? [['Прочие доходы', d.prochieDohody]] : []),
      ],
      total: ['Чистый доход', d.chistiy],
      text: 'Чистый доход = Выручка − Себестоимость − Оплата поставщику − Все расходы + Прочие доходы.',
    },
    kassa: {
      title: 'Касса',
      rows: [
        ['Продажа', d.prodazha],
        ['Оплата поставщику', -d.supplierPaid],
        ['Все расходы', -d.allExpenses],
        ...(d.prochieDohody > 0 ? [['Прочие доходы', d.prochieDohody]] : []),
      ],
      total: ['Касса', d.kassa],
      text: 'Касса = Продажа − Оплата поставщику − Все расходы + Прочие доходы. Продажа — все продажи за период (наличные, карта, перевод, в долг) минус деньги, возвращённые покупателям.',
    },
  }
  const v = VIDY[kind]
  if (!v) return null
  // okno-itogi — строки «подпись — сумма» на телефоне (m-otchety.css)
  return (
    <Modal className="okno-itogi" title={t(v.title)} onClose={onClose}>
      {v.rows.map(([label, val]) => (
        <div className="total-row" key={label}>
          <span>{t(label)}</span>
          <span style={val < 0 ? { color: 'var(--danger)' } : undefined}>{val < 0 ? '−' + money(-val) : money(val)}</span>
        </div>
      ))}
      <div className="total-row big">
        <span>{t(v.total[0])}</span>
        <span style={{ color: v.total[1] < 0 ? 'var(--danger)' : undefined }}>{money(v.total[1])}</span>
      </div>
      <p style={{ fontSize: 13.5, color: 'var(--muted)', marginTop: 10, lineHeight: 1.6 }}>{t(v.text)}</p>
    </Modal>
  )
}

const OPU_KEYS = ['sales', 'returns', 'writeoffs', 'expenses', 'incomes', 'supplierPayments', 'arrivals', 'supplierReturns']
const dstr = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

function Opu({ onExcelRef }) {
  const t = useT()
  const sales = useCollection('sales')
  const returns = useCollection('returns')
  const writeOffs = useCollection('writeoffs')
  const expenses = useCollection('expenses')
  // Доходы вне продаж — прибавляются к чистому доходу
  const incomes = useCollection('incomes')
  const supplierPayments = useCollection('supplierPayments')
  const arrivals = useCollection('arrivals')
  // Возвраты товара поставщикам: деньги, которые они вернули, уменьшают «Оплату поставщику»
  const supplierReturns = useCollection('supplierReturns')

  // По умолчанию — текущий месяц: даты сразу видны в полях, цифры считаются сразу.
  // «Показать» применяет то, что введено, — цифры не прыгают при каждом нажатии клавиши
  const now = new Date()
  const [fromDate, setFromDate] = useState(dstr(new Date(now.getFullYear(), now.getMonth(), 1)))
  const [toDate, setToDate] = useState(dstr(now))
  const [applied, setApplied] = useState({ from: dstr(new Date(now.getFullYear(), now.getMonth(), 1)), to: dstr(now) })
  const range = useMemo(
    () => ({
      from: applied.from ? startOfDay(applied.from) : new Date(0),
      to: applied.to ? new Date(startOfDay(applied.to).getTime() + 86400000) : null,
    }),
    [applied],
  )

  // Период глубже кэша устройства — догружаем всю историю отрезка с сервера,
  // ровно как во вкладке «Подробно»
  const needsServer = OPU_KEYS.some((k) => needsServerFor(k, range.from))
  const [deep, setDeep] = useState(null)
  const [loadingOlder, setLoadingOlder] = useState(false)
  useEffect(() => {
    if (!needsServer) {
      setDeep(null)
      return
    }
    let cancelled = false
    setLoadingOlder(true)
    Promise.all(OPU_KEYS.map((k) => (needsServerFor(k, range.from) ? loadRange(k, range.from, range.to) : Promise.resolve(null))))
      .then((arr) => { if (!cancelled) setDeep(Object.fromEntries(OPU_KEYS.map((k, i) => [k, arr[i]]))) })
      .catch(() => { if (!cancelled) setDeep(null) })
      .finally(() => { if (!cancelled) setLoadingOlder(false) })
    return () => { cancelled = true }
  }, [needsServer, range.from, range.to])

  const d = useMemo(
    () =>
      opuFinance({
        sales: (deep && deep.sales) || sales,
        returns: (deep && deep.returns) || returns,
        writeOffs: (deep && deep.writeoffs) || writeOffs,
        expenses: (deep && deep.expenses) || expenses,
        incomes: (deep && deep.incomes) || incomes,
        supplierPayments: (deep && deep.supplierPayments) || supplierPayments,
        arrivals: (deep && deep.arrivals) || arrivals,
        supplierReturns: (deep && deep.supplierReturns) || supplierReturns,
        from: range.from,
        to: range.to,
      }),
    [deep, sales, returns, writeOffs, expenses, incomes, supplierPayments, arrivals, supplierReturns, range],
  )

  const apt = getUser()?.pharmacy?.name || ''
  const [modal, setModal] = useState(null) // карточка, чью разбивку смотрим
  const rows = [
    [t('Продажа'), d.prodazha],
    [t('Себестоимость'), d.sebestoimost],
    [t('Валовой доход'), d.valovoy, 'b'],
    [t('Прочие доходы'), d.prochieDohody],
    [t('Оплата поставщику'), d.supplierPaid],
    [t('Расход магазина'), d.magazin],
    [t('Налоги'), d.nalogi],
    [t('Зарплата'), d.zarplata],
    [t('Другие расходы'), d.other],
    [t('Все расходы'), d.allExpenses, 'b'],
    [t('Чистый доход'), d.chistiy, 'big'],
    [t('Касса'), d.kassa, 'big'],
  ]

  // ── Товары, проданные по доллару (1.8.37) ──
  // Отдельной таблицей, в долларах: в строках выше они уже посчитаны в сомони по курсу
  // своего чека, а здесь видно, сколько из этого продано по доллару. Долларовых продаж
  // за период не было — таблицы нет вовсе, отчёт выглядит точно как раньше
  const rowsUsd = d.prodazhaUsd > 0
    ? [
        [t('Продажа, $'), d.prodazhaUsd],
        [t('Себестоимость, $'), d.sebestoimostUsd],
        [t('Валовой доход, $'), d.valovoyUsd, 'b'],
      ]
    : []

  // Экспорт таблицы ОПУ в Excel — кнопка живёт в шапке раздела
  const opuExcel = () =>
    skachatXlsx({
      fayl: t('Отчёт о прибылях и убытках'),
      zagolovok: `${apt} — ${t('Отчёт о прибылях и убытках')}`,
      podzag: `${applied.from} — ${applied.to}`,
      cols: [
        { header: t('Показатель'), key: 'p', width: 32 },
        { header: t('Сумма'), key: 's', width: 18, money: true },
      ],
      // Долларовые строки — своими подписями («Продажа, $»): суммы в них в долларах
      rows: [...rows, ...rowsUsd].map(([label, v]) => ({ p: label, s: Number(v) || 0 })),
    })
  if (onExcelRef) onExcelRef.current = opuExcel

  return (
    <div className="opu">
      {/* На бумагу идёт только лист «Отчёт о прибылях и убытках» — те же суммы */}
      <OpuSheet d={d} from={range.from} to={range.to} />

      <div className="row no-print" data-tour="opu.period" style={{ maxWidth: 620, marginBottom: 14, gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        <div className="field" style={{ flex: 1, minWidth: 140, marginBottom: 0 }}>
          <label>{t('С даты')}</label>
          <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
        </div>
        <div className="field" style={{ flex: 1, minWidth: 140, marginBottom: 0 }}>
          <label>{t('По дату')}</label>
          <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
        </div>
        <button className="btn" data-tour="opu.show" onClick={() => setApplied({ from: fromDate, to: toDate })}>{t('Показать')}</button>
      </div>

      {loadingOlder && <div className="note info no-print" style={{ marginBottom: 12 }}>{t('Загружаем историю за выбранный период…')}</div>}

      <div className="cards six opu-cards" data-tour="opu.cards">
        <Metric testid="card-opu-vyruchka" label={t('Выручка')} value={money(d.prodazha)} Icon={LuWallet} tint="accent" sub={t('подробнее')} onClick={() => setModal('vyruchka')} />
        <Metric testid="card-opu-sebest" label={t('Себестоимость')} value={money(d.sebestoimost)} Icon={LuBoxes} tint="blue" sub={t('подробнее')} onClick={() => setModal('sebest')} />
        <Metric testid="card-opu-valovoy" label={t('Валовой доход')} value={money(d.valovoy)} Icon={LuTrendingUp} tint="green" sub={t('подробнее')} onClick={() => setModal('valovoy')} />
        {/* ── Продано по доллару (1.8.40) ── */}
        {/* Долларовые продажи — своими карточками, наверху: до 1.8.40 они стояли таблицей
            под всем отчётом, и владелец, продав по доллару, видел в карточках одни сомони.
            Таблица внизу осталась расшифровкой. Долларовых продаж не было — карточек нет */}
        {d.prodazhaUsd > 0 && (
          <Metric testid="card-opu-usd" label={t('Продано по доллару')} value={dollary(d.prodazhaUsd)} Icon={LuDollarSign} tint="green"
            sub={`${money(d.prodazhaUsdTjs)} · ${t('в сомони по курсам чеков')}`} />
        )}
        {d.prodazhaUsd > 0 && (
          <Metric testid="card-opu-usd-valovoy" label={t('Валовой доход, $')} value={dollary(d.valovoyUsd)} Icon={LuTrendingUp} tint="green"
            sub={`${t('Себестоимость, $')} ${dollary(d.sebestoimostUsd)}`} />
        )}
        <Metric testid="card-opu-dohody" label={t('Прочие доходы')} value={money(d.prochieDohody)} Icon={LuCoins} tint="green" sub={t('подробнее')} onClick={() => setModal('dohody')} />
        <Metric testid="card-opu-postavshik" label={t('Поставщик')} value={money(d.supplierPaid)} Icon={LuTruck} tint="blue" sub={t('подробнее')} onClick={() => setModal('postavshik')} />
        <Metric testid="card-opu-zarplata" label={t('Зарплата')} value={money(d.zarplata)} Icon={LuUsers} tint="accent" sub={t('подробнее')} onClick={() => setModal('zarplata')} />
        <Metric testid="card-opu-drugie" label={t('Другие расходы')} value={money(d.allExpenses - d.zarplata)} Icon={LuHandCoins} tint="danger" sub={t('подробнее')} onClick={() => setModal('drugie')} />
        <Metric testid="card-opu-vse" label={t('Все расходы')} value={money(d.allExpenses)} Icon={LuReceipt} tint="danger" sub={t('подробнее')} onClick={() => setModal('vse')} />
        <Metric testid="card-opu-chistiy" label={t('Чистый доход')} value={money(d.chistiy)} Icon={LuPiggyBank} tint={d.chistiy < 0 ? 'danger' : 'green'} sub={t('подробнее')} onClick={() => setModal('chistiy')} />
        <Metric testid="card-opu-kassa" label={t('Касса')} value={money(d.kassa)} Icon={LuCalculator} tint="accent" sub={t('подробнее')} onClick={() => setModal('kassa')} />
      </div>

      <div className="panel mt opu-panel" data-tour="opu.table" style={{ padding: 0 }}>
        <table className="opu-table">
          <thead><tr><th>{t('Показатель')}</th><th className="num">{t('Сумма')}</th></tr></thead>
          <tbody>
            {rows.map(([label, v, kind]) => (
              <tr key={label} className={kind ? 'opu-' + kind : ''}>
                <td>{label}</td>
                <td className="num">
                  {kind === 'big'
                    ? <b style={{ color: v < 0 ? 'var(--danger)' : 'var(--green)' }}>{money(v)}</b>
                    : kind ? <b>{money(v)}</b> : money(v)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* ── Товары, проданные по доллару (1.8.37) ── */}
      {rowsUsd.length > 0 && (
        <div className="panel mt opu-panel" data-testid="opu-usd" style={{ padding: 0 }}>
          <table className="opu-table">
            <thead><tr><th>{t('Продано по доллару')}</th><th className="num">{t('Сумма')}</th></tr></thead>
            <tbody>
              {rowsUsd.map(([label, v, kind]) => (
                <tr key={label} className={kind ? 'opu-' + kind : ''}>
                  <td>{label}</td>
                  <td className="num">{kind ? <b>{dollary(v)}</b> : dollary(v)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rowsUsd.length > 0 && (
        <p className="tag-cat no-print" style={{ marginTop: 8, lineHeight: 1.6, maxWidth: 720 }}>
          {t('Долларовые продажи посчитаны и в строках выше — в сомони по курсу своего чека')}: <b>{money(d.prodazhaUsdTjs)}</b>
        </p>
      )}

      <p className="tag-cat no-print" style={{ marginTop: 10, lineHeight: 1.6, maxWidth: 720 }}>
        {t('Валовой доход = Выручка − Себестоимость. Чистый доход = Выручка − Себестоимость − Оплата поставщику − Все расходы + Прочие доходы. Касса = Продажа − Оплата поставщику − Все расходы + Прочие доходы.')}{' '}
        {t('Чтобы зарплата и налоги попали в свои строки, записывайте их в разделе «Расходы» в статьи «Зарплата», «Налоги» и «Расход магазина».')}
      </p>

      {modal && <OpuModal kind={modal} d={d} onClose={() => setModal(null)} />}
    </div>
  )
}

export default function Reports() {
  const can = useCan()
  // Ссылки — только в разделы, которые у магазина есть (модули, lib/moduli.js)
  const est = useRouteOn()
  const sales = useCollection('sales')
  const products = useCollection('products')
  // Возвраты и списания — это деньги и товар, ушедшие обратно. Без них
  // выручка и прибыль в отчёте завышены
  const returns = useCollection('returns')
  const writeOffs = useCollection('writeoffs')
  // Расходы магазина — аренда, зарплата и прочее. Без них видна только прибыль на
  // товаре, а не то, что магазин заработал на самом деле
  const expenses = useCollection('expenses')
  // Доходы вне продаж: аренда, услуги, бонусы — к чистой прибыли
  const incomes = useCollection('incomes')
  // Для листа «Отчёт о прибылях и убытках» за период этой вкладки: оплаты поставщикам,
  // приходы и возвраты поставщикам (см. lib/opu.js)
  const supplierPayments = useCollection('supplierPayments')
  const arrivals = useCollection('arrivals')
  const supplierReturns = useCollection('supplierReturns')
  const t = useT()
  // Вкладки: «Отчёт о прибылях и убытках» открывается первой, подробная аналитика — рядом.
  // Выбор запоминается: кто живёт в ОПУ, тот в нём и остаётся
  // Экспорт ОПУ собирает сам компонент вкладки — шапка зовёт его через реф
  const opuExcelRef = useRef(() => {})
  const [tab, setTabRaw] = useState(() => {
    try { return localStorage.getItem('apteka_otchet_vkladka') || 'opu' } catch { return 'opu' }
  })
  const setTab = (v) => {
    setTabRaw(v)
    try { localStorage.setItem('apteka_otchet_vkladka', v) } catch { /* без хранилища просто не запомнится */ }
  }
  const [period, setPeriod] = useState('7')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [modal, setModal] = useState(null)
  const close = () => setModal(null)

  // Границы выбранного периода
  const range = useMemo(() => {
    if (period === 'custom') {
      return {
        from: fromDate ? startOfDay(fromDate) : new Date(0),
        to: toDate ? new Date(startOfDay(toDate).getTime() + 86400000) : null,
      }
    }
    const p = PERIODS.find((x) => x.key === period)
    return { from: startOfDaysAgo(p.days), to: null }
  }, [period, fromDate, toDate])

  // Устройство держит в памяти только недавние записи: продажи за два месяца,
  // журналы за полгода. Если период уходит глубже — догружаем отрезок с сервера,
  // иначе отчёт был бы неполным, причём молча.
  //
  // Догружать надо и журналы, а не только продажи: без возвратов и списаний за тот
  // же период выручка и прибыль оказались бы завышены — ровно та ошибка, ради
  // которой их сюда и добавляли.
  const needSales = needsServerFor('sales', range.from)
  const needJournals = needsServerFor('returns', range.from)
  // Оплаты поставщикам и приходы — для листа печати (у каждого своя глубина кэша)
  const needSupPay = needsServerFor('supplierPayments', range.from)
  const needArr = needsServerFor('arrivals', range.from)
  const needSupRet = needsServerFor('supplierReturns', range.from)
  const needsServer = needSales || needJournals || needSupPay || needArr || needSupRet
  const [deep, setDeep] = useState(null) // отрезок, загруженный с сервера
  const [loadingOlder, setLoadingOlder] = useState(false)

  useEffect(() => {
    if (!needsServer) {
      setDeep(null)
      return
    }
    let cancelled = false
    setLoadingOlder(true)
    const some = (need, key) => (need ? loadRange(key, range.from, range.to) : Promise.resolve(null))
    Promise.all([
      some(needSales, 'sales'),
      some(needJournals, 'returns'),
      some(needJournals, 'writeoffs'),
      some(needJournals, 'expenses'),
      some(needJournals, 'incomes'),
      some(needSupPay, 'supplierPayments'),
      some(needArr, 'arrivals'),
      some(needSupRet, 'supplierReturns'),
    ])
      .then(([s, r, w, x, inc, sup, arr, supRet]) => {
        if (!cancelled) setDeep({ sales: s, returns: r, writeoffs: w, expenses: x, incomes: inc, supplierPayments: sup, arrivals: arr, supplierReturns: supRet })
      })
      .catch(() => { if (!cancelled) setDeep(null) })
      .finally(() => { if (!cancelled) setLoadingOlder(false) })
    return () => { cancelled = true }
  }, [needsServer, needSales, needJournals, needSupPay, needArr, needSupRet, range.from, range.to])

  const data = useMemo(
    () =>
      periodFinance({
        sales: (deep && deep.sales) || sales,
        returns: (deep && deep.returns) || returns,
        writeOffs: (deep && deep.writeoffs) || writeOffs,
        expenses: (deep && deep.expenses) || expenses,
        incomes: (deep && deep.incomes) || incomes,
        from: range.from,
        to: range.to,
      }),
    [sales, returns, writeOffs, expenses, incomes, deep, range],
  )

  // Лист «Отчёт о прибылях и убытках» за период этой вкладки — его и печатает «Печать»
  const opuDetail = useMemo(
    () =>
      opuFinance({
        sales: (deep && deep.sales) || sales,
        returns: (deep && deep.returns) || returns,
        writeOffs: (deep && deep.writeoffs) || writeOffs,
        expenses: (deep && deep.expenses) || expenses,
        incomes: (deep && deep.incomes) || incomes,
        supplierPayments: (deep && deep.supplierPayments) || supplierPayments,
        arrivals: (deep && deep.arrivals) || arrivals,
        supplierReturns: (deep && deep.supplierReturns) || supplierReturns,
        from: range.from,
        to: range.to,
      }),
    [sales, returns, writeOffs, expenses, incomes, supplierPayments, arrivals, supplierReturns, deep, range],
  )

  // Снимок склада (не зависит от периода)
  const stock = useMemo(() => {
    const value = products.reduce((s, p) => s + valueOf(p), 0)
    const cost = products.reduce((s, p) => s + costValOf(p), 0)
    const low = products.filter((p) => p.stock <= p.minStock).length
    const out = products.filter((p) => stockUnits(p) <= 0).length
    const margin = value > 0 ? Math.round(((value - cost) / value) * 100) : 0
    const catMap = {}
    products.forEach((p) => {
      const k = p.category || 'Прочее'
      catMap[k] = catMap[k] || { cat: k, count: 0, value: 0 }
      catMap[k].count += 1
      catMap[k].value += valueOf(p)
    })
    const categories = Object.values(catMap).sort((a, b) => b.value - a.value)
    return { value, cost, margin, low, out, categories }
  }, [products])

  const pg = usePagination(data.list, 10, period + fromDate + toDate)

  const rangeLabel = period === 'custom'
    ? `${fromDate || '…'} — ${toDate || '…'}`
    : t(PERIODS.find((x) => x.key === period)?.label || '')

  // Excel вместо сжатого CSV: тот же список продаж, но с шапкой и форматами
  const salesCols = [
    { header: 'Дата', key: 'date', width: 18 },
    { header: 'Товары', key: 'items', width: 60 },
    { header: 'Кол-во', key: 'qty', width: 10, num: true },
    { header: 'Сумма', key: 'total', width: 13, money: true },
    { header: 'Прибыль', key: 'profit', width: 13, money: true },
    { header: 'Оплата', key: 'pay', width: 14 },
  ].map((c) => ({ ...c, header: t(c.header) }))
  const salesRows = data.list.map((s) => ({
    date: fmtDateTime(s.date),
    items: s.items.map((i) => `${i.name} ×${i.qty || 0}${i.pieces ? '+' + i.pieces + 'шт' : ''}`).join('; '),
    qty: s.items.reduce((a, i) => a + lineUnits(i), 0),
    total: Number(s.total) || 0,
    profit: Number(s.profit) || 0,
    pay: s.payment === 'transfer' ? t('Перевод') + (s.payVia ? ` (${s.payVia})` : '') : t({ cash: 'Наличные', card: 'Карта', debt: 'Долг' }[s.payment] || '—'),
  }))
  const salesItogi = { date: t('Итого'), total: data.revenueGross, profit: data.profitGross, qty: '' }
  const detPodzag = `${rangeLabel} · ${t('Выручка')}: ${money(data.revenue)} · ${t('Прибыль')}: ${money(data.profit)} · ${t('Чистая прибыль')}: ${money(data.netProfit)} · ${t('Чеков')}: ${data.count}`
  function exportExcel() {
    return skachatXlsx({
      fayl: t('Отчёты'),
      zagolovok: `${getUser()?.pharmacy?.name || ''} — ${t('Отчёты')}`,
      podzag: detPodzag,
      cols: salesCols,
      rows: salesRows,
      itogi: salesItogi,
    })
  }


  function renderModal() {
    if (modal === 'revenue' || modal === 'checks') {
      return (
        <ChekiOkno
          title={`${t('Продажи')} · ${rangeLabel}`}
          sales={data.list}
          returns={(deep && deep.returns) || returns}
          onClose={close}
          empty={t('Продаж нет')}
          top={(
            <div className="mini-cards">
              <MC label={t('Продано на')} v={money(data.revenueGross)} />
              <MC label={t('Возвраты')} v={data.refunds > 0 ? '−' + money(data.refunds) : money(0)} color={data.refunds > 0 ? 'var(--danger)' : undefined} />
              <MC label={t('Выручка')} v={money(data.revenue)} />
              <MC label={t('Чеков')} v={data.count} />
              <MC label={t('Наличные')} v={money(data.byPay.cash)} />
              <MC label={t('Карта')} v={money(data.byPay.card)} />
              <MC label={t('В долг')} v={money(data.byPay.debt)} />
            </div>
          )}
        />
      )
    }
    if (modal === 'expenses') {
      return (
        <Modal className="okno-itogi" title={`${t('Расходы')} · ${rangeLabel}`} onClose={close}>
          {data.expensesByCategory.map((c) => (
            <div className="total-row" key={c.category}>
              <span>{t(c.category)} <span className="tag-cat">· {c.count}</span></span>
              <span style={{ color: 'var(--danger)' }}>−{money(c.amount)}</span>
            </div>
          ))}
          {data.expenseCount === 0 && <div className="empty">{t('За период расходов нет')}</div>}
          <div className="total-row big"><span>{t('Всего расходов')}</span><span style={{ color: 'var(--danger)' }}>{money(data.expenses)}</span></div>
          {est('/expenses') && (
            <p style={{ fontSize: 13, color: 'var(--muted)', marginTop: 8, lineHeight: 1.6 }}>
              {t('Расходы вносятся в разделе «Расходы».')} <Link to="/expenses" className="linklike">{t('Открыть раздел')}</Link>
            </p>
          )}
        </Modal>
      )
    }
    if (modal === 'incomes') {
      return (
        <Modal className="okno-itogi" title={`${t('Прочие доходы')} · ${rangeLabel}`} onClose={close}>
          {data.incomesByCategory.map((c) => (
            <div className="total-row" key={c.category}>
              <span>{t(c.category)} <span className="tag-cat">· {c.count}</span></span>
              <span style={{ color: 'var(--green)' }}>+{money(c.amount)}</span>
            </div>
          ))}
          {data.incomeCount === 0 && <div className="empty">{t('За период доходов нет')}</div>}
          <div className="total-row big"><span>{t('Всего доходов')}</span><span style={{ color: 'var(--green)' }}>{money(data.incomes)}</span></div>
          {est('/incomes') && (
            <p style={{ fontSize: 13, color: 'var(--muted)', marginTop: 8, lineHeight: 1.6 }}>
              {t('Доходы вносятся в разделе «Доходы».')} <Link to="/incomes" className="linklike">{t('Открыть раздел')}</Link>
            </p>
          )}
        </Modal>
      )
    }
    if (modal === 'profit' || modal === 'cost' || modal === 'net') {
      return (
        <Modal className="okno-itogi" title={`${t('Финансы')} · ${rangeLabel}`} onClose={close}>
          <div className="total-row"><span>{t('Продано на')}</span><span>{money(data.revenueGross)}</span></div>
          <div className="total-row"><span>{t('Себестоимость проданного')}</span><span>−{money(data.cost)}</span></div>
          <div className="total-row"><span>{t('Прибыль с продаж')}</span><span>{money(data.profitGross)}</span></div>
          {data.refunds > 0 && (
            <div className="total-row">
              <span>{t('Возвращено покупателям')} <span className="tag-cat">· {data.refundCount}</span></span>
              <span style={{ color: 'var(--danger)' }}>−{money(data.refunds)}</span>
            </div>
          )}
          {data.returnedCost > 0 && (
            <div className="total-row">
              <span>{t('Товар вернулся на склад (закупочная)')}</span>
              <span style={{ color: 'var(--green)' }}>+{money(data.returnedCost)}</span>
            </div>
          )}
          {data.writeOffCost > 0 && (
            <div className="total-row">
              <span>{t('Списано (просрочка, бой, недостача)')} <span className="tag-cat">· {data.writeOffCount}</span></span>
              <span style={{ color: 'var(--danger)' }}>−{money(data.writeOffCost)}</span>
            </div>
          )}
          <div className="total-row big"><span>{t('Осталось прибыли')}</span><span style={{ color: 'var(--green)' }}>{money(data.profit)}</span></div>
          <div className="total-row"><span>{t('Маржа')}</span><span>{data.margin}%</span></div>
          {/* Чистая прибыль — отдельным итогом: прибыль на товаре минус всё, что магазин
              потратила помимо товара */}
          {data.incomes > 0 && (
            <div className="total-row">
              <span>{t('Прочие доходы')} <span className="tag-cat">· {data.incomeCount}</span></span>
              <span style={{ color: 'var(--green)' }}>+{money(data.incomes)}</span>
            </div>
          )}
          <div className="total-row">
            <span>{t('Расходы магазина')} <span className="tag-cat">· {data.expenseCount}</span></span>
            <span style={{ color: data.expenses > 0 ? 'var(--danger)' : undefined }}>−{money(data.expenses)}</span>
          </div>
          <div className="total-row big">
            <span>{t('Чистая прибыль')}</span>
            <span style={{ color: data.netProfit < 0 ? 'var(--danger)' : 'var(--green)' }}>{money(data.netProfit)}</span>
          </div>
          <p style={{ fontSize: 13, color: 'var(--muted)', marginTop: 8, lineHeight: 1.6 }}>
            {t('За период')} {rangeLabel}: {data.count} {t('чек(ов)')}.{' '}
            {t('Товар, вернувшийся на полку, прибыль не уменьшает — потеряны только деньги за него.')}{' '}
            {t('Чистая прибыль — это прибыль плюс прочие доходы минус расходы магазина: аренда, зарплата и прочее.')}
          </p>
        </Modal>
      )
    }
    return null
  }

  return (
    <Layout title={t('Отчёт о прибылях и убытках')} subtitle={t('Продажи, прибыль, выручка и склад')}
      actions={can('reports.export') && <span data-tour="rep.export" style={{ display: 'inline-flex', gap: 8 }}>
        <ExportPechat onExcel={tab === 'opu' ? opuExcelRef.current : exportExcel} />
      </span>}>

      <div className="chips" data-tour="rep.tabs" style={{ marginBottom: 14 }}>
        <button className={'chip ' + (tab === 'opu' ? 'active' : '')} data-tour="rep.tab-opu" onClick={() => setTab('opu')}>{t('Отчёт о прибылях и убытках')}</button>
        <button className={'chip ' + (tab === 'detail' ? 'active' : '')} data-tour="rep.tab-detail" onClick={() => setTab('detail')}>{t('Подробно')}</button>
      </div>

      {/* «Печать» и здесь печатает отчёт о прибылях и убытках — за период этой вкладки.
          Список продаж уходит в «Экспорт Excel» */}
      {tab === 'detail' && <OpuSheet d={opuDetail} from={range.from} to={range.to} />}

      {tab === 'opu' && <Opu onExcelRef={opuExcelRef} />}

      {tab === 'detail' && <>
      <StickyBar>
        <div className="chips" data-tour="rep.period">
          {PERIODS.map((p) => (
            <button key={p.key} className={'chip ' + (period === p.key ? 'active' : '')} onClick={() => setPeriod(p.key)}>{t(p.label)}</button>
          ))}
        </div>
      </StickyBar>
      <div className="row rep-dates" data-tour="rep.period" style={{ maxWidth: 440, marginBottom: 16, gap: 10, alignItems: 'flex-end' }}>
        <div className="field" style={{ flex: 1, marginBottom: 0 }}>
          <label>{t('С даты')}</label>
          <input type="date" value={fromDate} onChange={(e) => { setFromDate(e.target.value); setPeriod('custom') }} />
        </div>
        <div className="field" style={{ flex: 1, marginBottom: 0 }}>
          <label>{t('По дату')}</label>
          <input type="date" value={toDate} onChange={(e) => { setToDate(e.target.value); setPeriod('custom') }} />
        </div>
      </div>

      {loadingOlder && (
        <div className="note info" style={{ marginBottom: 12 }}>{t('Загружаем историю за выбранный период…')}</div>
      )}

      {/* Ячеек шесть — три в ряд: пять в ряд оставляли бы шестую одну на строке */}
      <div className="cards six">
        <Metric
          tour="rep.revenue" testid="card-rep-revenue"
          label={t('Выручка')}
          value={money(data.revenue)}
          Icon={LuWallet}
          tint="accent"
          sub={data.refunds > 0 ? `${t('возвраты')} −${money(data.refunds)}` : t('подробнее')}
          warn={data.refunds > 0}
          onClick={() => setModal('revenue')}
        />
        <Metric
          tour="rep.profit" testid="card-rep-profit"
          label={t('Прибыль')}
          value={money(data.profit)}
          Icon={LuTrendingUp}
          tint="green"
          sub={data.writeOffCost > 0 ? `${t('маржа')} ${data.margin}% · ${t('списано')} −${money(data.writeOffCost)}` : `${t('маржа')} ${data.margin}%`}
          warn={data.writeOffCost > 0}
          onClick={() => setModal('profit')}
        />
        {/* Продано по доллару (1.8.40) — на вкладке «Подробно» так же, как в отчёте о
            прибылях и убытках: сомониевые карточки выше включают эти деньги по курсу
            своего чека, а здесь видно, сколько из них взято долларами */}
        {data.hasUsd && (
          <Metric testid="card-rep-usd" label={t('Продано по доллару')} value={dollary(data.revenueUsd)} Icon={LuDollarSign} tint="green"
            sub={`${money(data.revenueUsdTjs)} · ${t('в сомони по курсам чеков')}`} />
        )}
        <Metric
          tour="rep.expenses" testid="card-rep-expenses"
          label={t('Расходы')}
          value={money(data.expenses)}
          Icon={LuHandCoins}
          tint="danger"
          sub={data.expenseCount > 0 ? `${t('записей')}: ${data.expenseCount}` : t('подробнее')}
          onClick={() => setModal('expenses')}
        />
        <Metric
          tour="rep.incomes" testid="card-rep-incomes"
          label={t('Прочие доходы')}
          value={money(data.incomes)}
          Icon={LuCoins}
          tint="green"
          sub={data.incomeCount > 0 ? `${t('записей')}: ${data.incomeCount}` : t('подробнее')}
          onClick={() => setModal('incomes')}
        />
        <Metric
          tour="rep.net" testid="card-rep-net"
          label={t('Чистая прибыль')}
          value={money(data.netProfit)}
          Icon={LuPiggyBank}
          tint={data.netProfit < 0 ? 'danger' : 'green'}
          sub={t('прибыль + доходы − расходы')}
          warn={data.netProfit < 0}
          onClick={() => setModal('net')}
        />
        <Metric tour="rep.cost" testid="card-rep-cost" label={t('Себестоимость')} value={money(data.cost)} Icon={LuBoxes} tint="blue" sub={t('подробнее')} onClick={() => setModal('cost')} />
        <Metric tour="rep.checks" testid="card-rep-checks" label={t('Чеков')} value={data.count} Icon={LuReceipt} tint="accent" sub={t('список')} onClick={() => setModal('checks')} />
      </div>

      {data.hasLosses && (
        <div className="panel mt" data-tour="rep.losses">
          <h2><span className="h2-title"><span className="ic"><LuUndo2 size={17} /></span>{t('Возвраты и потери')}</span></h2>
          <div className="mini-cards">
            <MC label={t('Продано на')} v={money(data.revenueGross)} />
            <MC label={t('Возвращено покупателям')} v={money(data.refunds)} color={data.refunds > 0 ? 'var(--danger)' : undefined} />
            <MC label={t('Списано по себестоимости')} v={money(data.writeOffCost)} color={data.writeOffCost > 0 ? 'var(--danger)' : undefined} />
            <MC label={t('Товар вернулся на склад')} v={money(data.returnedCost)} color={data.returnedCost > 0 ? 'var(--green)' : undefined} />
            <MC label={t('Прибыль с продаж')} v={money(data.profitGross)} />
            <MC label={t('Осталось прибыли')} v={money(data.profit)} color="var(--green)" />
          </div>
          <p style={{ fontSize: 13, color: 'var(--muted)', marginTop: 10, lineHeight: 1.6 }}>
            {t('Возвраты уменьшают выручку на возвращённые деньги. Списания — просрочка, бой и недостача — уменьшают прибыль по закупочной цене.')}
          </p>
        </div>
      )}

      <div className="panel mt" data-tour="rep.paystruct">
        <h2>{t('Структура оплат')}</h2>
        {['cash', 'card', 'transfer', 'debt'].map((k) => {
          const pct = data.revenueGross ? Math.round((data.byPay[k] / data.revenueGross) * 100) : 0
          return (
            <div key={k} style={{ marginBottom: 12 }}>
              {/* bar-line: на узком экране сумма не слипается со способом оплаты (m-otchety.css) */}
              <div className="bar-line" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14, marginBottom: 5 }}>
                <PayBadge type={k} />
                <span><b>{money(data.byPay[k])}</b> · {pct}%</span>
              </div>
              <div style={{ height: 8, background: 'var(--track)', borderRadius: 6 }}>
                <div style={{ width: pct + '%', height: '100%', background: 'var(--accent)', borderRadius: 6 }} />
              </div>
              {/* Переводы — по сервисам: так их сверяют с выпиской каждого банка */}
              {k === 'transfer' && data.transferBy.length > 0 && (
                <div className="tag-cat" data-tour="rep.transfer-by" style={{ marginTop: 5 }}>
                  {data.transferBy.map((x) => `${x.via}: ${money(x.amount)}`).join(' · ')}
                </div>
              )}
            </div>
          )
        })}
      </div>

      {/* ── Отчёт по складу (текущий снимок) ── */}
      <div className="panel mt" data-tour="rep.stock">
        <h2><span className="h2-title"><span className="ic"><LuBoxes size={17} /></span>{t('Отчёт по складу (на сейчас)')}</span></h2>
        <div className="mini-cards">
          <MC label={t('Стоимость склада')} v={money(stock.value)} />
          <MC label={t('Наименований')} v={products.length} />
          <MC label={t('Заканчивается')} v={stock.low} color={stock.low ? 'var(--warn)' : undefined} />
          <MC label={t('Нет в наличии')} v={stock.out} color={stock.out ? 'var(--danger)' : undefined} />
          <MC label={t('Ср. маржа склада')} v={stock.margin + '%'} />
        </div>
        <h2 style={{ fontSize: 14, margin: '16px 0 8px' }}>{t('Стоимость по категориям')}</h2>
        {stock.categories.slice(0, 8).map((c) => {
          const pct = stock.value ? Math.round((c.value / stock.value) * 100) : 0
          return (
            <div key={c.cat} style={{ marginBottom: 10 }}>
              <div className="bar-line" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 4 }}>
                <span>{c.cat} <span className="tag-cat">· {c.count} {t('поз.')}</span></span>
                <span><b>{money(c.value)}</b> · {pct}%</span>
              </div>
              <div style={{ height: 7, background: 'var(--track)', borderRadius: 6 }}>
                <div style={{ width: pct + '%', height: '100%', background: 'var(--accent)', borderRadius: 6 }} />
              </div>
            </div>
          )
        })}
        {stock.categories.length === 0 && <div className="empty">{t('Товаров нет')}</div>}
      </div>

      {/* Продажи периода: на телефоне — карточками (сверху что продали), с отступом от краёв панели */}
      <div className="panel mt" style={{ padding: 0 }}>
        <div className="table-cards-wrap">
          <table className="table-cards">
            <thead><tr><th>{t('Дата')}</th><th>{t('Товары')}</th><th className="num">{t('Сумма')}</th><th className="num">{t('Прибыль')}</th><th>{t('Оплата')}</th></tr></thead>
            <tbody>
              {pg.slice.map((s) => (
                <tr key={s.id}>
                  <td data-label={t('Дата')}>{fmtShort(s.date)}</td>
                  <td className="cell-main">{s.items.map((i) => `${i.name} ×${i.qty || 0}${i.pieces ? '+' + i.pieces + 'шт' : ''}`).join(', ').slice(0, 55)}</td>
                  <td className="num" data-label={t('Сумма')}><b>{money(s.total)}</b></td>
                  <td className="num" data-label={t('Прибыль')} style={{ color: 'var(--green)' }}>{money(s.profit || 0)}</td>
                  <td data-label={t('Оплата')}><PayBadge type={s.payment} via={s.payVia} /></td>
                </tr>
              ))}
              {data.list.length === 0 && <tr><td colSpan="5" className="empty">{t('За период продаж нет')}</td></tr>}
            </tbody>
          </table>
        </div>
        <Pagination {...pg} />
      </div>

      {modal && renderModal()}
      </>}
    </Layout>
  )
}
