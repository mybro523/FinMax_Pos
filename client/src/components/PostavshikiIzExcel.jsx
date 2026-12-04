import { useRef, useState } from 'react'
import { LuFileSpreadsheet, LuX } from 'react-icons/lu'
import { Modal } from './ui'
import { colLetter, prochitatXlsx } from '../lib/importTovarov'
import { razobratPostavshikov } from '../lib/importPostavshikov'

// ── Поставщики из Excel (04.12.2026) ──
//
// Магазин переходит на FinMax со своей прежней программы, и список поставщиков с долгами у
// него уже выгружен. Окно читает файл прямо здесь (сам файл никуда не уходит) и ПОКАЗЫВАЕТ,
// что из него вышло: сколько поставщиков, на какую сумму долгов, что пропущено и в каких
// колонках нашлись данные. Сумму видно ДО записи — её сверяют с итогом в своей выгрузке,
// потому что дальше это деньги магазина.
//
// onUpload(items) — отправка готового списка; должна вернуть { created, existed, dropped }.
// className — метка окна от того, кто его открыл: у панели владельца сервиса свои стили
// на телефоне (.admin-modal), у страницы магазина их быть не должно.
const POLE = { name: 'поставщик', debt: 'долг', phone: 'телефон' }
const PRICHINA = {
  noname: 'без названия',
  itogo: 'строка итога',
  dup: 'уже есть в файле выше',
  max: 'сверх предела',
}

const n2 = (v) => Number(v || 0).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export default function PostavshikiIzExcel({ onClose, onUpload, t, note, className = '' }) {
  const input = useRef(null)
  const [file, setFile] = useState(null) // { fileName, items, skipped, cols, total }
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [showSkipped, setShowSkipped] = useState(false)

  async function pick(f) {
    if (!f) return
    setBusy(true)
    setErr('')
    setShowSkipped(false)
    try {
      const rows = await prochitatXlsx(f)
      const r = razobratPostavshikov(rows)
      if (r.error) throw new Error(r.error)
      if (!r.items.length) throw new Error('В файле не нашлось ни одного поставщика')
      setFile({ fileName: f.name, ...r })
    } catch (e) {
      setErr(t(e.message))
      setFile(null)
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }

  async function zagruzit() {
    if (!file?.items?.length || busy) return
    setBusy(true)
    setErr('')
    try {
      await onUpload(file.items)
      onClose()
    } catch (e) {
      setErr(t(e.message))
      setBusy(false)
    }
  }

  const cols = file
    ? Object.entries(file.cols || {})
      .filter(([k]) => POLE[k])
      .sort((a, b) => a[1] - b[1])
      .map(([k, i]) => `${t(POLE[k])} — ${colLetter(i)}`)
    : []

  return (
    <Modal className={className} title={t('Поставщики из Excel')} onClose={() => !busy && onClose()}>
      <div className="note info" style={{ marginBottom: 12 }}>
        {note || t('Поставщики добавятся в магазин вместе с их долгом. Поставщик с таким же названием, который уже есть в магазине, не трогается.')}
      </div>

      <div className="field" data-testid="postavshiki-excel">
        <label>{t('Файл Excel')}</label>
        <input
          ref={input}
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          style={{ display: 'none' }}
          onChange={(e) => pick(e.target.files?.[0])}
          data-testid="postavshiki-file"
        />
        {!file ? (
          <button type="button" className="btn ghost" onClick={() => input.current?.click()} disabled={busy} data-testid="postavshiki-pick">
            <span className="ic"><LuFileSpreadsheet size={16} /></span> {busy ? t('Читаю файл…') : t('Выбрать файл Excel')}
          </button>
        ) : (
          <div className="note info" data-testid="postavshiki-summary">
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', justifyContent: 'space-between' }}>
              <div>
                <b>{file.fileName}</b>
                <div>
                  {t('Поставщиков')}: <b data-testid="postavshiki-count">{file.items.length.toLocaleString('ru-RU')}</b>
                  {' · '}
                  {t('долгов на сумму')}: <b data-testid="postavshiki-total">{n2(file.total)}</b>
                  {file.skipped.length ? <> · {t('пропущено')}: <b data-testid="postavshiki-skipped">{file.skipped.length}</b></> : null}
                </div>
                <div className="tag-cat">{t('Колонки')}: {cols.join(', ')}</div>
              </div>
              <button type="button" className="btn ghost sm" onClick={() => setFile(null)} disabled={busy} data-testid="postavshiki-clear" title={t('Убрать')}>
                <LuX size={15} /> {t('Убрать')}
              </button>
            </div>
            {file.skipped.length > 0 && (
              <div style={{ marginTop: 8 }}>
                <button type="button" className="link" onClick={() => setShowSkipped((v) => !v)} data-testid="postavshiki-skipped-show">
                  {showSkipped ? t('Скрыть пропущенные') : t('Показать пропущенные')}
                </button>
                {showSkipped && (
                  <ul className="tag-cat" style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                    {file.skipped.slice(0, 50).map((s, i) => (
                      <li key={i}>
                        {t('строка')} {s.n}: {t(PRICHINA[s.why] || s.why)}{s.text ? ` — ${s.text}` : ''}
                      </li>
                    ))}
                    {file.skipped.length > 50 && <li>…{t('и ещё')} {file.skipped.length - 50}</li>}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {err && <div className="note err" role="alert" data-testid="postavshiki-err">{err}</div>}

      <div className="modal-actions">
        <button className="btn ghost" onClick={onClose} disabled={busy}>{t('Отмена')}</button>
        <button className="btn" onClick={zagruzit} disabled={busy || !file?.items?.length} data-testid="postavshiki-go">
          {busy ? t('Загружаем…') : t('Загрузить')}
        </button>
      </div>
    </Modal>
  )
}
