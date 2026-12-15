import { useMemo, useState } from 'react'
import { LuWallet, LuTrendingUp, LuBoxes, LuReceipt, LuDollarSign } from 'react-icons/lu'
import Layout from '../components/Layout'
import StickyBar from '../components/StickyBar'
import { Modal, PAYMENTS } from '../components/ui'
import { Pagination, usePagination } from '../components/Pagination'
import ExportPechat, { PrintSheet } from '../components/ExportPechat'
import { PeriodPicker, presetPeriod, periodRange, periodText, useDeepPeriod } from '../components/Period'
import { useCollection, money } from '../db/store'
import { getUser } from '../db/auth'
import { fmtDateTime, chekNomer } from '../lib/time'
import { useT } from '../lib/i18n'
import KameraKnopka from '../components/KameraKnopka'
import { skachatXlsx } from '../lib/excel'
import { prodazhiPoTovaram, vseProdazhi, spisokChekov, chekPodhodit, chekVida, VIDY_CHEKOV } from '../lib/otchety'
import { periodFinance } from '../lib/finance'
import { poiskZapros, tovarPodhodit, shtrihkodyPoId } from '../lib/poisk'
import { otmenennyeCheki } from '../lib/otmena'
// ── Доллар в цене товара (1.8.37) ──
// Долларовые продажи в отчёте видны отдельно: в строках «по товарам» выручка остаётся в
// сомони (долларовая входит в неё по курсу своего чека), а под ней — сколько из этого
// продано по доллару. В «Чеках» и «Всех продажах» суммы стоят в своей валюте
import { dollary, summaCheka } from '../lib/valyuta'
import { ChekOkno } from '../components/Cheki'

// ── Отчёт продажи ──
// Три вкладки. «По товарам» — сколько продано каждого товара, выручка после скидок,
// себестоимость и прибыль: видно, что кормит магазин, а что лежит. «Все продажи» —
// каждая позиция каждого чека: когда, кто продал, что, сколько, скидка и оплата.
// «Чеки» — чек одной строкой; по клику — сам чек, как на бумаге, с кнопкой «Печать»
// (напечатать заново, хоть вчерашний). Карточка «Чеков» тоже открывает эту вкладку.
// Кассир выбирается во всех вкладках: «По товарам» тогда считает только его продажи
// (что продаёт этот сотрудник). Карточки сверху — всегда по всем. Поиск — по названию
// и по штрихкоду, в том числе сканером, а в «Чеках» — ещё по номеру чека и клиенту.
// Чек, отменённый кнопкой «Отмена» в кассе (lib/otmena.js), продажей не считается:
// в «Чеках» он виден с отметкой «Отменён», в остальном отчёте его нет.
// Расчёты — в lib/otchety.js; Excel и печать берут те же строки, что на экране.

const VKLADKA = 'apteka_otchet_prodazh_vkladka'
const payLabel = (p, t) => t(PAYMENTS[p]?.label || 'Наличные')

