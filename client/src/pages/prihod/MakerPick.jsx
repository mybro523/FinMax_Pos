import { useEffect, useState } from 'react'
import { api } from '../../db/api'
import { getUser } from '../../db/auth'
import { translate as tr } from '../../lib/i18n'

// ── Кто изготовил (1.8.47) ──
//
// Приход своего изделия — это выпуск (1.8.36), и до 1.8.47 он записывался на того, кто
// провёл документ. Но торт печёт пекарь, а накладную часто оформляет кассир: бонус за
// изготовленную штуку (1.8.42) уходил не тому. Здесь выбирают настоящего изготовителя.
//
// Список — короткий, только имена: он нужен и кассиру, и пекарю (GET /production/makers,
// право arrivals.create). Оклады и бонусы сотрудников там не отдаются — их видит
// владелец в «Сотрудниках».
//
// Строка «другой» — для того, кого в магазине не завели (подённый помощник). Имя
// сохранится подписью к выпуску, но бонус по нему не начислить: его не за кем числить.

export const OTHER = 'other'

// Один запрос на страницу: и приход, и возврат берут список отсюда
let makersPromise = null
function loadMakers(force) {
  if (!makersPromise || force) makersPromise = api.get('/production/makers').catch((e) => { makersPromise = null; throw e })
  return makersPromise
}
export const zabytMakers = () => { makersPromise = null }

export function useMakers() {
  const [makers, setMakers] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let alive = true
    loadMakers()
      .then((rows) => { if (alive) setMakers(Array.isArray(rows) ? rows : []) })
      .catch((e) => { if (alive) { setMakers([]); setError(e.message || '') } })
    return () => { alive = false }
  }, [])
  return { makers, error }
}

export const makerName = (u) => (u ? (u.fullName ? `${u.fullName} (${u.name})` : u.name) : '')

// Тот, кто сейчас за кассой, — он же первая строка списка («я»). В самом списке его
// быть не должно: иначе один человек стоял бы в нём дважды и выбор из двух одинаковых
// строк только путал бы. Сравниваем и по номеру, и по логину: номер у входа и номер
// сотрудника магазина — это одно и то же, но подстраховка ничего не стоит
const etoYa = (u, me) => !!me && (u.id === me.id || u.name === me.name)

// Имя изготовителя для показа: выбранный сотрудник, вписанное имя или тот, кто за кассой
export function imyaIzgotovitelya(makers, madeById, madeByName) {
  if (madeById === OTHER) return String(madeByName || '').trim()
  const found = (makers || []).find((u) => u.id === madeById)
  if (found) return makerName(found)
  return getUser()?.name || ''
}

export function MakerPick({ value, name, onChange, tour }) {
  const { makers, error } = useMakers()
  const ya = getUser()?.name || ''
  const drugoy = value === OTHER
  return (
    <div className="field" data-tour={tour} data-testid="prh-izg">
      <label htmlFor="prh-izg-sel">{tr('Кто изготовил')}</label>
      <select
        id="prh-izg-sel"
        value={value}
        onChange={(e) => onChange({ madeById: e.target.value, madeByName: e.target.value === OTHER ? name : '' })}
      >
        {/* Пусто — тот, кто проводит приход: так было до 1.8.47, и чаще всего это правда */}
        <option value="">{ya ? `${tr('я')} — ${ya}` : tr('тот, кто проводит приход')}</option>
        {(makers || []).filter((u) => !etoYa(u, getUser())).map((u) => <option key={u.id} value={u.id}>{makerName(u)}</option>)}
        <option value={OTHER}>{tr('другой — впишу имя')}</option>
      </select>
      {drugoy && (
        <input
          id="prh-izg-name"
          style={{ marginTop: 8 }}
          value={name}
          maxLength={120}
          placeholder={tr('Имя изготовителя')}
          aria-label={tr('Имя изготовителя')}
          data-testid="prh-izg-name"
          onChange={(e) => onChange({ madeById: OTHER, madeByName: e.target.value })}
        />
      )}
      <div className="tag-cat" style={{ marginTop: 6 }}>
        {drugoy
          ? tr('Имя останется подписью к выпуску. Бонус за изготовленную штуку по нему не начислится — он платится заведённому сотруднику.')
          : tr('На него запишется выпуск: ему и пойдёт бонус за изготовленную штуку.')}
      </div>
      {error && makers && makers.length === 0 && <div className="tag-cat">{tr('Список сотрудников недоступен — выпуск запишется на вас.')}</div>}
    </div>
  )
}

// Изготовитель в карточке итогов справа: у своей накладной он стоит на месте поставщика
export function MakerSummary({ madeById, madeByName, label }) {
  const { makers } = useMakers()
  const imya = imyaIzgotovitelya(makers, madeById, madeByName)
  return (
    <div className="prh-sum-sup" data-testid="prh-sum-izg">
      <span>{label}</span>
      <b className={imya ? '' : 'none'}>{imya || tr('не указан')}</b>
    </div>
  )
}
