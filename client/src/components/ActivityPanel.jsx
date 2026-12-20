import { useCallback, useEffect, useMemo, useState } from 'react'
import { LuHistory, LuTrash2, LuSearch, LuRotateCcw, LuMonitor } from 'react-icons/lu'
import { api } from '../db/api'
import { money } from '../db/store'
import { useCan } from '../db/auth'
import { useT } from '../lib/i18n'
import { useToast, useDialog } from './ui'

// ── История активности (1.8.26, удаление чего угодно — 1.8.34) ──
//
// Единый журнал всего, что делали в магазине и на кассах: и документы (продажа, приход,
// расход, деньги в кассе, смена), и правки справочников (цена товара, сотрудник,
// категория). Нужен владельцу, чтобы найти ошибочную запись и убрать её.
//
// С 1.8.34 убрать можно ЛЮБУЮ строку, и всё удаление идёт одной дверью — DELETE /activity/<id>.
// Что за ней происходит, решает сервер по самой записи:
//   • документ — удаляется своим разделом, с пересчётом остатков, кассы и долгов;
//   • справочник заведён — заведённое удаляется;
//   • справочник изменён — возвращаются прежние значения («как было» журнал снял в момент правки);
//   • справочник удалён — запись восстанавливается.
// Не вышло (товар уже в чеках, запись сделана до 1.8.34) — сервер объясняет причину, и
// владельцу предлагается убрать саму строку, ничего не меняя в данных (?row=1).
//
// Удаляет только владелец: одно нажатие здесь может убрать день работы (смену с чеками).

// Разделы для отбора — теми же словами, что в журнале
const RAZDELY = [
  ['', 'Все действия'],
  ['sale', 'Продажи'],
  ['return', 'Возвраты покупателю'],
  ['arrival', 'Поступления товара'],
  ['expense', 'Расходы'],
  ['income', 'Доходы'],
  ['cashmove', 'Деньги в кассе'],
  ['supplierpayment', 'Оплаты поставщику'],
  ['supplierreturn', 'Возвраты поставщику'],
  ['writeoff', 'Списания'],
  ['inventory', 'Пересчёты остатков'],
  ['sklad', 'Склад'],
  ['production', 'Выпуск продукции'],
  ['shift', 'Смены кассы'],
  ['debtpay', 'Погашения долга'],
  ['deferred', 'Отложенные товары'],
  ['product', 'Товары'],
  ['supplier', 'Поставщики'],
  ['customer', 'Покупатели'],
  ['category', 'Категории'],
  ['producttype', 'Виды товара'],
  ['expensecategory', 'Статьи расхода'],
  ['incomecategory', 'Статьи дохода'],
  ['payservice', 'Приём оплаты'],
  ['user', 'Сотрудники'],
  ['role', 'Роли'],
]

// ── Что случится, если нажать «Удалить» ──
// Владелец должен понимать это ДО нажатия, а не после: у документа удаление пересчитает
// деньги и остатки, у правки справочника — вернёт прежние значения, у заведения — уберёт
// заведённое. Берём из вида действия (kind: «product.update», «sale.create»)
const DOKUMENTY = new Set([
  'sale', 'return', 'arrival', 'expense', 'income', 'cashmove', 'supplierpayment', 'supplierreturn',
  'inventory', 'production', 'writeoff', 'sklad', 'debtpay', 'shift',
])

function chtoBudet(row, t) {
  if (DOKUMENTY.has(row.section)) {
    return row.section === 'shift'
      ? t('Смена удалится вместе со всем, что в ней: чеки, возвраты, расходы и движения денег. Товар вернётся на полку, деньги — в кассу.')
      : t('Запись будет удалена, а суммы везде пересчитаны. Отменить это нельзя.')
  }
  const glagol = String(row.kind || '').split('.').pop()
  if (glagol === 'create') return t('Заведённое будет удалено. Если на него уже ссылаются документы, программа откажет и скажет почему.')
  if (glagol === 'delete') return t('Удалённая запись вернётся на место — такой, какой была.')
  return t('Вернутся прежние значения — какими они были до этой правки.')
}

const dvuznak = (n) => String(n).padStart(2, '0')
// Дата и время записи: «03.12.2026 14:05»
function kogda(at) {
  const d = new Date(at)
  if (Number.isNaN(d.getTime())) return '—'
  return `${dvuznak(d.getDate())}.${dvuznak(d.getMonth() + 1)}.${d.getFullYear()} ${dvuznak(d.getHours())}:${dvuznak(d.getMinutes())}`
}