export default function SalesReport() {
  const t = useT()
  const salesCached = useCollection('sales')
  const products = useCollection('products')
  const [tab, setTabRaw] = useState(() => {
    try {
      const v = localStorage.getItem(VKLADKA)
      return v === 'all' || v === 'cheki' ? v : 'products'
    } catch {
      return 'products'
    }
  })
  const setTab = (v) => {
    setTabRaw(v)
    try {
      localStorage.setItem(VKLADKA, v)
    } catch {
      /* приватный режим */
    }
  }
  const [period, setPeriod] = useState(() => presetPeriod('month'))
  const range = useMemo(() => periodRange(period), [period])
  const { deep, loading } = useDeepPeriod(['sales'], range)
  const sales = deep.sales || salesCached
  // Возвраты — по сегодняшний день: вернуть по чеку могут и после конца периода
  const returnsCached = useCollection('returns')
  const { deep: deepR } = useDeepPeriod(['returns'], range, { untilNow: true })
  const returns = deepR.returns || returnsCached
  // Чеки, отменённые в кассе кнопкой «Отмена», продажами не считаются
  const otmenennye = useMemo(() => otmenennyeCheki(returns), [returns])
  const salesZhivye = useMemo(() => sales.filter((s) => !otmenennye.has(s.id)), [sales, otmenennye])

  const [q, setQ] = useState('')
  const [cat, setCat] = useState('')
  const [cashier, setCashier] = useState('')
  const [pay, setPay] = useState('')
  const [vid, setVid] = useState('') // вид чека во вкладке «Чеки»: отменённые, с возвратом…

  const poTov = useMemo(() => prodazhiPoTovaram({ sales: salesZhivye, products, from: range.from, to: range.to, t }), [salesZhivye, products, range, t])
  const vse = useMemo(() => vseProdazhi({ sales: salesZhivye, products, from: range.from, to: range.to, t }), [salesZhivye, products, range, t])
  // «По товарам» у одного кассира — та же сводка, только по его чекам
  const poTovKassira = useMemo(
    () => (cashier ? prodazhiPoTovaram({ sales: salesZhivye.filter((s) => (s.user?.name || '') === cashier), products, from: range.from, to: range.to, t }) : poTov),
    [cashier, salesZhivye, products, range, t, poTov],
  )
  // Итог с учётом возвратов — тем же расчётом, что и «Панель управления» (lib/finance.js),
  // чтобы цифры сходились один в один. По товарам таблица остаётся валовой (сколько продано),
  // а здесь — сколько осталось денег и прибыли после возвратов. Списания к продажам не
  // относятся, поэтому их не передаём: они отдельной строкой в Панели/ОПУ. Карточки сверху —
  // всегда по всем кассирам, поэтому и возвраты берём по всему магазину за период.
  // ВАЖНО: передаём ВСЕ продажи (не salesZhivye). Отмена чека хранится возвратом (lib/otmena.js),
  // и periodFinance гасит отменённый чек этим же возвратом — как на Панели. Если убрать
  // отменённые заранее, их возврат вычелся бы второй раз, и итог разошёлся бы с Панелью.
  const finSales = useMemo(() => sales.filter((s) => s && s.date && Array.isArray(s.items)), [sales])
  const fin = useMemo(() => periodFinance({ sales: finSales, returns, from: range.from, to: range.to }), [finSales, returns, range])
  // «Чеки» — все чеки периода, и отменённые тоже (с отметкой, без итогов)
  const cheki = useMemo(() => spisokChekov({ sales, returns, from: range.from, to: range.to }), [sales, returns, range])
  const kody = useMemo(() => shtrihkodyPoId(products), [products])
  const [otkryt, setOtkryt] = useState(null) // чек, открытый в окне
  const [kartochka, setKartochka] = useState(null) // карточка сверху, открытая в окне

  const z = useMemo(() => poiskZapros(q), [q])
  const tovRows = useMemo(
    () => poTovKassira.rows.filter((r) => tovarPodhodit(z, r.name, r.barcode) && (!cat || r.category === cat)),
    [poTovKassira.rows, z, cat],
  )
  const vseRows = useMemo(
    () =>
      vse.rows.filter(
        (r) =>
          tovarPodhodit(z, r.name, r.barcode) &&
          (!cashier || r.cashier === cashier) &&
          (!pay || r.payment === pay),
      ),
    [vse.rows, z, cashier, pay],
  )
  const chekRows = useMemo(
    () =>
      cheki.rows.filter(
        (r) =>
          chekPodhodit(z, r, chekNomer(r.date), kody) &&
          (!cashier || r.cashier === cashier) &&
          (!pay || r.payment === pay) &&
          chekVida(r, vid),
      ),
    [cheki.rows, z, kody, cashier, pay, vid],
  )
  const reset = `${tab}|${q.trim()}|${cat}|${cashier}|${pay}|${vid}|${period.from}|${period.to}`
  const pgT = usePagination(tovRows, 20, reset)
  const pgV = usePagination(vseRows, 20, reset)
  const pgC = usePagination(chekRows, 20, reset)

  const categories = useMemo(() => [...new Set(poTov.rows.map((r) => r.category).filter(Boolean))].sort(), [poTov.rows])
  // Кассиры — по всем чекам периода, и по отменённым тоже
  const cashiers = useMemo(() => [...new Set(cheki.rows.map((r) => r.cashier).filter(Boolean))].sort(), [cheki.rows])

  const sum = (rows, k) => Math.round(rows.reduce((s, r) => s + (Number(r[k]) || 0), 0) * 100) / 100
  const tovItogo = { revenue: sum(tovRows, 'revenue'), revenueUsd: sum(tovRows, 'revenueUsd'), cost: sum(tovRows, 'cost'), profit: sum(tovRows, 'profit') }
  // Долларовые строки — своим итогом: сложить их с сомониевыми нельзя, это другие деньги
  const vseItogo = {
    sum: sum(vseRows.filter((r) => r.currency !== 'usd'), 'sum'),
    discount: sum(vseRows.filter((r) => r.currency !== 'usd'), 'discount'),
    sumUsd: sum(vseRows.filter((r) => r.currency === 'usd'), 'sum'),
    discountUsd: sum(vseRows.filter((r) => r.currency === 'usd'), 'discount'),
  }
  // Итог чеков — без отменённых: продажи не было
  const chekiZhivye = chekRows.filter((r) => !r.otmena)
  const chekItogo = { cheki: chekiZhivye.length, sum: sum(chekiZhivye, 'total'), totalUsd: sum(chekiZhivye, 'totalUsd') }
  // Отобраны только отменённые — итог по ним самим: «Чеков: 0» ничего бы не сказал
  const tolkoOtmena = vid === 'otmena'
  const otmenaItogo = { cheki: chekRows.length, sum: sum(chekRows, 'total'), totalUsd: sum(chekRows, 'totalUsd') }
  // Итог чеков показываем так же, как сумму одного чека: сомони и доллары рядом
  const chekItogoSumma = () => summaCheka(tolkoOtmena ? otmenaItogo : chekItogo, money)
  const vozvratItogo = sum(chekRows.filter((r) => !r.otmena), 'vozvrat')
  const vidLabel = VIDY_CHEKOV.find((v) => v.key === vid)?.label || ''
  const chekItogText = tolkoOtmena
    ? `${t('Отменено чеков')}: ${otmenaItogo.cheki}`
    : `${t('Чеков')}: ${chekItogo.cheki}` + (vid === 'vozvrat' ? ` · ${t('Возвращено')}: ${money(vozvratItogo)}` : '')
  const chekMark = (r) => (r.otmena ? t('Отменён') : r.vozvrat > 0 ? `${t('Возврат')} ${money(r.vozvrat)}` : '')

  // ── Excel и печать: активная вкладка, с учётом фильтров ──
  // Выбран кассир — он виден и в подзаголовке листа: иначе цифры выглядели бы общими
  const podzag = periodText(period, t) + (cashier ? ` · ${t('Кассир')}: ${cashier}` : '') + (tab === 'cheki' && vid ? ` · ${t(vidLabel)}` : '')
  // В Excel и печать «По товарам» добавляем строку возвратов и чистый итог — только когда
  // выгрузка по всему магазину (без фильтра по кассиру/поиску/категории): иначе строки
  // отфильтрованы, а возвраты — по всему магазину, и итог бы не сошёлся с ними
  const vozvratDoc =
    tab === 'products' && fin.refunds > 0 && !cashier && !q.trim() && !cat
      ? ` · ${t('Возвраты')}: −${money(fin.refunds)} · ${t('Выручка с учётом возвратов')}: ${money(fin.revenue)} · ${t('Прибыль с учётом возвратов')}: ${money(fin.profit)}`
      : ''
  const podzagDoc = podzag + vozvratDoc
  const ex =
    tab === 'cheki'
      ? {
          fayl: t('Чеки'),
          title: t('Чеки'),
          cols: [
            { header: t('Чек'), key: 'chek', width: 13 },
            { header: t('Дата'), key: 'date', width: 17 },
            { header: t('Кассир'), key: 'cashier', width: 14 },
            { header: t('Оплата'), key: 'pay', width: 16 },
            { header: t('Клиент'), key: 'customer', width: 18 },
            { header: t('Позиций'), key: 'positions', width: 9, num: true },
            { header: t('Сумма'), key: 'total', width: 13, money: true },
            // Долларовая часть чеков — своим столбцом, и только когда она была (1.8.37)
            ...(chekItogo.totalUsd > 0 || otmenaItogo.totalUsd > 0 ? [{ header: t('Сумма, $'), key: 'totalUsd', width: 13, money: true }] : []),
            { header: t('Отметка'), key: 'mark', width: 20 },
          ],
          rows: chekRows.map((r) => ({
            chek: chekNomer(r.date), date: fmtDateTime(r.date), cashier: r.cashier || '—',
            pay: payLabel(r.payment, t) + (r.payVia ? ` · ${r.payVia}` : ''), customer: r.customer || '',
            positions: r.positions, total: r.total, totalUsd: r.totalUsd || '', mark: chekMark(r),
          })),
          itogi: {
            chek: t('Итого'), positions: '', total: tolkoOtmena ? otmenaItogo.sum : chekItogo.sum,
            totalUsd: (tolkoOtmena ? otmenaItogo.totalUsd : chekItogo.totalUsd) || '', mark: chekItogText,
          },
        }
      : tab === 'products'
      ? {
          fayl: t('Продажи по товарам'),
          title: t('Продажи по товарам'),
          cols: [
            { header: t('Товар'), key: 'name', width: 40 },
            { header: t('Категория'), key: 'category', width: 18 },
            { header: t('Продано'), key: 'qty', width: 16 },
            { header: t('Выручка'), key: 'revenue', width: 14, money: true },
            // Сколько из выручки продано по доллару (1.8.37): сама выручка остаётся в сомони
            ...(tovItogo.revenueUsd > 0 ? [{ header: t('Из них по доллару, $'), key: 'revenueUsd', width: 16, money: true }] : []),
            { header: t('Себестоимость'), key: 'cost', width: 14, money: true },
            { header: t('Прибыль'), key: 'profit', width: 14, money: true },
            { header: t('Маржа, %'), key: 'margin', width: 10, num: true },
          ],
          rows: tovRows.map((r) => ({ name: r.name, category: r.category ? t(r.category) : '—', qty: r.qty, revenue: r.revenue, revenueUsd: r.revenueUsd || '', cost: r.cost, profit: r.profit, margin: r.margin })),
          itogi: { name: t('Итого'), revenue: tovItogo.revenue, revenueUsd: tovItogo.revenueUsd || '', cost: tovItogo.cost, profit: tovItogo.profit },
        }
      : {
          fayl: t('Все продажи'),
          title: t('Все продажи'),
          cols: [
            { header: t('Дата'), key: 'date', width: 17 },
            { header: t('Чек'), key: 'chek', width: 13 },
            { header: t('Кассир'), key: 'cashier', width: 14 },
            { header: t('Товар'), key: 'name', width: 36 },
            { header: t('Кол-во'), key: 'qty', width: 14 },
            { header: t('Цена'), key: 'price', width: 12, money: true },
            ...(vseItogo.sumUsd > 0 ? [{ header: t('Цена, $'), key: 'priceUsd', width: 12, money: true }] : []),
            { header: t('Скидка'), key: 'discount', width: 11, money: true },
            { header: t('Сумма'), key: 'sum', width: 13, money: true },
            // Долларовая строка — своими столбцами: её цена и сумма в долларах (1.8.37)
            ...(vseItogo.sumUsd > 0 ? [{ header: t('Сумма, $'), key: 'sumUsd', width: 13, money: true }] : []),
            { header: t('Оплата'), key: 'pay', width: 14 },
          ],
          rows: vseRows.map((r) => ({
            date: fmtDateTime(r.date), chek: chekNomer(r.date), cashier: r.cashier || '—', name: r.name, qty: r.qty,
            price: r.currency === 'usd' ? '' : r.price, priceUsd: r.currency === 'usd' ? r.price : '',
            discount: r.currency === 'usd' ? '' : r.discount, sum: r.currency === 'usd' ? '' : r.sum,
            sumUsd: r.currency === 'usd' ? r.sum : '', pay: payLabel(r.payment, t) + (r.payVia ? ` · ${r.payVia}` : ''),
          })),
          itogi: { date: t('Итого'), discount: vseItogo.discount, sum: vseItogo.sum, sumUsd: vseItogo.sumUsd || '' },
        }
  const exportExcel = () =>
    skachatXlsx({ fayl: ex.fayl, zagolovok: `${getUser()?.pharmacy?.name || ''} — ${ex.title}`, podzag: podzagDoc, cols: ex.cols, rows: ex.rows, itogi: ex.itogi })

  return (
    <Layout title={t('Отчёт продажи')} subtitle={podzag} actions={<ExportPechat onExcel={exportExcel} />}>
      <PrintSheet zagolovok={ex.title} podzag={podzagDoc} cols={ex.cols} rows={ex.rows} itogi={ex.itogi} />

      <div className="chips" data-tour="sr.tabs" style={{ marginBottom: 14 }}>
        <button className={'chip ' + (tab === 'products' ? 'active' : '')} data-tour="sr.tab-products" onClick={() => setTab('products')}>{t('По товарам')}</button>
        <button className={'chip ' + (tab === 'all' ? 'active' : '')} data-tour="sr.tab-all" onClick={() => setTab('all')}>{t('Все продажи')}</button>
        <button className={'chip ' + (tab === 'cheki' ? 'active' : '')} data-tour="sr.tab-cheki" data-testid="sr-tab-cheki" onClick={() => setTab('cheki')}>{t('Чеки')}</button>
      </div>

      <PeriodPicker value={period} onChange={setPeriod} tour="sr.period" />

      <div className="cards" data-tour="sr.cards" style={{ margin: '14px 0 16px' }}>
        <Metric label={t('Выручка')} value={money(poTov.itogo.revenue)} Icon={LuWallet} sub={t('по товарам')} onClick={() => setKartochka('revenue')} title={t('Подробнее')} testid="card-sr-revenue" />
        <Metric label={t('Себестоимость')} value={money(poTov.itogo.cost)} Icon={LuBoxes} sub={t('по товарам')} onClick={() => setKartochka('cost')} title={t('Подробнее')} testid="card-sr-cost" />
        <Metric label={t('Прибыль')} value={money(poTov.itogo.profit)} Icon={LuTrendingUp} good sub={t('по товарам')} onClick={() => setKartochka('profit')} title={t('Подробнее')} testid="card-sr-profit" />
        {/* Продано по доллару (1.8.40) — своей карточкой, рядом с сомониевыми: раньше
            долларовая выручка стояла строкой под карточками и терялась из виду */}
        {fin.hasUsd && (
          <Metric testid="card-sr-usd" label={t('Продано по доллару')} value={dollary(fin.revenueUsd)} Icon={LuDollarSign} tint="green"
            sub={`${money(fin.revenueUsdTjs)} · ${t('в сомони по курсам чеков')}`} />
        )}
        <Metric testid="card-sr-cheki" label={t('Чеков')} value={vse.itogo.cheki} sub={`${poTov.itogo.positions} ${t('наименований')}`} Icon={LuReceipt} onClick={() => setTab('cheki')} title={t('Показать чеки')} />
      </div>

      {/* Возвраты за период (12.11.2026): карточки выше — валовый оборот (сколько продано,
          возвраты не вычтены). Эта строка приводит итог к «деньгам по факту» — как в Панели
          управления, тем же расчётом. Показываем, только когда возвраты были */}
      {fin.refunds > 0 && (
        <div className="note info" data-testid="sr-vozvraty" style={{ margin: '0 0 12px', display: 'flex', flexWrap: 'wrap', gap: '4px 18px', alignItems: 'baseline' }}>
          <span>{t('Возвраты')}: <b style={{ color: 'var(--danger)' }}>−{money(fin.refunds)}</b>{fin.refundCount ? <span className="tag-cat"> · {fin.refundCount}</span> : null}</span>
          <span>{t('Выручка с учётом возвратов')}: <b>{money(fin.revenue)}</b></span>
          <span>{t('Прибыль с учётом возвратов')}: <b style={{ color: fin.profit < 0 ? 'var(--danger)' : 'var(--green)' }}>{money(fin.profit)}</b></span>
          <span className="tag-cat">{t('как в Панели управления')}</span>
        </div>
      )}
      {/* Суммы долларовых продаж — в карточке выше (1.8.40). Здесь осталась только
          оговорка, без которой карточку можно принять за «ещё не учтённые» деньги */}
      {fin.hasUsd && (
        <div className="tag-cat" data-testid="sr-usd" style={{ margin: '-6px 0 12px' }}>{t('долларовая часть уже в выручке выше')}</div>
      )}
      {tab === 'products' && fin.refunds > 0 && (
        <div className="tag-cat" style={{ margin: '-6px 0 12px' }}>{t('В таблице по строкам — сколько продано (валовый оборот); возвраты вычтены только в итоге выше.')}</div>
      )}

      <div className="panel" data-tour="sr.table" style={{ padding: 0 }}>
        <StickyBar panel pad="16px 16px 14px">
          <div className="toolbar tools-wrap">
            <div className="search kamera-pole">
              <input data-tour="sr.search" placeholder={tab === 'cheki' ? t('Номер чека, товар или клиент…') : t('Поиск по товару или штрихкоду…')} value={q} onChange={(e) => setQ(e.target.value)} />
              <KameraKnopka onCode={setQ} testid="kamera-prodazhi" />
            </div>
            {tab === 'products' && (
              <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label={t('Категория')} style={{ maxWidth: 220 }}>
                <option value="">{t('Все категории')}</option>
                {categories.map((c) => <option key={c} value={c}>{t(c)}</option>)}
              </select>
            )}
            <select value={cashier} onChange={(e) => setCashier(e.target.value)} aria-label={t('Кассир')} data-tour="sr.cashier" style={{ maxWidth: 200 }}>
              <option value="">{t('Все кассиры')}</option>
              {cashiers.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            {tab !== 'products' && (
              <select value={pay} onChange={(e) => setPay(e.target.value)} aria-label={t('Оплата')} style={{ maxWidth: 200 }}>
                <option value="">{t('Любая оплата')}</option>
                {Object.entries(PAYMENTS).map(([k, m]) => <option key={k} value={k}>{t(m.label)}</option>)}
              </select>
            )}
            {tab === 'cheki' && (
              <select value={vid} onChange={(e) => setVid(e.target.value)} aria-label={t('Вид чека')} data-tour="sr.vid" data-testid="sr-vid" style={{ maxWidth: 200 }}>
                {VIDY_CHEKOV.map((v) => <option key={v.key} value={v.key}>{t(v.label)}</option>)}
              </select>
            )}
            {loading && <span className="tag-cat">{t('загружаем…')}</span>}
          </div>
        </StickyBar>

        <div className="table-cards-wrap">
          {tab === 'cheki' ? (
            <table className="table-cards" data-testid="sr-cheki">
              <thead>
                <tr>
                  <th>{t('Чек')}</th><th>{t('Дата')}</th><th>{t('Кассир')}</th><th>{t('Оплата')}</th><th>{t('Клиент')}</th>
                  <th className="num">{t('Позиций')}</th><th className="num">{t('Сумма')}</th>
                </tr>
              </thead>
              <tbody>
                {pgC.slice.map((r) => (
                  <tr
                    key={r.id}
                    className="clickable"
                    tabIndex={0}
                    title={t('Открыть чек')}
                    onClick={() => setOtkryt(r)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOtkryt(r) } }}
                  >
                    <td className="cell-main">
                      <b>{chekNomer(r.date)}</b>
                      {chekMark(r) && <div className="tag-cat" style={{ color: r.otmena ? 'var(--danger)' : 'var(--warn)' }}>{chekMark(r)}</div>}
                    </td>
                    <td data-label={t('Дата')} style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(r.date)}</td>
                    <td data-label={t('Кассир')}>{r.cashier || '—'}</td>
                    {/* Способ и сервис перевода — одним значением: на телефоне сервис не уходит отдельной строкой */}
                    <td data-label={t('Оплата')}><span>{payLabel(r.payment, t)}{r.payVia ? <span className="tag-cat"> · {r.payVia}</span> : null}</span></td>
                    <td data-label={t('Клиент')}>{r.customer || '—'}</td>
                    <td className="num" data-label={t('Позиций')}>{r.positions}</td>
                    <td className="num" data-label={t('Сумма')}>
                      <b style={r.otmena ? { textDecoration: 'line-through', color: 'var(--muted)' } : undefined}>{summaCheka(r, money)}</b>
                    </td>
                  </tr>
                ))}
                {chekRows.length === 0 && <tr><td colSpan="7" className="empty">{loading ? t('Загружаем…') : vid || z || cashier || pay ? t('Таких чеков за этот период нет') : t('За этот период чеков нет')}</td></tr>}
              </tbody>
              {chekRows.length > 0 && (
                <tfoot>
                  <tr className="zak-total">
                    <td colSpan="5">{t('Итого')} · {chekItogText}</td>
                    <td></td>
                    <td className="num" data-label={t('Сумма')} data-testid="sr-cheki-itogo">{chekItogoSumma()}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          ) : tab === 'products' ? (
            <table className="table-cards">
              <thead>
                <tr>
                  <th>{t('Товар')}</th><th className="num">{t('Продано')}</th><th className="num">{t('Выручка')}</th>
                  <th className="num">{t('Себестоимость')}</th><th className="num">{t('Прибыль')}</th><th className="num">{t('Маржа')}</th>
                </tr>
              </thead>
              <tbody>
                {pgT.slice.map((r) => (
                  <tr key={r.key}>
                    <td className="cell-main"><b>{r.name}</b>{r.category ? <div className="tag-cat">{t(r.category)}</div> : null}</td>
                    <td className="num" data-label={t('Продано')}>{r.qty}</td>
                    {/* Выручка — в сомони: долларовая вошла в неё по курсу своего чека. Под
                        ней мелко — сколько из этого продано по доллару (1.8.37) */}
                    <td className="num" data-label={t('Выручка')}>
                      <b>{money(r.revenue)}</b>
                      {r.revenueUsd > 0 && <div className="tag-cat" data-testid="sr-tov-usd">{t('по доллару')}: {dollary(r.revenueUsd)}</div>}
                    </td>
                    <td className="num" data-label={t('Себестоимость')}>{money(r.cost)}</td>
                    <td className="num" data-label={t('Прибыль')} style={{ color: r.profit < 0 ? 'var(--danger)' : 'var(--green)' }}>{money(r.profit)}</td>
                    <td className="num" data-label={t('Маржа')}>{String(r.margin).replace('.', ',')}%</td>
                  </tr>
                ))}
                {tovRows.length === 0 && <tr><td colSpan="6" className="empty">{loading ? t('Загружаем…') : t('За этот период продаж нет')}</td></tr>}
              </tbody>
              {tovRows.length > 0 && (
                <tfoot>
                  <tr className="zak-total">
                    <td colSpan="2">{t('Итого')}</td>
                    <td className="num" data-label={t('Выручка')}>
                      {money(tovItogo.revenue)}
                      {tovItogo.revenueUsd > 0 && <div className="tag-cat">{t('по доллару')}: {dollary(tovItogo.revenueUsd)}</div>}
                    </td>
                    <td className="num" data-label={t('Себестоимость')}>{money(tovItogo.cost)}</td>
                    <td className="num" data-label={t('Прибыль')}>{money(tovItogo.profit)}</td>
                    <td></td>
                  </tr>
                </tfoot>
              )}
            </table>
          ) : (
            <table className="table-cards">
              <thead>
                <tr>
                  <th>{t('Дата')}</th><th>{t('Чек')}</th><th>{t('Кассир')}</th><th>{t('Товар')}</th><th className="num">{t('Кол-во')}</th>
                  <th className="num">{t('Цена')}</th><th className="num">{t('Скидка')}</th><th className="num">{t('Сумма')}</th><th>{t('Оплата')}</th>
                </tr>
              </thead>
              <tbody>
                {pgV.slice.map((r, n) => (
                  <tr key={r.saleId + ':' + n}>
                    <td data-label={t('Дата')} style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(r.date)}</td>
                    <td data-label={t('Чек')} className="tag-cat">{chekNomer(r.date)}</td>
                    <td data-label={t('Кассир')}>{r.cashier || '—'}</td>
                    <td className="cell-main"><b>{r.name}</b></td>
                    <td className="num" data-label={t('Кол-во')}>{r.qty}</td>
                    {/* Долларовая строка (1.8.37) — в долларах: это другие деньги, и
                        складывать их с сомониевыми нельзя */}
                    <td className="num" data-label={t('Цена')}>{r.currency === 'usd' ? dollary(r.price) : money(r.price)}</td>
                    <td className="num" data-label={t('Скидка')}>{r.discount > 0 ? '−' + (r.currency === 'usd' ? dollary(r.discount) : money(r.discount)) : '—'}</td>
                    <td className="num" data-label={t('Сумма')}><b>{r.currency === 'usd' ? dollary(r.sum) : money(r.sum)}</b></td>
                    <td data-label={t('Оплата')}><span>{payLabel(r.payment, t)}{r.payVia ? <span className="tag-cat"> · {r.payVia}</span> : null}</span></td>
                  </tr>
                ))}
                {vseRows.length === 0 && <tr><td colSpan="9" className="empty">{loading ? t('Загружаем…') : t('За этот период продаж нет')}</td></tr>}
              </tbody>
              {vseRows.length > 0 && (
                <tfoot>
                  <tr className="zak-total">
                    <td colSpan="6">{t('Итого')}</td>
                    <td className="num" data-label={t('Скидка')}>
                      {vseItogo.discount > 0 ? '−' + money(vseItogo.discount) : '—'}
                      {vseItogo.discountUsd > 0 && <div className="tag-cat">−{dollary(vseItogo.discountUsd)}</div>}
                    </td>
                    <td className="num" data-label={t('Сумма')} data-testid="sr-vse-itogo">
                      {money(vseItogo.sum)}
                      {vseItogo.sumUsd > 0 && <div className="tag-cat">{dollary(vseItogo.sumUsd)}</div>}
                    </td>
                    <td></td>
                  </tr>
                </tfoot>
              )}
            </table>
          )}
        </div>
        {tab === 'cheki' ? <Pagination {...pgC} /> : tab === 'products' ? <Pagination {...pgT} /> : <Pagination {...pgV} />}
      </div>

      {kartochka && <TovaryOkno vid={kartochka} poTov={poTov} onClose={() => setKartochka(null)} />}
      {otkryt && <ChekOkno row={otkryt} products={products} onClose={() => setOtkryt(null)} />}
    </Layout>
  )
}

