import { useEffect, useRef, useState } from 'react'
import { LuLock } from 'react-icons/lu'
import { Modal } from './ui'
import { api } from '../db/api'
import { useT } from '../lib/i18n'

// ── Пин-код владельца на кассе (1.8.42) ──
//
// Кассир жмёт «убрать из чека» — посреди экрана встаёт это окно. Владелец подходит,
// набирает пин, позиция уходит. Пин не задан — окна нет вовсе, всё как раньше.
//
// Почему именно пин, а не запрет: исправлять ошибки набора всё равно надо, и запрет
// кончился бы тем, что кассир отменяет чек целиком. А убранная строка — это деньги мимо
// кассы: пробили, покупатель заплатил, строку убрали, чек стал меньше.
//
// Проверяет пин сервер (на сайте) или сама касса (в программе — чтобы работало без
// интернета). Отпечаток в браузер не попадает ни при каких условиях.

// Задан ли пин у магазина. Ответ не меняется от минуты к минуте, поэтому держим его
// рядом: касса спрашивает это при каждом убирании строки
let znaem = null
export function zabytPinStatus() {
  znaem = null
}
export async function pinZadan() {
  if (znaem !== null) return znaem
  try {
    const r = await api.get('/shop/pos-pin')
    znaem = !!r?.set
  } catch {
    // Не спросили (нет связи на сайте) — не держим кассира: пусть работает
    znaem = false
  }
  return znaem
}

export default function PinPrompt({ title, message, onOk, onClose }) {
  const t = useT()
  const [pin, setPin] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const ref = useRef(null)
  useEffect(() => {
    // Окно открылось — курсор сразу в поле: владелец набирает пин не глядя
    const id = setTimeout(() => ref.current?.focus(), 0)
    return () => clearTimeout(id)
  }, [])

  async function submit() {
    if (busy) return
    if (!pin) return setErr(t('Введите пин-код'))
    setBusy(true)
    setErr('')
    try {
      const r = await api.post('/shop/pos-pin/check', { pin })
      if (r?.ok) return onOk()
      // Долго ошибались — касса закрыла проверку на время: говорим, на сколько
      setErr(r?.waitMs > 0 ? `${t('Слишком много попыток. Подождите')} ${Math.ceil(r.waitMs / 60000)} ${t('мин.')}` : t('Неверный пин-код'))
      setPin('')
      ref.current?.focus()
    } catch (e) {
      setErr(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={<><span className="ic"><LuLock size={18} /></span>{title || t('Пин-код владельца')}</>} onClose={onClose} className="pin-overlay">
      <div className="tag-cat" style={{ marginBottom: 12 }}>{message || t('Убрать товар из чека может только владелец. Попросите его ввести пин-код.')}</div>
      <div className="field">
        <label htmlFor="pin-input">{t('Пин-код')}</label>
        <input
          id="pin-input"
          ref={ref}
          data-testid="pin-input"
          className="pin-input"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          value={pin}
          // Только цифры: пин набирают на цифровом блоке, и буква тут — промах пальцем
          onChange={(e) => { setPin(e.target.value.replace(/\D/g, '').slice(0, 6)); setErr('') }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submit() } }}
        />
      </div>
      {err && <div className="note err" data-testid="pin-err" style={{ marginBottom: 10 }}>{err}</div>}
      <div className="modal-actions">
        <button className="btn ghost" onClick={onClose} disabled={busy}>{t('Отмена')}</button>
        <button className="btn" data-testid="pin-ok" onClick={submit} disabled={busy || !pin}>{busy ? t('Проверяем…') : t('Подтвердить')}</button>
      </div>
    </Modal>
  )
}
