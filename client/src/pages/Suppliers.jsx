import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { LuTruck, LuPlus, LuPencil, LuTrash2, LuBanknote, LuHandCoins, LuPackagePlus, LuCircleDollarSign, LuReceipt, LuWallet, LuFileSpreadsheet } from 'react-icons/lu'
import Layout from '../components/Layout'
import StickyBar, { useTelefon } from '../components/StickyBar'
import { Modal, useToast, useDialog } from '../components/ui'
import { Pagination, usePagination } from '../components/Pagination'
import NumberInput from '../components/NumberInput'
import { useCollection, money, db, onChanged, refresh } from '../db/store'
import { api } from '../db/api'
import { fmtDate, fmtDateTime } from '../lib/time'
import { useT } from '../lib/i18n'
import KameraKnopka from '../components/KameraKnopka'
import { poiskZapros, tovarPodhodit } from '../lib/poisk'
import { useCan, getUser } from '../db/auth'
import ExportPechat, { PrintSheet } from '../components/ExportPechat'
import { PeriodPicker, presetPeriod, periodRange, periodText, useDeepPeriod } from '../components/Period'
import { zakupkiIOplaty } from '../lib/otchety'
import { skachatXlsx } from '../lib/excel'
import SupplierDebtsPanel, { useDolgiPostavshikam } from './SupplierDebts'
import { SupplierPayPanel, SupplierPaymentsTable } from '../components/SupplierMoney'
import PostavshikiIzExcel from '../components/PostavshikiIzExcel'

// ── Поставщики и долги перед ними ──
// Магазин берёт товар у дистрибьюторов в долг. Приход записывался, а кому и сколько
// магазин должен — не было нигде. Здесь: список поставщиков с долгом, карточка с
// историей (приходы в долг и оплаты) и сама оплата.
//
// Оплата поставщику — не расход: товар уже учтён при продаже по закупочной цене.
// Но если деньги взяты из ящика кассы, смена обязана это знать — такая оплата
// привязана к открытой смене и отменяется, только пока смена открыта.

// Какая вкладка открыта — помнится на устройстве
const VKLADKA = 'apteka_postavshiki_vkladka'