export default function ActivityPanel() {
  const t = useT()
  const toast = useToast()
  const dialog = useDialog()
  const can = useCan()
  const [rows, setRows] = useState([])
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [udalyaem, setUdalyaem] = useState('')
  const [section, setSection] = useState('')
  const [q, setQ] = useState('')
  // Строка поиска, по которой уже идёт отбор: набирают с задержкой, чтобы не дёргать сервер
  const [qGo, setQGo] = useState('')
  useEffect(() => {
    const id = setTimeout(() => setQGo(q.trim()), 400)
    return () => clearTimeout(id)
  }, [q])

  const adres = useCallback(
    (before) => {
      const p = new URLSearchParams()
      if (section) p.set('section', section)
      if (qGo) p.set('q', qGo)
      if (before) p.set('before', before)
      const s = p.toString()
      return '/activity' + (s ? `?${s}` : '')
    },
    [section, qGo],
  )

  const zagruzit = useCallback(async () => {
    setBusy(true)
    try {
      const r = await api.get(adres(''))
      setRows(r?.rows || [])
      setMore(!!r?.more)
    } catch (e) {
      toast(e.message, 'err')
    } finally {
      setBusy(false)
    }
  }, [adres, toast])

  useEffect(() => {
    zagruzit()
  }, [zagruzit])

  async function escho() {
    const last = rows[rows.length - 1]
    if (!last) return
    setBusy(true)
    try {
      const r = await api.get(adres(last.id))
      setRows((x) => [...x, ...(r?.rows || [])])
      setMore(!!r?.more)
    } catch (e) {
      toast(e.message, 'err')
    } finally {
      setBusy(false)
    }
  }

  // Что лежит в смене — спрашиваем перед удалением: владелец должен видеть цену нажатия
  async function soderzhimoeSmeny(row) {
    if (row.section !== 'shift' || !row.docId) return ''
    try {
      const c = await api.get(`/activity/shift/${row.docId}`)
      const chasti = []
      if (c?.sales) chasti.push(`${t('чеков')}: ${c.sales}${c.salesTotal ? ` ${t('на')} ${money(c.salesTotal)}` : ''}`)
      if (c?.returns) chasti.push(`${t('возвратов')}: ${c.returns}`)
      if (c?.expenses) chasti.push(`${t('расходов')}: ${c.expenses}`)
      if (c?.cashMoves) chasti.push(`${t('движений денег')}: ${c.cashMoves}`)
      if (c?.debtPayments) chasti.push(`${t('погашений долга')}: ${c.debtPayments}`)
      if (c?.supplierPayments) chasti.push(`${t('оплат поставщику')}: ${c.supplierPayments}`)
      return chasti.length ? `${t('В смене')} — ${chasti.join(', ')}. ` : `${t('Смена пустая — в ней ничего нет.')} `
    } catch {
      return ''
    }
  }

  async function udalit(row) {
    const vnutri = await soderzhimoeSmeny(row)
    const ok = await dialog.confirm({
      title: t('Удалить запись?'),
      message: `${row.title}${row.amount ? ` — ${money(row.amount)}` : ''}. ${vnutri}${chtoBudet(row, t)}`,
      danger: true,
      confirmText: t('Удалить'),
    })
    if (!ok) return
    setUdalyaem(row.id)
    try {
      await api.del(`/activity/${row.id}`)
      toast(t('Запись удалена, суммы пересчитаны'))
      await zagruzit()
    } catch (e) {
      // Отменить не вышло: товар уже в чеках, запись сделана до обновления. Данные
      // трогать нельзя, но саму строку владелец убрать вправе — предлагаем это сразу,
      // вместе с причиной отказа. Говорим прямо (1.8.41): убрать строку — это не
      // исправление ошибки, а только уборка следа в журнале: раньше человек думал, что
      // удалил, а деньги оставались в отчётах
      const ubrat = await dialog.confirm({
        title: t('Отменить не получилось'),
        message: `${e.message} ${t('Убрать можно только саму строку из журнала — сама запись и её суммы останутся в отчётах как есть. Ошибку это не исправит.')}`,
        danger: true,
        confirmText: t('Всё равно убрать строку'),
      })
      if (!ubrat) return setUdalyaem('')
      try {
        await api.del(`/activity/${row.id}?row=1`)
        toast(t('Строка убрана, суммы остались прежними'))
        await zagruzit()
      } catch (e2) {
        toast(e2.message, 'err')
      }
    } finally {
      setUdalyaem('')
    }
  }

  // Отменяет действие тот, кому дано право (1.8.48; до неё — только владелец): одно
  // нажатие может убрать смену со всеми чеками, и права смотреть историю для этого мало
  const vladelec = can('activity.delete')
  const pusto = !busy && rows.length === 0
  const nazvanie = useMemo(() => Object.fromEntries(RAZDELY.map(([k, v]) => [k, v])), [])

  return (
    <div className="panel mt" data-testid="activity-panel">
      <h2><span className="h2-title"><span className="ic"><LuHistory size={17} /></span>{t('История активности')}</span></h2>
      <p style={{ fontSize: 14, color: 'var(--muted)', lineHeight: 1.7, marginBottom: 12 }}>
        {t('Всё, что делали в магазине и на кассах: продажи, приходы, расходы, деньги в кассе, смены и правки справочников. Любую запись можно удалить — суммы везде пересчитаются, а следов не останется.')}
        {!vladelec && <div className="tag-cat" style={{ marginTop: 6 }}>{t('Отменять действия может тот, кому дано это право.')}</div>}
      </p>

      <div className="row">
        <div className="field" style={{ flex: 1, minWidth: 180 }}>
          <label>{t('Раздел')}</label>
          <select value={section} onChange={(e) => setSection(e.target.value)} data-testid="activity-section">
            {RAZDELY.map(([v, label]) => <option key={v || 'all'} value={v}>{t(label)}</option>)}
          </select>
        </div>
        <div className="field" style={{ flex: 2, minWidth: 200 }}>
          <label>{t('Поиск')}</label>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Например: Аренда')} data-testid="activity-q" />
        </div>
      </div>

      <div className="modal-actions" style={{ justifyContent: 'flex-start', marginBottom: 8 }}>
        <button type="button" className="btn ghost" disabled={busy} onClick={zagruzit}>
          <span className="ic"><LuRotateCcw size={15} /></span> {busy ? t('Загрузка…') : t('Обновить')}
        </button>
      </div>

      {pusto && <div className="note" data-testid="activity-empty"><span><LuSearch size={15} /> {t('Записей нет')}</span></div>}

      {rows.length > 0 && (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>{t('Когда')}</th>
                <th>{t('Кто')}</th>
                <th>{t('Что сделали')}</th>
                <th className="num">{t('Сумма')}</th>
                <th className="num"></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const mozhno = vladelec
                return (
                  <tr key={r.id} data-testid="activity-row">
                    <td data-label={t('Когда')} className="tag-cat">{kogda(r.at)}</td>
                    <td data-label={t('Кто')}>
                      {r.userName || '—'}
                      {/* Касса, с которой пришла операция (1.8.34). Пусто — сделано на сайте */}
                      {r.device && (
                        <div className="tag-cat" data-testid="activity-device">
                          <LuMonitor size={12} /> {r.device}
                        </div>
                      )}
                    </td>
                    <td data-label={t('Что сделали')}>
                      {r.title}
                      {nazvanie[r.section] && <div className="tag-cat">{t(nazvanie[r.section])}</div>}
                    </td>
                    <td className="num" data-label={t('Сумма')}>{r.amount ? money(r.amount) : '—'}</td>
                    <td className="num cell-actions">
                      {mozhno && (
                        <button
                          type="button"
                          className="btn ghost sm"
                          disabled={udalyaem === r.id}
                          onClick={() => udalit(r)}
                          data-testid="activity-del"
                          title={t('Удалить запись и пересчитать суммы')}
                        >
                          <span className="ic"><LuTrash2 size={14} /></span> {udalyaem === r.id ? t('Удаление…') : t('Удалить')}
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {more && (
        <div className="modal-actions" style={{ justifyContent: 'center', marginTop: 10 }}>
          <button type="button" className="btn ghost" disabled={busy} onClick={escho} data-testid="activity-more">
            {busy ? t('Загрузка…') : t('Показать ещё')}
          </button>
        </div>
      )}
    </div>
  )
}
