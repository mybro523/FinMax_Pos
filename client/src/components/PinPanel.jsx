import { useEffect, useState } from 'react'
import { LuLock } from 'react-icons/lu'
import { useToast, useDialog } from './ui'
import { zabytPinStatus } from './PinPrompt'
import { api } from '../db/api'
import { useT } from '../lib/i18n'

// ── Пин-код кассы: настройка владельца (1.8.42) ──
//
// Пока пин не задан, кассир убирает товар из чека свободно — так было всегда, и
// обновление ничего не ломает. Задали пин — и каждое убирание строки (корзина, Del,
// «Очистить корзину», «Отложить товар», «минус» до нуля) спрашивает его. У владельца
// за кассой не спрашивает: он и так вправе.
//
// Пин хранится отпечатком, увидеть его нельзя — только задать заново или снять.
// Задаётся он на сервере: настройка одна на магазин, и у двух касс пины не разойдутся.

const PIN_MIN = 4
const PIN_MAX = 6
const tolkoCifry = (v) => String(v || '').replace(/\D/g, '').slice(0, PIN_MAX)

export default function PinPanel() {
  const t = useT()
  const toast = useToast()
  const dialog = useDialog()
  const [set, setSet] = useState(null) // null — ещё не спросили
  const [pin, setPin] = useState('')
  const [pin2, setPin2] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    let off = false
    api.get('/shop/pos-pin')
      .then((r) => { if (!off) setSet(!!r?.set) })
      .catch(() => { if (!off) setErr(t('Не удалось узнать, задан ли пин-код. Проверьте связь.')) })
    return () => { off = true }
  }, [t])

  async function sohranit() {
    if (pin.length < PIN_MIN) return setErr(`${t('Пин-код — от')} ${PIN_MIN} ${t('до')} ${PIN_MAX} ${t('цифр')}`)
    if (pin !== pin2) return setErr(t('Пин-коды не совпали'))
    setBusy(true)
    setErr('')
    try {
      await api.post('/shop/pos-pin', { pin })
      setSet(true)
      setPin('')
      setPin2('')
      zabytPinStatus()
      toast(t('Пин-код кассы сохранён'))
    } catch (e) {
      setErr(e.message)
    } finally {
      setBusy(false)
    }
  }

  async function snyat() {
    const ok = await dialog.confirm({
      title: t('Снять пин-код?'),
      message: t('Кассир снова сможет убирать товар из чека без разрешения.'),
      danger: true,
      confirmText: t('Снять'),
    })
    if (!ok) return
    setBusy(true)
    try {
      await api.post('/shop/pos-pin', { pin: '' })
      setSet(false)
      zabytPinStatus()
      toast(t('Пин-код снят'))
    } catch (e) {
      toast(e.message, 'err')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="panel mt" style={{ maxWidth: 640 }} data-testid="pin-panel">
      <h2><span className="h2-title"><span className="ic"><LuLock size={17} /></span>{t('Пин-код кассы')}</span></h2>
      <p className="tag-cat" style={{ marginTop: 0 }}>
        {t('Пока пин-код не задан, кассир убирает товар из чека сам. Задайте его — и касса будет спрашивать пин-код каждый раз, когда товар убирают из чека: корзиной, клавишей Del, «Очистить корзину» или «Отложить товар». У владельца за кассой пин-код не спрашивается.')}
      </p>

      {set === null && !err && <div className="tag-cat">{t('Загружаем…')}</div>}
      {set === true && (
        <div className="note ok" data-testid="pin-set" style={{ marginBottom: 12 }}>
          {t('Пин-код задан. Увидеть его нельзя — можно задать новый или снять.')}
        </div>
      )}

      {set !== null && (
        <>
          <div className="row">
            <div className="field" style={{ flex: 1 }}>
              <label htmlFor="pin-new">{set ? t('Новый пин-код') : t('Пин-код (4–6 цифр)')}</label>
              <input
                id="pin-new"
                data-testid="pin-new"
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                value={pin}
                onChange={(e) => { setPin(tolkoCifry(e.target.value)); setErr('') }}
              />
            </div>
            <div className="field" style={{ flex: 1 }}>
              <label htmlFor="pin-new2">{t('Ещё раз')}</label>
              <input
                id="pin-new2"
                data-testid="pin-new2"
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                value={pin2}
                onChange={(e) => { setPin2(tolkoCifry(e.target.value)); setErr('') }}
                onKeyDown={(e) => { if (e.key === 'Enter') sohranit() }}
              />
            </div>
          </div>
          {err && <div className="note err" data-testid="pin-panel-err" style={{ marginBottom: 10 }}>{err}</div>}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button className="btn" data-testid="pin-save" onClick={sohranit} disabled={busy || !pin || !pin2}>
              {busy ? t('Сохранение…') : set ? t('Задать новый') : t('Задать пин-код')}
            </button>
            {set && (
              <button className="btn ghost" data-testid="pin-remove" onClick={snyat} disabled={busy}>{t('Снять пин-код')}</button>
            )}
          </div>
        </>
      )}
    </div>
  )
}
