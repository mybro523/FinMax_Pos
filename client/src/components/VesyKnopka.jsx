import { Suspense, lazy, useState } from 'react'
import { LuScale } from 'react-icons/lu'
import { useCan } from '../db/auth'
import { useT } from '../lib/i18n'

// Окно нужно раз в несколько дней — грузим по нажатию
const VesyVygruzka = lazy(() => import('./VesyVygruzka'))

// ── Кнопка «Для весов» ──
// Стоит в двух местах (так попросил владелец): в «Товарах» рядом с «Экспорт Excel» и в
// «Настройки → Кассы и устройства → Весы с этикетками». Право — то же, что у выгрузки в Excel
export default function VesyKnopka({ podpis = 'Для весов' }) {
  const t = useT()
  const can = useCan()
  const [open, setOpen] = useState(false)
  if (!can('export.data')) return null
  return (
    <>
      <button type="button" className="btn ghost" data-tour="prod.vesy" onClick={() => setOpen(true)} title={t(podpis)} aria-label={t(podpis)} data-testid="vesy-vygruzka">
        <span className="ic"><LuScale size={16} /></span> <span className="btn-text">{t(podpis)}</span>
      </button>
      {open && (
        <Suspense fallback={null}>
          <VesyVygruzka onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  )
}
