import { useCallback, useEffect, useMemo, useState } from 'react'
import { LuHistory, LuTrash2, LuSearch, LuRotateCcw } from 'react-icons/lu'
import { api } from '../db/api'
import { money } from '../db/store'
import { useT } from '../lib/i18n'
import { useToast, useDialog } from './ui'

// ── История активности (1.8.26) ──
//
// Единый журнал всего, что делали в магазине: и документы (продажа, приход, расход,
// деньги в кассе), и правки справочников (цена товара, сотрудник, категория). Нужен
// владельцу, чтобы найти ошибочную запись и убрать её.
//
// Удаление идёт через тот же раздел, что и обычно (расход — через расходы, приход — через
// приходы): там уже написан пересчёт остатков, смены и долгов, и второй раз его повторять
// нельзя. После удаления документ уходит вместе со своими строками журнала — следов не
// остаётся нигде, а суммы везде сходятся.
//
// Правки справочников документа не имеют: их видно, но удалять нечего — цену просто
// ставят заново.

// Раздел записи → куда слать удаление. Нет в списке — запись не удаляется
const UDALENIE = {
  // Чек и возврат покупателю (1.8.26): товар возвращается на склад, долг покупателя
  // снимается, смена пересчитывается сама. Фискальный чек в налоговой при этом остаётся
  sale: (id) => `/sales/${id}`,
  return: (id) => `/returns/${id}`,
  expense: (id) => `/expenses/${id}`,
  income: (id) => `/incomes/${id}`,
  cashmove: (id) => `/cash-moves/${id}`,
  arrival: (id) => `/arrivals/${id}`,
  supplierpayment: (id) => `/supplier-payments/${id}`,
  supplierreturn: (id) => `/supplier-returns/${id}`,
  inventory: (id) => `/inventory/${id}`,
  // Выпуск продукции (1.8.33): готовое снимается с полки, сырьё возвращается туда,
  // откуда его брали. Выпущенное уже продали — сервер откажет, и это будет видно
  production: (id) => `/production/${id}`,
}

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
  ['product', 'Товары'],
  ['supplier', 'Поставщики'],
  ['customer', 'Покупатели'],
  ['category', 'Категории'],
  ['user', 'Сотрудники'],
]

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

  async function udalit(row) {
    const put = UDALENIE[row.section]
    if (!put || !row.docId) return
    const ok = await dialog.confirm({
      title: t('Удалить запись?'),
      message: `${row.title}${row.amount ? ` — ${money(row.amount)}` : ''}. ${t('Запись будет удалена, а суммы везде пересчитаны. Отменить это нельзя.')}`,
      danger: true,
      confirmText: t('Удалить'),
    })
    if (!ok) return
    setUdalyaem(row.id)
    try {
      await api.del(put(row.docId))
      toast(t('Запись удалена, суммы пересчитаны'))
      await zagruzit()
    } catch (e) {
      toast(e.message, 'err')
    } finally {
      setUdalyaem('')
    }
  }

  const pusto = !busy && rows.length === 0
  const nazvanie = useMemo(() => Object.fromEntries(RAZDELY.map(([k, v]) => [k, v])), [])

  return (
    <div className="panel mt" data-testid="activity-panel">
      <h2><span className="h2-title"><span className="ic"><LuHistory size={17} /></span>{t('История активности')}</span></h2>
      <p style={{ fontSize: 14, color: 'var(--muted)', lineHeight: 1.7, marginBottom: 12 }}>
        {t('Всё, что делали в магазине: продажи, приходы, расходы, деньги в кассе и правки справочников. Ошибочную запись можно удалить — суммы везде пересчитаются, а следов не останется.')}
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
                const mozhno = !!UDALENIE[r.section] && !!r.docId
                return (
                  <tr key={r.id} data-testid="activity-row">
                    <td data-label={t('Когда')} className="tag-cat">{kogda(r.at)}</td>
                    <td data-label={t('Кто')}>{r.userName || '—'}</td>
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