function Metric({ label, value, sub, Icon, good, onClick, title, testid }) {
  // Карточка с действием — кнопка: и мышью, и с клавиатуры
  const act = onClick
    ? { role: 'button', tabIndex: 0, title, onClick, onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick() } } }
    : {}
  return (
    <div className={'metric' + (onClick ? ' clickable' : '')} {...act} data-testid={testid}>
      <div className="metric-head">
        <div className="label">{label}</div>
        <div className="ic-box" style={good ? { background: 'var(--green-soft, var(--accent-soft))', color: 'var(--green)' } : undefined}><Icon size={19} /></div>
      </div>
      <div className="value">{value}</div>
      {sub ? <div className="sub">{sub}</div> : null}
    </div>
  )
}

// ── Окно карточки «Выручка» / «Себестоимость» / «Прибыль» ──
// Из каких товаров сложилась цифра за период — от самого большого вклада
const KARTOCHKI = {
  revenue: { title: 'Выручка по товарам', key: 'revenue' },
  cost: { title: 'Себестоимость по товарам', key: 'cost' },
  profit: { title: 'Прибыль по товарам', key: 'profit' },
}
function TovaryOkno({ vid, poTov, onClose }) {
  const t = useT()
  const k = KARTOCHKI[vid] || KARTOCHKI.revenue
  const list = [...poTov.rows].sort((a, b) => b[k.key] - a[k.key])
  // okno-itogi — строка итога «подпись — сумма» на телефоне (m-otchety.css)
  return (
    <Modal className="okno-itogi" wide title={t(k.title)} onClose={onClose}>
      {/* На телефоне — карточками, и список листается вместе с окном (m-otchety.css) */}
      <div className="okno-spisok" style={{ maxHeight: '56vh', overflow: 'auto' }}>
        <table className="table-cards" data-testid="sr-okno">
          <thead>
            <tr>
              <th>{t('Товар')}</th><th className="num">{t('Продано')}</th><th className="num">{t('Выручка')}</th>
              <th className="num">{t('Себестоимость')}</th><th className="num">{t('Прибыль')}</th>
            </tr>
          </thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.key || r.name}>
                <td className="cell-main"><b>{r.name}</b>{r.category ? <div className="tag-cat">{t(r.category)}</div> : null}</td>
                <td className="num" data-label={t('Продано')}>{r.qty}</td>
                <td className="num" data-label={t('Выручка')} style={k.key === 'revenue' ? { fontWeight: 700 } : undefined}>{money(r.revenue)}</td>
                <td className="num" data-label={t('Себестоимость')} style={k.key === 'cost' ? { fontWeight: 700 } : undefined}>{money(r.cost)}</td>
                <td className="num" data-label={t('Прибыль')} style={{ color: r.profit < 0 ? 'var(--danger)' : 'var(--green)', fontWeight: k.key === 'profit' ? 700 : undefined }}>{money(r.profit)}</td>
              </tr>
            ))}
            {list.length === 0 && <tr><td colSpan="5" className="empty">{t('За этот период продаж нет')}</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="total-row big"><span>{t('Итого')}</span><span>{money(poTov.itogo[k.key])}</span></div>
      <div className="modal-actions"><button className="btn" onClick={onClose}>{t('Закрыть')}</button></div>
    </Modal>
  )
}
