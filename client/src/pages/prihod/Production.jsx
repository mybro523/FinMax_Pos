import { Fragment, useEffect, useMemo, useState } from 'react'
import { LuChefHat, LuTrash2, LuWarehouse, LuStore } from 'react-icons/lu'
import { QtyFields, unitsFrom } from '../../components/SkladPerenos'
import { useToast, useDialog } from '../../components/ui'
import { Pagination, usePagination } from '../../components/Pagination'
import { useDeepPeriod } from '../../components/Period'
import { useCollection, useCollectionIf, money, stockText } from '../../db/store'
import { createProduction, deleteProduction } from '../../db/ops'
import { useCan } from '../../db/auth'
import { useModul } from '../../lib/useModul'
import { useT } from '../../lib/i18n'
import { fmtDateTime } from '../../lib/time'
import { daysToExpiry } from '../../lib/expiry'
import { unitCost, unitsText, sellableUnits, uppOf } from '../../lib/units'
import { madeAhead, isComposite } from '../../lib/recipe'

// ── Выпуск продукции (1.8.33) ──
//
// Торт испекли, кирпич отлили: сырьё по техкарте списалось, а готовое встало на остаток
// магазина. Сюда попадают только товары, у которых в техкарте выбрано «делается заранее —
// выпуском»: у собираемых в чеке своего остатка нет, и выпуск было бы некуда класть.
//
// Форма нарочно короткая: что выпускаем, сколько, откуда брать сырьё — и всё. Остальное
// (из чего, во что обойдётся, хватит ли) не спрашивается, а показывается: техкарта уже
// заполнена в карточке товара, а остатки программа знает сама.
//
// Считает здесь только ПОКАЗ: себестоимость по закупочной из карточки — предварительная.
// Настоящую считает сервер (или касса без связи) по тем партиям сырья, которые реально
// снял: половину муки купили дороже — это попадёт в торт честно. Поэтому ответа ждём и
// показываем то, что он вернул.

const num = (v) => Number(v) || 0
const mergeById = (a, b) => {
  if (!a) return b || []
  const ids = new Set(a.map((x) => x.id))
  return [...a, ...(b || []).filter((x) => !ids.has(x.id))]
}
const inRange = (d, r) => {
  const t = new Date(d).getTime()
  return (!r.from || t >= r.from.getTime()) && (!r.to || t <= r.to.getTime())
}

// Годное сырьё на складе: просроченные партии не трогаем — печь из просроченной муки
// нельзя, и сервер их тоже обходит
const skladGodnyh = (batches, productId) =>
  (batches || []).reduce((s, b) => {
    if (b?.productId !== productId) return s
    const d = daysToExpiry(b.expiryDate)
    if (d !== null && d < 0) return s
    return s + Math.max(0, Math.trunc(num(b.units)))
  }, 0)

