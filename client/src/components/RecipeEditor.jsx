import { useEffect, useMemo, useRef, useState } from 'react'
import { LuX, LuSearch, LuPlus, LuSprout } from 'react-icons/lu'
import NumberInput from './NumberInput'
import { useToast } from './ui'
import { useT } from '../lib/i18n'
import { db, money, stockText } from '../db/store'
import { useCan } from '../db/auth'
import { EDINICY, isVesovoy, unitCost } from '../lib/units'
import { generateEan13 } from '../lib/barcode'
import { poiskZapros, tovarPodhodit } from '../lib/poisk'
import { isComposite, compositeBuildable, compositeCost, recipeBaseUnits, recipeQtyText, recipeUnitLabel } from '../lib/recipe'

// Число из поля: пусто и мусор — ноль, запятая — как точка (та же мерка, что в lib/prihod)
const num = (v) => {
  const n = Number(String(v ?? '').trim().replace(',', '.'))
  return Number.isFinite(n) ? n : 0
}

// ── Техкарта товара (сырьё, 1.8.5; переделана в 1.8.32) ──
//
// Из чего и сколько делается ОДНА штука готового товара. Один и тот же вид в карточке
// товара и в приходе у нового товара. value — строки { ingredientId, units, qty }:
// units — базовые единицы (штуки или тысячные у дробного), qty — число в поле (в единице
// ингредиента). onChange(next) отдаёт новый массив строк.
//
// Было поле поиска: пустое, и пока не угадаешь название — непонятно, что вообще можно
// положить. Теперь кнопка «Добавить» открывает готовый список (сырьё — сверху, с
// остатками), а если нужного сырья в базе ещё нет, оно заводится прямо отсюда: иначе
// приходится уходить со страницы и терять набранную карточку.
//
// products — все товары: из них берутся ингредиенты и считается себестоимость. selfId —
// id самого товара (себя в техкарту класть нельзя; у нового его ещё нет — null).
// unit — единица товара (подпись «на 1 шт»), price — его цена продажи (прибыль в итогах).
//
// mode (1.8.33) — когда списывается сырьё: 'sale' (по умолчанию) — в момент продажи, как
// было; 'production' — заранее, когда готовое оприходуют (1.8.36: отдельной накладной
// «Выпуск продукции» больше нет — сырьё списывает сам приход торта). Переключатель
// показывается, только когда в техкарте есть строки и передан onMode: без него выбирать нечего.
export default function RecipeEditor({ value, onChange, products, selfId = null, unit = 'шт', price = '', mode = 'sale', onMode = null }) {
  const t = useT()
  const can = useCan()
  const toast = useToast()
  const recipe = Array.isArray(value) ? value : []
  // Только что заведённое сырьё: в общий список оно попадёт, когда ответит сервер, а
  // строка техкарты нужна сразу — иначе на миг показалось бы «удалённый товар»
  const [svezhie, setSvezhie] = useState([])
  const vse = useMemo(() => [...products, ...svezhie.filter((s) => !products.some((p) => p.id === s.id))], [products, svezhie])
  const prodById = useMemo(() => new Map(vse.map((p) => [p.id, p])), [vse])
  const recipeIds = new Set(recipe.map((r) => r.ingredientId))
  // В техкарту можно класть любой товар и сырьё, кроме себя самого и другого составного
  // (вложенные техкарты не поддерживаются)
  const mozhno = vse.filter((p) => p.id !== selfId && !isComposite(p))

  const addIngredient = (id) => {
    if (!id || recipeIds.has(id)) return
    onChange([...recipe, { ingredientId: id, units: 0, qty: '' }])
  }
  const setIngredientQty = (id, qty) => {
    const ing = prodById.get(id)
    onChange(recipe.map((r) => (r.ingredientId === id ? { ...r, qty, units: recipeBaseUnits(ing, qty) } : r)))
  }
  const removeIngredient = (id) => onChange(recipe.filter((r) => r.ingredientId !== id))

  // ── Итоги техкарты ──
  // Себестоимость одной штуки — сумма ингредиентов; «хватит на» — по тому ингредиенту,
  // которого меньше всех. Считаем по заполненным строкам: пока количество не вписали,
  // строка в расчёт не идёт
  const zapolnennye = recipe.filter((r) => Number(r.units) > 0)
  const composite = zapolnennye.length > 0
  // Делается заранее выпуском (1.8.33): у товара свой остаток, сырьё уходит при выпуске
  const vypusk = mode === 'production'
  const tovarDlyaScheta = { recipe: zapolnennye.map((r) => ({ ingredientId: r.ingredientId, units: r.units })) }
  const sebes = composite ? compositeCost(tovarDlyaScheta, prodById) : 0
  const hvatit = composite ? compositeBuildable(tovarDlyaScheta, prodById) : 0
  const cena = num(price)
  const pribyl = cena - sebes
  const nacenka = sebes > 0 ? Math.round((pribyl / sebes) * 100) : null
  const stroka = (r) => {
    const ing = prodById.get(r.ingredientId)
    return ing ? unitCost(ing) * num(r.units) : 0
  }

  // ── Окно выбора ──
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [novoe, setNovoe] = useState(null) // форма «завести сырьё»: { name, unit } или null
  const [busy, setBusy] = useState(false)
  const poiskRef = useRef(null)
  const panelRef = useRef(null)
  const z = useMemo(() => poiskZapros(query), [query])
  const svobodnye = useMemo(() => mozhno.filter((p) => !recipeIds.has(p.id)), [mozhno, recipe.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const nayden = useMemo(
    () => (query.trim() ? svobodnye.filter((p) => tovarPodhodit(z, p.name, p.barcode)) : svobodnye),
    [svobodnye, z, query],
  )
  const syrio = nayden.filter((p) => p.forSale === false)
  const tovary = nayden.filter((p) => p.forSale !== false)

  useEffect(() => {
    if (!open) return
    // Окно открылось внизу страницы — подтянем его в видимую часть: иначе список и
    // «Готово» остаются за краем, и кажется, что кнопка ничего не сделала
    setTimeout(() => {
      poiskRef.current?.focus()
      panelRef.current?.scrollIntoView({ block: 'nearest' })
    }, 0)
  }, [open])
  // Щелчок мимо окна закрывает его. Карточку товара при этом не трогаем: окно
  // не настоящая модалка, а панель внутри формы (иначе Escape закрыл бы и карточку)
  useEffect(() => {
    if (!open) return undefined
    const h = (e) => {
      if (!panelRef.current?.contains(e.target)) zakryt()
    }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [open])

  function zakryt() {
    setOpen(false)
    setQuery('')
    setNovoe(null)
  }
  const vybrat = (p) => {
    addIngredient(p.id)
    setQuery('')
    poiskRef.current?.focus()
  }

  // Завести сырьё прямо отсюда: нулевой остаток, свой штрихкод, «не для продажи».
  // Цены нет — себестоимость появится после первого прихода на это сырьё
  async function zavestiSyrio() {
    const name = String(novoe?.name || '').trim()
    if (!name) return toast(t('Впишите название сырья'), 'err')
    const ed = novoe?.unit || 'шт'
    const barcode = generateEan13(vse.map((p) => p.barcode))
    if (!barcode) return toast(t('Не удалось сгенерировать код'), 'err')
    setBusy(true)
    try {
      const created = await db.push('products', {
        name,
        barcode,
        category: '',
        unit: ed,
        unitsPerPack: isVesovoy({ unit: ed }) ? 1000 : 1,
        cost: 0,
        price: 0,
        forSale: false,
        stock: 0,
        looseUnits: 0,
      })
      setSvezhie((s) => [...s, created])
      addIngredient(created.id)
      setNovoe(null)
      setQuery('')
      toast(`«${created.name}» ${t('заведено сырьём — остаток появится после прихода')}`)
      poiskRef.current?.focus()
    } catch (e) {
      toast(e.message, 'err')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="field tehkarta" data-tour="pf.recipe">
      <label>{t('Техкарта — из чего делается 1')} {t(unit)}</label>
      <div className="tag-cat" style={{ marginTop: -2, marginBottom: 8 }}>
        {vypusk
          ? t('Сколько сырья уходит на одну штуку. Оно спишется из «Сырья», когда вы оприходуете готовое.')
          : t('Сколько сырья уходит на одну штуку. При продаже оно спишется само.')}
      </div>

      {recipe.length > 0 ? (
        <div className="tk-rows">
          {recipe.map((r) => {
            const ing = prodById.get(r.ingredientId)
            return (
              <div className="tk-row" key={r.ingredientId}>
                <span className="tk-name">{ing ? ing.name : t('удалённый товар')}</span>
                <div className="tk-qty">
                  <NumberInput
                    integer={!isVesovoy(ing)}
                    value={r.qty ?? recipeQtyText(ing, r.units)}
                    onChange={(e) => setIngredientQty(r.ingredientId, e.target.value)}
                    placeholder="0"
                    aria-label={`${t('Сколько уходит')}: ${ing ? ing.name : ''}`}
                  />
                </div>
                <span className="tk-ed">{t(recipeUnitLabel(ing))}</span>
                <span className="tk-sum">{Number(r.units) > 0 ? money(stroka(r)) : '—'}</span>
                <button
                  type="button"
                  className="tk-del"
                  onClick={() => removeIngredient(r.ingredientId)}
                  aria-label={`${t('Убрать')}: ${ing ? ing.name : ''}`}
                >
                  <LuX size={15} />
                </button>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="tk-pusto">{t('Техкарта пустая — товар продаётся как обычный, со своим остатком.')}</div>
      )}

      {/* Кнопка и окно выбора — рядом: окно открывается прямо под кнопкой */}
      <div className="tk-pick" ref={panelRef}>
        <button type="button" className="btn ghost tk-add" onClick={() => (open ? zakryt() : setOpen(true))} data-testid="tk-add">
          <span className="ic"><LuPlus size={16} /></span> {t('Добавить')}
        </button>

        {open && (
          <div className="tk-panel" data-testid="tk-panel">
            <div className="tk-panel-head">
              <LuSearch size={15} aria-hidden="true" />
              <input
                ref={poiskRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    // Своё окно закрываем сами и выше не пускаем: иначе Escape закрыл бы
                    // и карточку товара, в которой оно открыто
                    e.preventDefault()
                    e.stopPropagation()
                    zakryt()
                  } else if (e.key === 'Enter') {
                    e.preventDefault()
                    if (nayden.length) vybrat(nayden[0])
                  }
                }}
                placeholder={t('Поиск по названию или штрихкоду…')}
                aria-label={t('Поиск по названию или штрихкоду…')}
                autoComplete="off"
                spellCheck={false}
              />
            </div>

            <div className="tk-list">
              {syrio.length > 0 && <div className="tk-group">{t('Сырьё')}</div>}
              {syrio.map((p) => (
                <ItemRow key={p.id} p={p} onPick={vybrat} />
              ))}
              {tovary.length > 0 && <div className="tk-group">{t('Товары')}</div>}
              {tovary.map((p) => (
                <ItemRow key={p.id} p={p} onPick={vybrat} />
              ))}
              {nayden.length === 0 && (
                <div className="tk-nothing">
                  {query.trim()
                    ? t('Ничего не найдено')
                    : mozhno.length === 0
                      ? t('Сырья и товаров пока нет')
                      : t('Всё, что есть, уже в техкарте')}
                </div>
              )}
            </div>

            {/* Нужного сырья ещё нет в базе — заводим прямо здесь, не уходя со страницы */}
            {can('products.create') && (
              <div className="tk-new">
                {novoe ? (
                  <div className="tk-new-form">
                    <input
                      value={novoe.name}
                      onChange={(e) => setNovoe({ ...novoe, name: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') { e.preventDefault(); zavestiSyrio() }
                        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setNovoe(null) }
                      }}
                      placeholder={t('Название сырья')}
                      aria-label={t('Название сырья')}
                      autoFocus
                      data-testid="tk-new-name"
                    />
                    <select value={novoe.unit} onChange={(e) => setNovoe({ ...novoe, unit: e.target.value })} aria-label={t('Единица')}>
                      {EDINICY.map((e) => (
                        <option key={e.v} value={e.v}>{t(e.v)} — {t(e.name)}</option>
                      ))}
                    </select>
                    <button type="button" className="btn" disabled={busy} onClick={zavestiSyrio} data-testid="tk-new-ok">
                      {t('Завести')}
                    </button>
                    <button type="button" className="btn ghost" onClick={() => setNovoe(null)}>{t('Отмена')}</button>
                  </div>
                ) : (
                  <button type="button" className="btn ghost" onClick={() => setNovoe({ name: query.trim(), unit: 'шт' })} data-testid="tk-new">
                    <span className="ic"><LuSprout size={16} /></span> {t('Завести новое сырьё')}
                  </button>
                )}
              </div>
            )}

            <div className="tk-panel-foot">
              <button type="button" className="btn" onClick={zakryt} data-testid="tk-done">{t('Готово')}</button>
            </div>
          </div>
        )}
      </div>

      {/* ── Когда списывается сырьё (1.8.33) ── */}
      {recipe.length > 0 && onMode && (
        <div className="tk-rezhim" role="radiogroup" aria-label={t('Когда списывается сырьё')} data-testid="tk-rezhim">
          <button
            type="button"
            role="radio"
            aria-checked={!vypusk}
            className={vypusk ? '' : 'active'}
            onClick={() => onMode('sale')}
            data-testid="tk-rezhim-sale"
          >
            <b>{t('Собирается при продаже')}</b>
            <span>{t('Своего остатка нет — сырьё спишется в чеке')}</span>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={vypusk}
            className={vypusk ? 'active' : ''}
            onClick={() => onMode('production')}
            data-testid="tk-rezhim-prod"
          >
            <b>{t('Делается заранее')}</b>
            <span>{t('Свой остаток есть — сырьё спишется из «Сырья» при приходе')}</span>
          </button>
        </div>
      )}

      {composite && (
        <div className="tk-itogi" data-testid="tk-itogi">
          <span>{t('Себестоимость 1')} {t(unit)}: <b>{money(sebes)}</b></span>
          {cena > 0 && (
            <span>
              {t('цена')}: <b>{money(cena)}</b> · {t('прибыль')}: <b className={pribyl < 0 ? 'tk-minus' : ''}>{money(pribyl)}</b>
              {nacenka !== null && ` (${nacenka}%)`}
            </span>
          )}
          {/* «Хватит на» считается по остаткам МАГАЗИНА — там, откуда берёт касса. У товара,
              который делают заранее, сырьё берётся из «Сырья» (1.8.43), и это число ввело бы
              в заблуждение: остаток сырья и нехватку показывает сама форма прихода (1.8.36) */}
          {!vypusk && <span>{t('Из остатков хватит на')} <b>{hvatit}</b> {t(unit)}</span>}
          <span className="tk-note">
            {vypusk ? t('остаток свой — сырьё спишется при приходе') : t('остаток не ведётся — списывается сырьё')}
          </span>
        </div>
      )}
    </div>
  )
}

// Строка списка: название, сколько есть в магазине
function ItemRow({ p, onPick }) {
  return (
    <button type="button" className="tk-item" onClick={() => onPick(p)}>
      <span className="tk-item-name">{p.name}</span>
      <span className="tk-item-ost">{stockText(p)}</span>
    </button>
  )
}