export default function Suppliers() {
  const can = useCan()
  const t = useT()
  const toast = useToast()
  const dialog = useDialog()
  const telefon = useTelefon()
  const suppliers = useCollection('suppliers')
  const [q, setQ] = useState('')
  const [form, setForm] = useState(null) // { id?, name, phone, note, openingDebt }
  const [cardId, setCardId] = useState(null)
  // Поставщики с долгами из Excel (1.8.29): магазин переходит со своей прежней программы
  const [izExcel, setIzExcel] = useState(false)
  // Карточки сверху: долги, закуплено и оплачено — открывают окно с поставщиками
  const [okno, setOkno] = useState(null)
  const kartochka = (vid) => ({
    role: 'button',
    tabIndex: 0,
    onClick: () => setOkno(vid),
    onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOkno(vid) } },
  })

  // ── Вкладки: список поставщиков и сводка долгов ──
  // Раньше это были две плитки меню про одно и то же. Адрес ?tab=debts ведёт сразу
  // в сводку — по нему же работает прежняя ссылка «Долги поставщикам»
  const { search } = useLocation()
  const [tab, setTabRaw] = useState(() => {
    if (new URLSearchParams(search).get('tab') === 'debts') return 'debts'
    try {
      return localStorage.getItem(VKLADKA) === 'debts' ? 'debts' : 'list'
    } catch {
      return 'list'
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
  const dolgi = useDolgiPostavshikam()

  // ── Закупки и оплаты за период ──
  // Одна таблица по датам: что у кого купили, сколько, почём, сколько оплатили
  // сразу и сколько ушло в долг; погашения долга и возвраты товара — отдельными строками
  const arrivalsCached = useCollection('arrivals')
  const paymentsCached = useCollection('supplierPayments')
  const returnsCached = useCollection('supplierReturns')
  const products = useCollection('products')
  const [period, setPeriod] = useState(() => presetPeriod('month'))
  const [supFilter, setSupFilter] = useState('')
  const [hq, setHq] = useState('')
  const range = useMemo(() => periodRange(period), [period])
  const { deep, loading: loadingOlder } = useDeepPeriod(['arrivals', 'supplierPayments', 'supplierReturns'], range)
  const zak = useMemo(
    () =>
      zakupkiIOplaty({
        arrivals: deep.arrivals || arrivalsCached,
        supplierPayments: deep.supplierPayments || paymentsCached,
        supplierReturns: deep.supplierReturns || returnsCached,
        products,
        from: range.from,
        to: range.to,
        supplierId: supFilter,
        t,
      }),
    [deep, arrivalsCached, paymentsCached, returnsCached, products, range, supFilter, t],
  )
  // Поиск — по товару, поставщику или штрихкоду товара
  const zakRows = useMemo(() => {
    const z = poiskZapros(hq)
    if (!z) return zak.rows
    return zak.rows.filter((r) => tovarPodhodit(z, `${r.name} ${r.supplier}`, r.barcode))
  }, [zak.rows, hq])
  const pgH = usePagination(zakRows, 15, `${hq}|${supFilter}|${period.from}|${period.to}`)
  const zakItogo = useMemo(
    () => zakRows.reduce((s, r) => ({ sum: s.sum + r.sum, paid: s.paid + r.paid, debt: s.debt + r.debt }), { sum: 0, paid: 0, debt: 0 }),
    [zakRows],
  )
  const supName = (r) => r.supplier || (r.supplierId ? suppliers.find((s) => s.id === r.supplierId)?.name : '') || t('без поставщика')

  const exCols = [
    { header: t('Дата'), key: 'date', width: 17 },
    { header: t('Поставщик'), key: 'supplier', width: 24 },
    { header: t('Товар'), key: 'name', width: 36 },
    { header: t('Кол-во'), key: 'qty', width: 14 },
    { header: t('Цена'), key: 'price', width: 12, money: true },
    { header: t('Сумма'), key: 'sum', width: 13, money: true },
    { header: t('Оплачено'), key: 'paid', width: 13, money: true },
    { header: t('Долг'), key: 'debt', width: 13, money: true },
    { header: t('Принял'), key: 'user', width: 14 },
  ]
  const exRows = zakRows.map((r) => ({
    date: fmtDateTime(r.date),
    supplier: supName(r),
    name: r.name,
    qty: r.qty,
    price: r.kind !== 'pay' ? r.price : '',
    sum: r.kind !== 'pay' ? r.sum : '',
    paid: r.paid,
    debt: r.debt,
    user: r.user || '',
  }))
  const exItogi = { date: t('Итого'), sum: Math.round(zakItogo.sum * 100) / 100, paid: Math.round(zakItogo.paid * 100) / 100, debt: Math.round(zakItogo.debt * 100) / 100 }
  const exPodzag = `${periodText(period, t)}${supFilter ? ' · ' + (suppliers.find((s) => s.id === supFilter)?.name || '') : ''}`
  const exportZakupki = () =>
    skachatXlsx({
      fayl: t('Закупки и оплаты'),
      zagolovok: `${getUser()?.pharmacy?.name || ''} — ${t('Закупки и оплаты поставщикам')}`,
      podzag: exPodzag,
      cols: exCols,
      rows: exRows,
      itogi: exItogi,
    })

  const totalDebt = useMemo(() => suppliers.reduce((s, x) => s + (Number(x.debt) || 0), 0), [suppliers])
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return suppliers.filter((s) => !needle || s.name.toLowerCase().includes(needle) || String(s.phone || '').includes(needle))
  }, [suppliers, q])
  const pg = usePagination(list, 10, q)

  function save() {
    const name = (form.name || '').trim()
    if (!name) return toast(t('Укажите название поставщика'), 'err')
    if (suppliers.some((s) => s.id !== form.id && s.name.toLowerCase() === name.toLowerCase())) {
      return toast(t('Поставщик с таким названием уже есть'), 'err')
    }
    const data = { name, phone: (form.phone || '').trim(), note: (form.note || '').trim() }
    const done = form.id
      ? db.update('suppliers', form.id, data)
      : db.push('suppliers', { ...data, openingDebt: Math.max(0, Number(form.openingDebt) || 0) })
    done.then(() => toast(form.id ? t('Поставщик изменён') : t('Поставщик добавлен'))).catch((e) => toast(t(e.message), 'err'))
    setForm(null)
  }

  // Загрузка списка из Excel. Ответ сервера (и кассы без связи) — сколько заведено, сколько
  // уже было и сколько строк отброшено: это говорится вслух, иначе непонятно, почему
  // поставщиков стало меньше, чем строк в файле
  async function zagruzitIzExcel(items) {
    const r = await api.post('/suppliers/import', { suppliers: items })
    await refresh('suppliers')
    const chasti = [`${t('заведено')}: ${r?.created || 0}`]
    if (r?.existed) chasti.push(`${t('уже были')}: ${r.existed}`)
    if (r?.dropped) chasti.push(`${t('отброшено')}: ${r.dropped}`)
    toast(`${t('Поставщики загружены')} — ${chasti.join(', ')}`)
  }

  async function remove(s) {
    if ((Number(s.debt) || 0) !== 0) return toast(t('У поставщика есть долг — сначала закройте его'), 'err')
    const ok = await dialog.confirm({
      title: t('Удалить поставщика?'),
      message: `«${s.name}» ${t('исчезнет из списка. Его приходы останутся в журнале.')}`,
      danger: true,
      confirmText: t('Удалить'),
    })
    if (!ok) return
    db.remove('suppliers', s.id)
      .then(() => toast(t('Поставщик удалён')))
      .catch((e) => toast(t(e.message), 'err'))
  }

  // ── Лента «Закупки и оплаты» и список поставщиков ──
  // На компьютере — лента, под ней список. На телефоне (17.11.2026) — наоборот: строка ленты там
  // карточка в 270 px, за месяц их десятки, и список — единственное место с «Долг и оплата»,
  // правкой и удалением поставщика — оказывался за девятью экранами, а новый поставщик — в самом
  // низу. Выбор поставщика ленты на телефоне — в шапке панели: закреплён при прокрутке только
  // поиск, вдвоём они занимали полосой 121 px, с нижней полосой — почти четверть экрана
  const supSelect = (
    <select value={supFilter} onChange={(e) => setSupFilter(e.target.value)} aria-label={t('Поставщик')} style={{ maxWidth: 260 }}>
      <option value="">{t('Все поставщики')}</option>
      {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
    </select>
  )
  // prh-head, prh-stick: на телефоне края шапки и поиска — вровень с карточками ниже
  const zakupkiPanel = (
    <div className="panel" key="zak" data-tour="sup.history" style={{ padding: 0, marginBottom: 16 }}>
      <div className="prh-head" style={{ padding: '16px 16px 0' }}>
        <h2 style={{ marginBottom: 12 }}><span className="h2-title"><span className="ic"><LuReceipt size={17} /></span>{t('Закупки и оплаты')}</span>
          {loadingOlder && <span className="tag-cat">{t('загружаем…')}</span>}
        </h2>
        <PeriodPicker value={period} onChange={setPeriod} tour="sup.period" />
        {telefon && <div className="sup-zak-filter">{supSelect}</div>}
      </div>
      <StickyBar panel pad="10px 16px 14px" className="prh-stick">
        <div className="toolbar">
          <div className="search kamera-pole">
            <input placeholder={t('Товар, штрихкод или поставщик…')} value={hq} onChange={(e) => setHq(e.target.value)} />
            <KameraKnopka onCode={setHq} testid="kamera-postavshiki" />
          </div>
          {!telefon && supSelect}
        </div>
      </StickyBar>
      <div className="table-cards-wrap">
        <table className="table-cards zak-table prh-cards">
          <thead>
            <tr>
              <th>{t('Дата')}</th><th>{t('Поставщик')}</th><th>{t('Товар')}</th><th className="num">{t('Кол-во')}</th>
              <th className="num">{t('Цена')}</th><th className="num">{t('Сумма')}</th><th className="num">{t('Оплачено')}</th><th className="num">{t('Долг')}</th><th>{t('Принял')}</th>
            </tr>
          </thead>
          <tbody>
            {pgH.slice.map((r) => {
              // У оплаты долга нет ни количества, ни цены, ни суммы: на телефоне в её карточке
              // этих пустых строк нет (cell-hide), на компьютере в таблице — прочерки, как были
              const net = r.kind === 'pay' ? ' cell-hide' : ''
              return (
                <tr key={r.id} className={r.kind === 'pay' ? 'zak-pay' : r.kind === 'ret' ? 'zak-ret' : ''}>
                  <td data-label={t('Дата')} style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(r.date)}</td>
                  <td data-label={t('Поставщик')}>{supName(r)}</td>
                  <td className="cell-main">
                    {r.kind === 'pay' ? (
                      <span className="zak-pay-name"><LuBanknote size={14} /> {r.name}{r.fromCash && <span className="badge cash" style={{ marginLeft: 6 }}>{t('из кассы')}</span>}</span>
                    ) : <b>{r.name}</b>}
                  </td>
                  <td className={'num' + net} data-label={t('Кол-во')}>{r.qty || '—'}</td>
                  <td className={'num' + net} data-label={t('Цена')}>{r.kind !== 'pay' ? money(r.price) : '—'}</td>
                  <td className={'num' + net} data-label={t('Сумма')}>{r.kind === 'buy' ? <b>{money(r.sum)}</b> : r.kind === 'ret' ? <b>−{money(-r.sum)}</b> : '—'}</td>
                  <td className="num" data-label={t('Оплачено')} style={{ color: r.paid > 0 ? 'var(--green)' : undefined }}>{r.paid < 0 ? '−' + money(-r.paid) : money(r.paid)}</td>
                  <td className="num" data-label={t('Долг')} style={{ color: r.debt > 0 ? 'var(--danger)' : r.debt < 0 ? 'var(--green)' : undefined }}>
                    {r.debt < 0 ? '−' + money(-r.debt) : money(r.debt)}
                  </td>
                  <td data-label={t('Принял')} className="tag-cat">{r.user || '—'}</td>
                </tr>
              )
            })}
            {zakRows.length === 0 && (
              <tr><td colSpan="9" className="empty">{loadingOlder ? t('Загружаем…') : t('За этот период закупок и оплат нет')}</td></tr>
            )}
          </tbody>
          {zakRows.length > 0 && (
            <tfoot>
              <tr className="zak-total">
                <td colSpan="5">{t('Итого за период')}</td>
                <td className="num" data-label={t('Сумма')}>{zakItogo.sum < 0 ? '−' + money(-zakItogo.sum) : money(zakItogo.sum)}</td>
                <td className="num" data-label={t('Оплачено')}>{zakItogo.paid < 0 ? '−' + money(-zakItogo.paid) : money(zakItogo.paid)}</td>
                <td className="num" data-label={t('Долг')}>{zakItogo.debt < 0 ? '−' + money(-zakItogo.debt) : money(zakItogo.debt)}</td>
                <td className="cell-hide"></td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <Pagination {...pgH} />
    </div>
  )
  const spisokPanel = (
    <div className="panel" key="spisok" data-tour="sup.list" style={{ padding: 0 }}>
      <div className="prh-head" style={{ padding: '16px 16px 0' }}>
        <h2 style={{ marginBottom: 2 }}><span className="h2-title"><span className="ic"><LuTruck size={17} /></span>{t('Список поставщиков')}</span></h2>
      </div>
      <StickyBar panel pad="10px 16px 14px" className="prh-stick">
        <div className="toolbar">
          <input className="search" placeholder={t('Поиск по названию или телефону…')} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </StickyBar>
      <div className="table-cards-wrap">
        <table className="table-cards prh-cards">
          <thead>
            <tr><th>{t('Поставщик')}</th><th>{t('Телефон')}</th><th className="num">{t('Долг')}</th><th></th></tr>
          </thead>
          <tbody>
            {pg.slice.map((s) => (
              <tr key={s.id}>
                <td className="cell-main">
                  <b>{s.name}</b>
                  {s.note ? <div className="tag-cat">{s.note}</div> : null}
                </td>
                <td data-label={t('Телефон')}>{s.phone || '—'}</td>
                <td className="num" data-label={t('Долг')}>
                  <span className={'badge ' + ((Number(s.debt) || 0) > 0 ? 'debt' : 'ok')}>{money(s.debt)}</span>
                </td>
                <td className="num cell-actions" style={{ whiteSpace: 'nowrap', justifyContent: 'flex-end' }}>
                  <button className="btn ghost sm" data-tour="sup.card" onClick={() => setCardId(s.id)}>
                    <span className="ic"><LuHandCoins size={15} /></span> {t('Долг и оплата')}
                  </button>{' '}
                  {can('suppliers.edit') && (
                    <><button className="btn ghost sm icon" onClick={() => setForm({ id: s.id, name: s.name, phone: s.phone || '', note: s.note || '' })} title={t('Изменить')} aria-label={`${t('Изменить')}: ${s.name}`}><LuPencil size={15} /></button>{' '}</>
                  )}
                  {can('suppliers.delete') && (
                    <button className="btn ghost sm icon" onClick={() => remove(s)} title={t('Удалить')} aria-label={`${t('Удалить')}: ${s.name}`}><LuTrash2 size={15} /></button>
                  )}
                </td>
              </tr>
            ))}
            {list.length === 0 && (
              <tr><td colSpan="4" className="empty">{suppliers.length ? t('Ничего не найдено') : t('Поставщиков пока нет')}</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <Pagination {...pg} />
    </div>
  )

  return (
    <Layout
      title={t('Поставщики')}
      subtitle={tab === 'debts' ? `${t('Всего должны')}: ${money(dolgi.s.total)}` : t('Кому и сколько должен магазин')}
      actions={
        tab === 'debts' ? (
          <ExportPechat onExcel={dolgi.exportExcel} />
        ) : (
          <>
            <ExportPechat onExcel={exportZakupki} />
            {can('suppliers.edit') && can('suppliers.view') && (
              <button className="btn ghost" onClick={() => setIzExcel(true)} data-testid="sup-iz-excel">
                <span className="ic"><LuFileSpreadsheet size={16} /></span> {t('Из Excel')}
              </button>
            )}
            {can('suppliers.edit') && <button className="btn" data-tour="sup.add" onClick={() => setForm({ name: '', phone: '', note: '', openingDebt: '' })}>
              <span className="ic"><LuPlus size={16} /></span> {t('Добавить поставщика')}
            </button>}
          </>
        )
      }
    >
      <div className="chips sup-tabs" data-tour="sup.tabs" style={{ marginBottom: 14 }}>
        <button className={'chip ' + (tab === 'list' ? 'active' : '')} data-tour="sup.tab-list" onClick={() => setTab('list')}>
          <LuTruck size={14} style={{ marginRight: 6, verticalAlign: -2 }} />{t('Поставщики')}
        </button>
        <button className={'chip ' + (tab === 'debts' ? 'active' : '')} data-tour="sup.tab-debts" onClick={() => setTab('debts')}>
          <LuCircleDollarSign size={14} style={{ marginRight: 6, verticalAlign: -2 }} />{t('Долги поставщикам')}
          {totalDebt > 0 && <span className="chip-badge">{money(totalDebt)}</span>}
        </button>
      </div>

      {tab === 'debts' && <SupplierDebtsPanel dolgi={dolgi} onOpen={(p) => setCardId(p.id)} />}

      {tab === 'list' && (<>
      <PrintSheet zagolovok={t('Закупки и оплаты поставщикам')} podzag={exPodzag} cols={exCols} rows={exRows} itogi={exItogi} />

      <div className="cards" style={{ marginBottom: 16 }}>
        <div className="metric clickable" data-tour="sup.total" {...kartochka('dolg')} data-testid="card-sup-dolg">
          <div className="metric-head">
            <div className="label">{t('Долги поставщикам')}</div>
            <div className="ic-box" style={{ background: 'var(--danger-soft)', color: 'var(--danger)' }}><LuTruck size={19} /></div>
          </div>
          <div className="value">{money(totalDebt)}</div>
          <div className="sub">{suppliers.filter((s) => (Number(s.debt) || 0) > 0).length} {t('поставщик(ов) с долгом')}</div>
        </div>
        <div className="metric clickable" {...kartochka('zakupleno')} data-testid="card-sup-zakupleno">
          <div className="metric-head">
            <div className="label">{t('Закуплено за период')}</div>
            <div className="ic-box" style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}><LuReceipt size={19} /></div>
          </div>
          <div className="value">{money(zakItogo.sum)}</div>
          <div className="sub">{periodText(period, t)}</div>
        </div>
        <div className="metric clickable" {...kartochka('oplacheno')} data-testid="card-sup-oplacheno">
          <div className="metric-head">
            <div className="label">{t('Оплачено за период')}</div>
            <div className="ic-box" style={{ background: 'var(--green-soft, var(--accent-soft))', color: 'var(--green)' }}><LuWallet size={19} /></div>
          </div>
          <div className="value">{money(zakItogo.paid)}</div>
          <div className="sub">{t('сразу при приходе и погашения долга')}</div>
        </div>
      </div>
      {/* На телефоне список в окне не листается отдельно от окна (prh-okno-list): две прокрутки
          одна в другой пальцем не разобрать — листается всё окно целиком */}
      {okno === 'dolg' && (
        <Modal title={t('Долги поставщикам')} onClose={() => setOkno(null)} className="prh-okno">
          <div className="prh-okno-list" style={{ maxHeight: '56vh', overflow: 'auto' }} data-testid="sup-okno">
            {suppliers.filter((x) => (Number(x.debt) || 0) > 0).sort((a, b) => (Number(b.debt) || 0) - (Number(a.debt) || 0)).map((x) => (
              <div
                className="total-row clickable"
                key={x.id}
                role="button"
                tabIndex={0}
                title={t('Открыть карточку поставщика')}
                style={{ cursor: 'pointer' }}
                onClick={() => { setOkno(null); setCardId(x.id) }}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOkno(null); setCardId(x.id) } }}
              >
                <span><b>{x.name}</b>{x.phone ? <span className="tag-cat"> · {x.phone}</span> : null}</span>
                <span style={{ color: 'var(--danger)' }}>{money(x.debt)}</span>
              </div>
            ))}
            {totalDebt <= 0 && <div className="empty">{t('Долгов нет')}</div>}
          </div>
          <div className="total-row big"><span>{t('Всего должны')}</span><span>{money(totalDebt)}</span></div>
          <div className="modal-actions"><button className="btn" onClick={() => setOkno(null)}>{t('Закрыть')}</button></div>
        </Modal>
      )}
      {(okno === 'zakupleno' || okno === 'oplacheno') && (() => {
        const m = new Map()
        for (const r of zakRows) {
          const k = r.supplierId || r.supplier || ''
          const x = m.get(k) || { name: r.supplier || t('Без поставщика'), sum: 0, paid: 0 }
          x.sum += r.sum
          x.paid += r.paid
          m.set(k, x)
        }
        const key = okno === 'zakupleno' ? 'sum' : 'paid'
        const list = [...m.values()].filter((x) => Math.abs(x[key]) >= 0.005).sort((a, b) => b[key] - a[key])
        return (
          <Modal wide title={`${okno === 'zakupleno' ? t('Закуплено за период') : t('Оплачено за период')} · ${periodText(period, t)}`} onClose={() => setOkno(null)} className="prh-okno">
            <div className="prh-okno-list" style={{ maxHeight: '56vh', overflow: 'auto' }}>
              <table className="table-cards" data-testid="sup-okno">
                <thead><tr><th>{t('Поставщик')}</th><th className="num">{t('Закуплено')}</th><th className="num">{t('Оплачено')}</th></tr></thead>
                <tbody>
                  {list.map((x) => (
                    <tr key={x.name}>
                      <td className="cell-main"><b>{x.name}</b></td>
                      <td className="num" data-label={t('Закуплено')} style={key === 'sum' ? { fontWeight: 700 } : undefined}>{money(x.sum)}</td>
                      <td className="num" data-label={t('Оплачено')} style={key === 'paid' ? { fontWeight: 700, color: 'var(--green)' } : { color: 'var(--green)' }}>{money(x.paid)}</td>
                    </tr>
                  ))}
                  {list.length === 0 && <tr><td colSpan="3" className="empty">{t('Нет данных за этот период')}</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="total-row big"><span>{t('Итого')}</span><span>{money(zakItogo[key])}</span></div>
            <div className="modal-actions"><button className="btn" onClick={() => setOkno(null)}>{t('Закрыть')}</button></div>
          </Modal>
        )
      })()}

      {telefon ? [spisokPanel, zakupkiPanel] : [zakupkiPanel, spisokPanel]}
      </>)}

      {form && (
        <Modal title={form.id ? t('Изменить поставщика') : t('Новый поставщик')} onClose={() => setForm(null)} className="prh-okno">
          <div className="field">
            <label htmlFor="supName">{t('Название')}</label>
            <input id="supName" value={form.name} maxLength={120} autoFocus onChange={(e) => setForm({ ...form, name: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && save()} placeholder={t('Напр. Опт-Маркет')} />
          </div>
          <div className="row">
            <div className="field" style={{ flex: 1 }}>
              <label htmlFor="supPhone">{t('Телефон')}</label>
              <input id="supPhone" value={form.phone} maxLength={60} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </div>
            {!form.id && (
              <div className="field" style={{ flex: 1 }}>
                <label htmlFor="supDebt">{t('Долг на сегодня (сомони)')}</label>
                <NumberInput id="supDebt" value={form.openingDebt} placeholder="0" onChange={(e) => setForm({ ...form, openingDebt: e.target.value })} />
              </div>
            )}
          </div>
          {!form.id && (
            <div className="tag-cat" style={{ marginTop: -6, marginBottom: 12 }}>
              {t('Сколько магазин уже должен этому поставщику. Дальше долг растёт с приходами в долг и уменьшается оплатами.')}
            </div>
          )}
          <div className="field">
            <label htmlFor="supNote">{t('Примечание (необязательно)')}</label>
            <input id="supNote" value={form.note} maxLength={500} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder={t('напр. привозит по вторникам')} />
          </div>
          <div className="modal-actions">
            <button className="btn ghost" onClick={() => setForm(null)}>{t('Отмена')}</button>
            <button className="btn" data-tour="sup.save" onClick={save}>{t('Сохранить')}</button>
          </div>
        </Modal>
      )}

      {cardId && <SupplierCard id={cardId} supplier={suppliers.find((s) => s.id === cardId)} onClose={() => setCardId(null)} />}
      {izExcel && <PostavshikiIzExcel onClose={() => setIzExcel(false)} onUpload={zagruzitIzExcel} t={t} />}
    </Layout>
  )
}

// ── Карточка поставщика: долг, откуда он взялся, оплата ──
// Оплата и список оплат — общие с вкладкой «Платежи и баланс» прихода (SupplierMoney.jsx)
// Сколько последних оплат и приходов видно в карточке на телефоне (остальные — по кнопке)
const OKNO_MALO = 10
function SupplierCard({ id, supplier, onClose }) {
  const t = useT()
  const toast = useToast()
  const [card, setCard] = useState(null)

  const load = useCallback(() => {
    api.get('/suppliers/' + id).then(setCard).catch((e) => toast(t(e.message), 'err'))
  }, [id, toast, t])
  useEffect(() => {
    load()
  }, [load])
  // Приход в долг или оплата на другом устройстве — карточка перечитывается
  useEffect(
    () => onChanged((keys) => keys.some((k) => ['suppliers', 'supplierPayments', 'arrivals'].includes(k)) && load()),
    [load],
  )
  const debt = Number(supplier?.debt ?? card?.debt ?? 0)
  const name = supplier?.name || card?.name || ''
  // Телефон: у списков окна нет своей прокрутки — листается всё окно (m-prihod.css), а сервер
  // присылает оплаты и приходы за всё время, до 500 тех и других. У давнего поставщика окно
  // вытянулось бы на десятки экранов, и «Готово» с «Приход товара» ушли бы в самый низ.
  // Поэтому там видно последние 10 (сервер присылает новые первыми), остальные — по кнопке
  const telefon = useTelefon()
  const [vsePay, setVsePay] = useState(false)
  const [vseArr, setVseArr] = useState(false)
  const pays = card?.payments || []
  const arrs = card?.arrivals || []
  const malo = (list, vse) => (telefon && !vse ? list.slice(0, OKNO_MALO) : list)
  const eshche = (list, vse, open) =>
    telefon && !vse && list.length > OKNO_MALO && (
      <button type="button" className="btn ghost sm prh-okno-more" onClick={open}>
        {t('Показать все')} ({list.length})
      </button>
    )

  return (
    <Modal wide title={<><span className="ic"><LuTruck size={18} /></span>{name}</>} onClose={onClose} className="prh-okno">
      <div className="mini-cards sup-card-cards">
        <div className="mini-card"><div className="m-label">{t('Долг сейчас')}</div><div className="m-value sm" style={{ color: debt > 0 ? 'var(--danger)' : undefined }}>{money(debt)}</div></div>
        <div className="mini-card"><div className="m-label">{t('Начальный долг')}</div><div className="m-value sm">{money(card?.openingDebt || 0)}</div></div>
        <div className="mini-card"><div className="m-label">{t('Телефон')}</div><div className="m-value sm">{supplier?.phone || card?.phone || '—'}</div></div>
      </div>

      <SupplierPayPanel supplierId={id} debt={debt} onPaid={load} tour="sup.pay" style={{ marginBottom: 14 }} />

      {/* На телефоне списки не листаются отдельно от окна (prh-okno-list): две прокрутки
          одна в другой пальцем не разобрать — листается всё окно целиком */}
      <h2 style={{ fontSize: 14, margin: '0 0 8px' }}>{t('Оплаты')}</h2>
      <div className="prh-okno-list" style={{ maxHeight: '32vh', overflow: 'auto', marginBottom: 14 }}>
        {card && <SupplierPaymentsTable payments={malo(pays, vsePay)} onRemoved={load} />}
        {card && eshche(pays, vsePay, () => setVsePay(true))}
      </div>

      <h2 style={{ fontSize: 14, margin: '0 0 8px' }}>{t('Приходы от поставщика')}</h2>
      <div className="prh-okno-list" style={{ maxHeight: '32vh', overflow: 'auto' }}>
        <table className="table-cards">
          <thead><tr><th>{t('Дата')}</th><th>{t('Кто принял')}</th><th className="num">{t('Сумма')}</th><th className="num">{t('В долг')}</th></tr></thead>
          <tbody>
            {malo(arrs, vseArr).map((a) => (
              <tr key={a.id}>
                <td className="cell-main" style={{ whiteSpace: 'nowrap' }}>{fmtDate(a.date)} <span className="tag-cat">· {a.lines} {t('поз.')}</span></td>
                <td data-label={t('Кто принял')}>{a.user?.name || '—'}</td>
                <td className="num" data-label={t('Сумма')}>{money(a.total)}</td>
                <td className="num" data-label={t('В долг')} style={{ color: Number(a.debt) > 0 ? 'var(--danger)' : undefined }}>{money(a.debt)}</td>
              </tr>
            ))}
            {card && !card.arrivals.length && <tr><td colSpan="4" className="empty">{t('Приходов от этого поставщика ещё не было')}</td></tr>}
          </tbody>
        </table>
        {card && eshche(arrs, vseArr, () => setVseArr(true))}
      </div>
      <div className="modal-actions">
        <Link to="/arrivals" className="btn ghost"><span className="ic"><LuPackagePlus size={16} /></span> {t('Приход товара')}</Link>
        <button className="btn" onClick={onClose}>{t('Готово')}</button>
      </div>
    </Modal>
  )
}