export default function Production({ products, range, periodLabel }) {
  const t = useT()
  const can = useCan()
  const toast = useToast()
  const dialog = useDialog()
  const srokOn = useModul('expiry')
  const skladOn = useModul('sklad')
  const mozhetSozdat = can('production.create')

  // Что можно выпускать: техкарта заполнена и переключена на «делается заранее»
  const vypuskaemye = useMemo(
    () => products.filter((p) => isComposite(p) && madeAhead(p)).sort((a, b) => String(a.name).localeCompare(String(b.name), 'ru')),
    [products],
  )

  const [pid, setPid] = useState('')
  const [v, setV] = useState({ packs: '', pieces: '' })
  const [src, setSrc] = useState(skladOn ? 'sklad' : 'shop')
  const [expiryDate, setExpiryDate] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  // Модуль «Склад» выключили, пока форма была открыта, — сырьё берём из магазина
  useEffect(() => {
    if (!skladOn && src === 'sklad') setSrc('shop')
  }, [skladOn, src])
  // Товар, который был выбран, перестал быть выпускаемым (сняли техкарту) — снимаем выбор
  useEffect(() => {
    if (pid && !vypuskaemye.some((p) => p.id === pid)) setPid('')
  }, [pid, vypuskaemye])

  const product = vypuskaemye.find((p) => p.id === pid) || null
  const units = product ? unitsFrom(product, v.packs, v.pieces) : 0

  // Партии склада нужны только для показа «есть столько»: без права на склад
  // спрашивать их бессмысленно (сервер ответит 403), а выпуск всё равно работает
  const skladVidno = can('sklad.view')
  const skladBatches = useCollectionIf('skladBatches', skladOn && skladVidno)
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products])

  // ── Что спишется ──
  // Строка на каждый ингредиент: сколько нужно на набранное количество и сколько
  // годного лежит там, откуда берём. hvatit — на сколько штук хватит самого «узкого»
  const { stroki, hvatit, sebes, znaemOstatki } = useMemo(() => {
    if (!product) return { stroki: [], hvatit: 0, sebes: 0, znaemOstatki: true }
    const znaem = src === 'shop' || skladVidno
    let min = Infinity
    let cena = 0
    const rows = (product.recipe || []).map((line) => {
      const ing = byId.get(line.ingredientId) || null
      const per = Math.max(0, Math.trunc(num(line.units)))
      const need = per * units
      const have = !ing ? 0 : src === 'sklad' ? skladGodnyh(skladBatches, ing.id) : sellableUnits(ing)
      if (per > 0) min = Math.min(min, Math.floor(have / per))
      else min = 0
      if (ing) cena += unitCost(ing) * need
      return { ing, per, need, have, malo: znaem && need > have, id: line.ingredientId }
    })
    return {
      stroki: rows,
      hvatit: rows.length && Number.isFinite(min) ? Math.max(0, min) : 0,
      sebes: Math.round(cena * 100) / 100,
      znaemOstatki: znaem,
    }
  }, [product, units, src, skladBatches, byId, skladVidno])

  const neHvataet = stroki.some((r) => r.malo)
  const netIngredienta = stroki.some((r) => !r.ing)
  // Себестоимость одной штуки: у товара в упаковке «штука» — одна единица из упаковки
  const sebesEd = units > 0 ? Math.round((sebes / units) * 100) / 100 : 0

  async function vypustit() {
    if (!product) return toast(t('Выберите, что выпускаем'), 'err')
    if (units <= 0) return toast(t('Укажите, сколько выпустить'), 'err')
    if (netIngredienta) return toast(t('В техкарте есть удалённый товар — поправьте её в карточке'), 'err')
    setBusy(true)
    try {
      const doc = await createProduction({ productId: product.id, units, src, expiryDate: srokOn ? expiryDate : '', note })
      toast(`${t('Выпущено')}: ${unitsText(num(doc?.units) || units, product, t)} «${product.name}» · ${t('себестоимость')} ${money(num(doc?.cost))}`)
      setV({ packs: '', pieces: '' })
      setExpiryDate('')
      setNote('')
    } catch (e) {
      toast(t(e?.message || 'Не получилось. Повторите.'), 'err')
    } finally {
      setBusy(false)
    }
  }

  // ── Журнал выпусков ──
  const cached = useCollection('productions')
  const { deep, loading } = useDeepPeriod(['productions'], range, { untilNow: true })
  const spisok = useMemo(
    () => mergeById(deep.productions, cached).filter((d) => inRange(d.date, range)).sort((a, b) => new Date(b.date) - new Date(a.date)),
    [deep.productions, cached, range],
  )
  const pg = usePagination(spisok, 15, `${range.from}|${range.to}`)
  const [otkryt, setOtkryt] = useState(null) // id раскрытой строки: из чего сделали

  async function udalit(d) {
    const p = byId.get(d.productId) || { unitsPerPack: 1, unit: 'шт' }
    const ok = await dialog.confirm({
      title: t('Отменить выпуск?'),
      message:
        `${d.name} · ${unitsText(d.units, p, t)} · ${money(num(d.cost))}\n` +
        t('Выпущенное снимется с остатка, а сырьё вернётся туда, откуда его брали. Если выпущенное уже продали — отменить нельзя.'),
      danger: true,
      confirmText: t('Отменить выпуск'),
    })
    if (!ok) return
    try {
      await deleteProduction(d.id)
      toast(t('Выпуск отменён, сырьё возвращено'))
    } catch (e) {
      toast(t(e?.message || 'Не получилось. Повторите.'), 'err')
    }
  }

  return (
    <>
      {mozhetSozdat && (
        <div className="panel vyp" data-testid="vypusk-panel">
          <h2><span className="h2-title"><span className="ic"><LuChefHat size={17} /></span>{t('Выпуск продукции')}</span></h2>

          {vypuskaemye.length === 0 ? (
            <p className="vyp-pusto" data-testid="vypusk-nechego">
              {t('Пока нечего выпускать. Откройте «Товары», заполните товару техкарту и в ней выберите «Делается заранее — выпуском».')}
            </p>
          ) : (
            <>
              <p className="vyp-hint">
                {t('Выберите, что и сколько сделали. Сырьё спишется по техкарте само, а готовое встанет на остаток магазина.')}
              </p>

              <div className="vyp-form">
                <div className="vyp-f">
                  <label htmlFor="vyp-tovar">{t('Что выпускаем')}</label>
                  <select id="vyp-tovar" value={pid} onChange={(e) => setPid(e.target.value)} data-testid="vypusk-tovar">
                    <option value="">{t('— выберите товар —')}</option>
                    {vypuskaemye.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                  {product && <div className="tag-cat">{t('в магазине')}: {stockText(product, t)}</div>}
                </div>

                <div className="vyp-f">
                  <label>{t('Сколько выпустили')}</label>
                  {product ? (
                    <QtyFields p={product} packs={v.packs} pieces={v.pieces} onChange={setV} testid="vypusk-qty" />
                  ) : (
                    <span className="tag-cat">{t('сначала выберите товар')}</span>
                  )}
                </div>

                {/* Откуда брать сырьё: склад или магазин. Склада нет (модуль выключен) —
                    выбирать не из чего, берём из магазина и переключатель не показываем */}
                {skladOn && (
                  <div className="vyp-f">
                    <label>{t('Откуда сырьё')}</label>
                    <div className="vyp-src" role="radiogroup" aria-label={t('Откуда сырьё')}>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={src === 'sklad'}
                        className={src === 'sklad' ? 'active' : ''}
                        onClick={() => setSrc('sklad')}
                        data-testid="vypusk-src-sklad"
                      >
                        <LuWarehouse size={15} /> {t('Склад')}
                      </button>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={src === 'shop'}
                        className={src === 'shop' ? 'active' : ''}
                        onClick={() => setSrc('shop')}
                        data-testid="vypusk-src-shop"
                      >
                        <LuStore size={15} /> {t('Магазин')}
                      </button>
                    </div>
                  </div>
                )}

                {srokOn && (
                  <div className="vyp-f">
                    <label htmlFor="vyp-srok">{t('Годен до')}</label>
                    <input id="vyp-srok" type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} data-testid="vypusk-srok" />
                    <div className="tag-cat">{t('не обязательно')}</div>
                  </div>
                )}

                <div className="vyp-f vyp-f-note">
                  <label htmlFor="vyp-note">{t('Примечание')}</label>
                  <input id="vyp-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('не обязательно')} maxLength={500} />
                </div>
              </div>

              {/* ── Что спишется ── */}
              {product && (
                <div className="vyp-raschet" data-testid="vypusk-raschet">
                  <table className="table-cards">
                    <thead>
                      <tr>
                        <th>{t('Сырьё')}</th>
                        <th className="num">{t('На 1')} {t(product.unit || 'шт')}</th>
                        <th className="num">{t('Спишется')}</th>
                        <th className="num">{src === 'sklad' ? t('На складе') : t('В магазине')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {stroki.map((r) => (
                        <tr key={r.id} data-testid="vypusk-stroka">
                          <td className="cell-main"><b>{r.ing ? r.ing.name : t('удалённый товар')}</b></td>
                          <td className="num" data-label={`${t('На 1')} ${t(product.unit || 'шт')}`}>{r.ing ? unitsText(r.per, r.ing, t) : '—'}</td>
                          <td className="num" data-label={t('Спишется')}><b>{r.ing ? unitsText(r.need, r.ing, t) : '—'}</b></td>
                          <td className="num" data-label={src === 'sklad' ? t('На складе') : t('В магазине')}>
                            {!znaemOstatki ? (
                              <span className="tag-cat">—</span>
                            ) : (
                              <span className={r.malo ? 'vyp-malo' : undefined}>{r.ing ? unitsText(r.have, r.ing, t) : '—'}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                      {!stroki.length && <tr><td colSpan="4" className="empty">{t('У товара нет техкарты — заполните её в карточке')}</td></tr>}
                    </tbody>
                  </table>

                  <div className="vyp-itogi">
                    {units > 0 && <span>{t('Себестоимость партии')}: <b>≈ {money(sebes)}</b></span>}
                    {units > 0 && <span>{t('за 1')} {t(product.unit || 'шт')}: <b>≈ {money(sebesEd)}</b></span>}
                    {znaemOstatki && <span>{t('Сырья хватит на')} <b>{hvatit}</b> {t(product.unit || 'шт')}</span>}
                    <span className="vyp-note">{t('«≈» — по закупочной из карточки; точную себестоимость посчитает программа по снятым партиям сырья.')}</span>
                  </div>
                </div>
              )}

              <div className="modal-actions" style={{ alignItems: 'center' }}>
                <span className="tag-cat" style={{ marginRight: 'auto' }}>
                  {!product
                    ? t('Выберите товар')
                    : units <= 0
                      ? t('Укажите количество')
                      : neHvataet
                        ? `${t('Не хватает сырья')} ${src === 'sklad' ? t('на складе') : t('в магазине')} · ${t('хватит на')} ${hvatit}`
                        : `${t('Выпустим')} ${unitsText(units, product, t)}`}
                </span>
                <button type="button" className="btn green" disabled={busy || !product || units <= 0} onClick={vypustit} data-testid="vypusk-go">
                  <span className="ic"><LuChefHat size={16} /></span> {busy ? t('Выпускаем продукцию…') : t('Выпустить')}
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* ── Журнал: что выпускали ── */}
      <div className="panel" style={{ padding: 0 }} data-testid="vypusk-journal">
        <div className="prh-panel-head">
          <b>{t('Выпуски')}</b>
          <span className="tag-cat">
            {loading ? t('Загружаем историю за выбранный период…') : `${periodLabel} · ${t('записей')}: ${spisok.length}`}
          </span>
        </div>
        <div className="table-cards-wrap">
          <table className="table-cards">
            <thead>
              <tr>
                <th>{t('Дата')}</th><th>{t('Товар')}</th><th className="num">{t('Выпущено')}</th>
                <th className="num">{t('Себестоимость')}</th><th>{t('Откуда')}</th><th>{t('Кто')}</th><th></th>
              </tr>
            </thead>
            <tbody>
              {pg.slice.map((d) => {
                const p = byId.get(d.productId) || { unitsPerPack: num(d.unitsPerPack) || 1, unit: 'шт' }
                const lines = Array.isArray(d.items) ? d.items : []
                return (
                  <Fragment key={d.id}>
                    <tr data-testid="vypusk-row">
                      <td data-label={t('Дата')} style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(d.date)}</td>
                      <td className="cell-main">
                        <b>{d.name}</b>
                        {d.note ? <div className="tag-cat">{d.note}</div> : null}
                        {srokOn && d.expiryDate ? <div className="tag-cat">{t('годен до')} {String(d.expiryDate).slice(0, 10)}</div> : null}
                      </td>
                      <td className="num" data-label={t('Выпущено')}><b>{unitsText(d.units, p, t)}</b></td>
                      <td className="num" data-label={t('Себестоимость')}>{money(num(d.cost))}</td>
                      <td data-label={t('Откуда')} className="tag-cat">{d.src === 'shop' ? t('магазин') : t('склад')}</td>
                      <td data-label={t('Кто')} className="tag-cat">{d.user?.name || '—'}</td>
                      <td className="num cell-actions" style={{ whiteSpace: 'nowrap' }}>
                        {lines.length > 0 && (
                          <>
                            <button type="button" className="btn ghost sm" onClick={() => setOtkryt(otkryt === d.id ? null : d.id)} data-testid="vypusk-sostav">
                              {otkryt === d.id ? t('Скрыть') : t('Из чего')}
                            </button>{' '}
                          </>
                        )}
                        {can('production.delete') && (
                          <button type="button" className="btn ghost sm icon" onClick={() => udalit(d)} title={t('Отменить выпуск')} aria-label={`${t('Отменить выпуск')}: ${d.name}`} data-testid="vypusk-del">
                            <LuTrash2 size={15} />
                          </button>
                        )}
                      </td>
                    </tr>
                    {otkryt === d.id && (
                      <tr className="vyp-sostav">
                        <td colSpan="7">
                          <div className="vyp-sostav-list">
                            {lines.map((l, n) => {
                              const ing = byId.get(l.productId) || { unitsPerPack: 1, unit: 'шт' }
                              return (
                                <span key={l.productId + '-' + n}>
                                  {l.name}: <b>{unitsText(l.units, ing, t)}</b> · {money((num(l.cost) * num(l.units)) / uppOf(ing))}
                                </span>
                              )
                            })}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
              {!spisok.length && !loading && (
                <tr><td colSpan="7" className="empty">{t('За выбранный период выпусков не было')}</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination {...pg} />
      </div>
    </>
  )
}

