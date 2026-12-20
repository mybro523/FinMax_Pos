import { useEffect, useMemo, useRef, useState } from 'react'
import {
  LuBanknote, LuCreditCard, LuClock, LuCalculator, LuTrash2, LuScanLine, LuPackagePlus, LuEraser,
  LuPlus, LuCheck, LuListChecks, LuReceipt, LuSearch, LuRotateCcw, LuStore, LuWarehouse, LuDollarSign, LuWheat,
} from 'react-icons/lu'
import { Modal, useToast, useDialog } from '../../components/ui'
import { useTelefon } from '../../components/StickyBar'
import NumberInput from '../../components/NumberInput'
import { productPayload, emptyProduct } from '../../components/ProductForm'
import RecipeEditor from '../../components/RecipeEditor'
import ProductExtras from '../../components/ProductExtras'
import { useCashSources, sourceName } from '../../components/SupplierMoney'
import { db, money, stockText } from '../../db/store'
import { receiveArrival } from '../../db/ops'
import { useCan } from '../../db/auth'
import { useModul } from '../../lib/useModul'
import { useT, translate as tr } from '../../lib/i18n'
import KameraKnopka from '../../components/KameraKnopka'
import { normalizeScan, canonBarcode } from '../../lib/scan'
import { beepOk, beepError } from '../../lib/sound'
import { isVesovoy, EDINICY, uppOf, gramsOfKg, unitsShort, edinica, stockUnits, imyaUpak, podpisUpak } from '../../lib/units'
import { isComposite, madeAhead, recipeModeFor, recipeQtyText } from '../../lib/recipe'
import { AddCategoryBtn } from '../../components/CategorySelect'
import { generateEan13, isInternalBarcode } from '../../lib/barcode'
import { useCategories, categoryOptions, categoryNames } from '../../lib/categories'
import { priceFromMarkup, markupOf } from '../../lib/pricing'
import { productByCode, retyped } from '../../lib/pick'
import {
  lineFromProduct, lineCost, lineTotal, lineRetail, lineUnits, summary, qtyText, packText, lineProblem, toItem,
  piecePrice, ownPiece, pieceChanged, discCost, n2, pct, num, packFromField, packField, withPack, packChanged, packAsk, kop,
  rateNum, tjsToUsd, usdPriceChanged,
} from '../../lib/prihod'
import { usePrihod, getPrihod, setPrihod, setForm, setPay, resetDraft, blankForm, setCur, setRate, setUsdPrice, setUsdRetail } from './store'
import { SupplierPick } from './SupplierPick'
import { MakerPick, MakerSummary, OTHER } from './MakerPick'
import ProductPick, { kPolyuShtrihkoda } from './ProductPick'

// ── Новое поступление ──
// Как в привычных программах приёмки: по центру — накладная таблицей, справа — итоги
// тёмно-синей панелью, снизу — форма: подписи слева от полей, два плотных столбца
// (слева — что, сколько и почём пришло; справа — упаковка, категория и цена продажи).
// Форма добавляет товар (сканер стреляет в поле
// «Штрихкод», название встаёт в «Наименование» само, курсор уходит в количество,
// Enter — строка в таблице), заводит новый товар (кода или названия нет в базе —
// форма сама становится «новым товаром»: название, единица, категория, количество и
// цены; «Завести и добавить» кладёт его в «Товары» и строкой в приход), правит строку
// (щелчок по строке открывает её в форме), правит сразу отмеченные строки и проводит
// приход: чем заплатили и «Оприходовать».
//
// Всё набранное живёт в store.js — вкладку можно оставить и вернуться.

// В поле количества или цены мог «выстрелить» сканер: для них таких чисел не бывает
const looksLikeScan = (v) => String(v ?? '').replace(/\D/g, '').length >= 8

// Валюта строки прихода (1.8.37): сомони или доллар — переключателем в форме товара
const VALYUTY = [['tjs', 'Сомони', LuBanknote], ['usd', 'Доллар', LuDollarSign]]

// raw — вкладка «Приход сырья» (1.8.30): тот же экран, но ищется и заводится только сырьё.
// products — список для поиска (товары ИЛИ сырьё), vse — весь список: по нему проверяются
// повторы штрихкода и генерируется внутренний код. Без vse сырью достался бы код, уже
// занятый товаром, а отсканированный товар выглядел бы «незнакомым» без объяснения
export default function NewArrival({ products, suppliers, onSaved, raw = false, vse }) {
  const vseTovary = vse || products
  const t = useT()
  const can = useCan()
  // Модуль «Срок годности» выключен у магазина — поля срока в приходе нет
  const srokOn = useModul('expiry')
  // Модуль «Сырьё и состав» (1.8.11) выключен — ни галочки «Сырьё», ни редактора состава
  const rawOn = useModul('raw')
  const toast = useToast()
  const dialog = useDialog()
  const telefon = useTelefon()
  const st = usePrihod()
  const { lines, form, checked, sub } = st
  const sup = suppliers.find((s) => s.id === st.supplierId) || null
  const s = useMemo(() => summary(lines), [lines])

  // ── Валюта строки (1.8.37) ──
  // Переключатель валюты стоит в самой форме «Добавить товар»: валюта у КАЖДОЙ строки своя
  // (решение владельца 12.12.2026). Телефон вводят по доллару, воду — по сомони, обе в одной
  // накладной. В базу цена поставщика всё равно уходит в сомони по курсу, а цена продажи,
  // вписанная в долларах, делает товар долларовым — касса продаёт его по доллару (lib/valyuta).
  // Поэтому у строки рядом с ценами в сомони лежит и введённое в валюте: поправят курс — и
  // пересчитаются все строки разом, а не останутся по старому.
  // Валюта — отдельный модуль (1.8.28), выключенный по умолчанию: включён не у всех.
  // Выключен — приход как раньше, цены только в сомони (даже если в черновике остался доллар)
  const valyutaOn = useModul('valyuta')
  const vUsd = valyutaOn && form.cur === 'usd'
  const kurs = rateNum(st.rate)

  // ── Чистая форма под следующий товар ──
  // Скидка «на все товары» и выбранная валюта (1.8.37) остаются: накладную чаще вводят
  // целиком в одной валюте, и переключать её на каждой строке незачем
  const freshForm = (x) => ({ ...blankForm(), cur: x.cur, disc: x.discAll ? x.form.disc : '' })

  const scanRef = useRef(null)
  const nameRef = useRef(null)
  const qtyRef = useRef(null)
  const [focusQty, setFocusQty] = useState(0)
  const [savingNew, setSavingNew] = useState(false)
  const catList = useCategories()
  const focusScan = () => setTimeout(() => kPolyuShtrihkoda(scanRef.current, telefon), 0)

  useEffect(() => {
    if (!focusQty) return
    const el = qtyRef.current
    if (el) {
      el.focus()
      el.select?.()
    }
  }, [focusQty])

  // ── Пришли из «Отложенных штрихкодов» (1.8.42) ──
  // Код уже вписан — курсор нужен в «Наименование», а не в поле кода: вписывать там
  // нечего, а сканер в этот раз не стреляет. Один раз, при открытии вкладки
  useEffect(() => {
    const f = getPrihod().form
    if (f.nov && String(f.code || "").trim() && !String(f.q || "").trim()) setTimeout(() => nameRef.current?.focus(), 0)
  }, [])

  // Подсветка строки, которую только что добавили или нашли сканером, — на миг
  useEffect(() => {
    if (!st.flash) return
    const id = setTimeout(() => setPrihod({ flash: '' }), 1400)
    return () => clearTimeout(id)
  }, [st.flash])

  // ── Товар в форме ──
  const chosen = form.productId ? products.find((p) => p.id === form.productId) || null : null
  const editing = form.editKey ? lines.find((l) => l.key === form.editKey) || null : null
  // Новый товар — его ещё нет в базе: строку собираем из того, что вписано в форме.
  // Штук в упаковке — из поля «Кол-во в упаковке»: у штуки одна, у дробного (кг, л…) —
  // граммов: пусто — на вес (1000), мешок 50 кг — 50 000 (1.5.12)
  // Новый товар — по умолчанию в штуках (17.11.2026, просьба владельца)
  const novUnit = form.novUnit || 'шт'
  const novUpp = novUnit === 'шт' ? 1 : packFromField(form.pack, isVesovoy({ unit: novUnit }))
  const nov = !!form.nov && !editing && !chosen
  // «Сырьё — не для продажи» (1.8.8): у нового товара флаг в форме, у существующего
  // (выбранного или правимой строки) — читаем из карточки и переключаем сразу
  const rawProd = chosen || (editing ? vseTovary.find((p) => p.id === editing.productId) || null : null)
  const isRaw = raw || (nov ? !!form.novRaw : rawProd ? rawProd.forSale === false : false)
  // Товар с техкартой, выбранный в форме (1.8.36): торт делают заранее, и его
  // приход списывает сырьё по техкарте — её надо видеть тут же, в форме
  const tovarSTehkartoy = rawProd && isComposite(rawProd) ? rawProd : null
  // Торт делают сами: цену поставщика у него не спрашиваем — себестоимость считается по
  // снятому сырью, а в сумму накладной такая строка не идёт вовсе (1.8.36)
  const svoyTovar = rawOn && !raw && !!tovarSTehkartoy && madeAhead(tovarSTehkartoy)
  // То же самое у нового товара: в форме заполнили техкарту (1.8.45 — выбора режима
  // больше нет, товар с составом всегда делается заранее)
  const svoyNovForm =
    nov && rawOn && !raw && (Array.isArray(form.recipe) ? form.recipe : []).some((r) => Number(r.units) > 0)
  // Цена поставщика такому товару не нужна — она считается по снятому сырью
  const cenaPoSyriu = svoyTovar || svoyNovForm
  const canRaw = nov ? can('products.create') : !!rawProd && can('products.edit')
  // ── Новый товар с составом (1.8.10 → 1.8.45) ──
  // Раньше такой товар мог «собираться при продаже»: своего остатка у него не было, и
  // поля про количество, цену поставщика, скидку, срок и упаковку прятались. Выбора
  // режима больше нет — товар с составом ВСЕГДА делается заранее (1.8.45), остаток у него
  // свой, и прятать нечего. Признак остаётся одним местом в коде: вернётся выбор —
  // вернётся и смысл, а разметка ниже менять не придётся
  const novComposite = false
  const novLine = nov
    ? {
        ...lineFromProduct({ id: null, name: String(form.q || '').trim(), barcode: String(form.code || '').trim(), category: form.novCat || '', unit: novUnit, unitsPerPack: novUpp }),
        key: 'nov',
      }
    : null
  const baseLine = editing || (chosen ? lineFromProduct(chosen) : novLine)
  // Упаковку можно поменять прямо в приходе (1.5.12): поле трогали — строка уже с ней. При
  // проведении прихода карточка получит её (lib/prihod, toItem → packChanged)
  const packedLine = baseLine && !nov && form.pack !== null && form.pack !== undefined ? withPack(baseLine, packFromField(form.pack, baseLine.ves)) : baseLine
  const draft = packedLine
    ? { ...packedLine, qty: form.qty, pieces: form.pieces, base: form.base, usd: form.usd, disc: form.disc, price: form.price, piece: form.piece, expiryDate: form.expiryDate, packScale: form.packScale, cur: form.cur, priceUsd: form.priceUsd }
    : null

  function editLine(l) {
    setPrihod({
      sub: 'add',
      // Валюта строки (1.8.37) возвращается вместе с ней: открыли долларовую строку — в
      // форме снова доллар и те же цены в валюте
      form: { ...blankForm(), productId: l.productId, code: l.barcode || '', q: l.name, qty: l.qty, pieces: l.pieces, base: l.base, usd: l.usd ?? '', disc: l.disc, price: l.price, price0: l.price0, piece: l.piece ?? '', piece0: l.piece0 ?? null, mk: null, expiryDate: l.expiryDate, editKey: l.key, pack: packField(uppOf(l), l.ves), qtyTouched: true, packScale: l.packScale ?? null, cur: l.cur || 'tjs', priceUsd: l.priceUsd ?? '', priceUsd0: l.priceUsd0 ?? null },
    })
    setFocusQty((n) => n + 1)
  }

  function choose(p) {
    const was = lines.find((l) => l.productId === p.id)
    if (was) {
      // Не задваиваем: открываем строку этого товара — поправить количество
      beepError()
      toast(`«${p.name}» ${tr('уже в этом приходе — исправьте строку')}`, 'err')
      setPrihod({ flash: was.key })
      return editLine(was)
    }
    const disc = st.discAll ? form.disc : ''
    const l = lineFromProduct(p, { disc })
    // ── Товар уже продаётся по доллару (1.8.37) ──
    // Строка встаёт долларовой сама, с его долларовой ценой: иначе приход молча перевёл бы
    // товар на сомони. Остальные товары — в той валюте, которую выбрали в форме
    const cur = valyutaOn && l.priceUsd0 !== null ? 'usd' : form.cur
    const vU = valyutaOn && cur === 'usd'
    // Накладная в долларах: прежнюю закупочную (она в сомони) показываем в валюте по курсу
    const usd = vU && kurs > 0 ? String(tjsToUsd(l.base, st.rate)) : ''
    // Цена продажи в долларах: у долларового товара — его собственная, у остальных —
    // прежняя сомониевая по курсу (её тут же и поправят)
    const priceUsd = !vU ? '' : l.priceUsd0 !== null ? String(l.priceUsd0) : kurs > 0 ? String(tjsToUsd(l.price, st.rate)) : ''
    setForm({ productId: p.id, code: p.barcode || '', q: p.name, qty: l.qty, pieces: '', base: l.base, usd, disc, price: l.price, price0: l.price0, piece: l.piece, piece0: l.piece0, mk: null, expiryDate: '', editKey: '', nov: false, pack: null, qtyTouched: false, packScale: null, recipe: [], cur, priceUsd, priceUsd0: l.priceUsd0 })
    beepOk()
    setFocusQty((n) => n + 1)
  }

  // ── Новый товар: кода или названия нет в базе ──
  // Форма сама становится «новым товаром»; всё, что уже вписано (код, название, количество,
  // цены), остаётся. Пришёл код — впишут название; пришло название — отсканируют код
  // упаковки (или оставят пустым: тогда код даст программа); есть и то и другое — дальше
  // количество. quiet — человек сам уходит из поля (Tab, мышью): курсор не переставляем
  function startNew({ code, q, quiet = false }) {
    const next = { ...form, ...(code !== undefined ? { code } : {}), ...(q !== undefined ? { q } : {}) }
    setPrihod((x) => ({
      form: { ...x.form, productId: '', editKey: '', nov: true, ...(code !== undefined ? { code } : {}), ...(q !== undefined ? { q } : {}) },
    }))
    if (quiet) return
    const hasName = String(next.q || '').trim() !== ''
    const hasCode = String(next.code || '').trim() !== ''
    if (code !== undefined && !hasName) setTimeout(() => nameRef.current?.focus(), 0)
    else if (q !== undefined && !hasCode) setTimeout(() => scanRef.current?.focus(), 0)
    else setFocusQty((n) => n + 1)
  }

  // ── Штрихкод из соседней вкладки (1.8.30) ──
  // На «Приходе сырья» отсканировали обычный товар (или наоборот): в списке этой вкладки
  // его нет, и форма предложила бы завести новый товар с этим же кодом — вышел бы двойник.
  // Поэтому говорим прямо, что это и где его оформлять
  function chuzhoyPoKodu(code) {
    const p = productByCode(vseTovary, code)
    return p && !products.some((x) => x.id === p.id) ? p : null
  }
  function skazatProChuzhoy(p) {
    toast(`«${p.name}» — ${tr(raw ? 'это товар, а не сырьё. Оформите его на вкладке «Новое поступление»' : 'это сырьё. Оформите его на вкладке «Приход сырья»')}`, 'err')
    beepError()
  }

  function clearForm() {
    setPrihod((x) => ({ form: freshForm(x) }))
    focusScan()
  }

  // Сгенерировать внутренний штрихкод новому товару (1.8.7): как в карточке товара —
  // внутренний EAN-13, его печатают этикеткой. Форма при этом становится «новым товаром»
  function genCode() {
    const code = generateEan13(vseTovary.map((p) => p.barcode))
    if (!code) return toast(tr('Не удалось сгенерировать код'), 'err')
    startNew({ code, quiet: true })
    toast(tr('Штрихкод сгенерирован — распечатайте и наклейте на упаковку'))
  }

  // Пометить товар «сырьём» (не для продажи). Новый — флаг в форме (встанет при заведении).
  // Существующий — обновляем карточку сразу (как правка в «Товарах»), не ждём «Оприходовать»
  function toggleRaw(checked) {
    if (nov) return setForm({ novRaw: checked })
    if (!rawProd) return
    db.update('products', rawProd.id, { forSale: !checked })
      .then(() => {
        if (!checked) return toast(`«${rawProd.name}» ${tr('снова в продаже')}`)
        // Товар стал сырьём — в этой накладной его больше не ищут (1.8.30). Форму
        // освобождаем, иначе в ней остался бы товар, которого на вкладке уже нет
        toast(`«${rawProd.name}» ${tr('помечен как сырьё — скрыт из кассы, приход оформляют на вкладке «Приход сырья»')}`)
        clearForm()
      })
      .catch((e) => toast(tr(e.message), 'err'))
  }

  // Числа формы: штрихкод в количестве или цене — не принимаем, возвращаем курсор сканеру
  const numField = (key) => (e) => {
    const v = e.target.value
    if (looksLikeScan(v)) {
      beepError()
      toast(tr('Это похоже на штрихкод — сканируйте ещё раз'), 'err')
      return focusScan()
    }
    // Упаковку набирают заново — прежний ответ «за что были цены» уже не про неё
    if (key === 'pack' && form.packScale) return setForm({ pack: v, ...unscaled(), packScale: null })
    // Цену вводят в долларах (1.8.26): рядом сразу кладём пересчёт в сомони — считается по нему
    if (key === 'usd') return setUsdPrice(v)
    setForm({ [key]: v, ...(key === 'qty' || key === 'pieces' ? { qtyTouched: true } : {}) })
  }

  // ── За что были прежние цены (1.5.12) ──
  // Упаковку сменили у товара с ценами или остатком. «За прежнюю упаковку» — цены переводятся
  // на новую (×новая/прежняя): в форме — цена поставщика и продажи, если их не меняли руками;
  // сервер так же переведёт цены карточки и партий. «Уже за новую» — числа остаются
  const scaleBy = (v, k) => String(kop(num(v) * k))
  function unscaled() {
    if (form.packScale !== 'scale' || !draft) return {}
    const ask = { ratio: uppOf(draft) / draft.upp0 }
    const out = {}
    if (form.base === scaleBy(draft.cost0, ask.ratio)) out.base = String(draft.cost0 || '')
    if (form.price === scaleBy(draft.price0, ask.ratio)) out.price = String(draft.price0 || '')
    return out
  }
  function chooseScale(kind) {
    const ask = draft && packAsk(draft)
    if (!ask) return
    if (kind === 'scale') {
      const out = { packScale: 'scale', mk: null }
      if (num(form.base) === num(draft.cost0)) out.base = scaleBy(draft.cost0, ask.ratio)
      if (num(form.price) === num(draft.price0)) out.price = scaleBy(draft.price0, ask.ratio)
      return setForm(out)
    }
    setForm({ ...unscaled(), packScale: 'keep', mk: null })
  }

  // ── Поле «Кол-во в упаковке» (1.5.12) ──
  // Пусто у весового — на вес, число — мешок (кг в мешке); у штучного — штук в упаковке.
  // Весовой переходит «на вес» ↔ «в мешке»: набранное количество переводится, когда поле
  // покидают (посреди набора «5» → «50» оно бы прыгало), — из килограммов в мешки и обратно.
  // Не набирали количества — встаёт «1» в новом виде: 1 мешок или 1 кг. У штучного
  // упаковок остаётся столько же: «пришло 10 пачек, теперь по 24»
  const packAt = useRef(null)
  const packValue = form.pack ?? (draft ? packField(uppOf(draft), draft.ves) : '')
  function packFocus() {
    if (draft) packAt.current = { upp: uppOf(draft), div: draft.div, qty: form.qty, pieces: form.pieces }
  }
  function packBlur() {
    const was = packAt.current
    packAt.current = null
    if (!was || !draft || !draft.ves || was.div === draft.div) return
    if (!form.qtyTouched) return setForm({ qty: '1', pieces: '' })
    const grams = was.div ? Math.max(0, Math.trunc(num(was.qty))) * was.upp + gramsOfKg(was.pieces) : gramsOfKg(was.qty)
    const upp = uppOf(draft)
    if (draft.div) setForm({ qty: String(Math.floor(grams / upp)), pieces: grams % upp ? String((grams % upp) / 1000) : '' })
    else setForm({ qty: String(grams / 1000), pieces: '' })
  }
  // Enter в поле упаковки — к количеству: сначала перевод (уход из поля), потом «Добавить»
  const packEnter = (e) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    setFocusQty((n) => n + 1)
  }

  // Скидка «на все товары»: та же скидка у всех строк, и у новых тоже
  function setDisc(v) {
    if (looksLikeScan(v)) return focusScan()
    setPrihod((x) => ({ form: { ...x.form, disc: v }, ...(x.discAll ? { lines: x.lines.map((l) => ({ ...l, disc: v })) } : {}) }))
  }
  function toggleDiscAll(on) {
    setPrihod((x) => ({
      discAll: on,
      ...(on && String(x.form.disc).trim() !== '' ? { lines: x.lines.map((l) => ({ ...l, disc: x.form.disc })) } : {}),
    }))
  }

  // Наценка ↔ цена продажи: вписали процент — цена посчиталась от закупа со скидкой
  const cost = draft ? lineCost(draft) : 0
  // Наценка в подписи «Розничная цена 40%» — зелёным, как в привычных программах приёмки
  const mkRaw = form.mk ?? markupOf(cost, form.price)
  const mkShown = draft && cost > 0 && String(form.price).trim() !== '' && mkRaw !== '' && mkRaw !== null && mkRaw !== undefined ? String(mkRaw).replace('.', ',') : ''
  // «Штук в упаковке» есть у упаковки и рулона, у дробных единиц (кг, л…) — кг в мешке
  // (1.5.12); у штуки — нет
  const novUppEditable = nov && novUnit !== 'шт'
  // ── Подпись поля упаковки (1.8.45) ──
  // У мешка и ячейки поле зовётся прямо: «Килограммов в мешке», «Штук в ячейке» — так
  // владелец сразу видит, что вписывать. У остальных единиц — как было, одним словом на
  // все: «Кол-во в упаковке». Единицу берём сырую: у нового товара из формы, у товара из
  // базы — из карточки (в строке прихода она уже переведена во внутреннюю — «кг»)
  const edUpak = nov ? novUnit : rawProd?.unit
  const podpisPack = imyaUpak({ unit: edUpak }) ? podpisUpak({ unit: edUpak }, t) : t('Кол-во в упаковке')
  function setMarkup(v) {
    const p = priceFromMarkup(cost, v)
    // Наценку вписали у долларовой строки (1.8.37): считается она от сомони (закупка и
    // цена пересчитаны по одному курсу — процент тот же), но в карточку товара уходит
    // цена в долларах, поэтому пересчитываем и её
    const usd = vUsd && p !== null ? { priceUsd: kurs > 0 ? String(tjsToUsd(p, st.rate)) : '' } : {}
    setForm({ mk: v, ...(p !== null ? { price: String(p), ...usd } : {}) })
  }

  // ── Вся накладная — свои изделия (1.8.42) ──
  // Торт делают из своего сырья: поставщику за него не платят, и сумма накладной — ноль.
  // Спрашивать «чем заплатили» тут не о чем. Хватит одной покупной строки — и вопрос
  // возвращается: за неё деньги отдают. Товар ищем в общем списке (там и сырьё), а
  // пометка строки выручает, пока только что заведённый товар не дошёл до списка
  const svoyaStroka = (l) => l.svoy === true || (!!l.productId && madeAhead(vseTovary.find((p) => p.id === l.productId)))
  const vsyoSvoyo = rawOn && lines.length > 0 && lines.every(svoyaStroka)
  // ── Есть ли в накладной свои изделия (1.8.47) ──
  // Хоть одна такая строка — спрашиваем, кто изготовил: их приход и есть выпуск, и бонус
  // за штуку пойдёт названному сотруднику. В смешанной накладной поля два: поставщик за
  // купленное, изготовитель за торты
  const estSvoi = rawOn && lines.some(svoyaStroka)

  // ── В таблицу ──
  function commit() {
    if (!draft) {
      toast(tr('Сначала выберите товар: отсканируйте штрихкод или найдите по названию'), 'err')
      return focusScan()
    }
    if (nov) return commitNew()
    // У своего товара цены поставщика нет — в строке стоит ноль, а себестоимость
    // посчитает сервер (или касса без связи) по снятым партиям сырья (1.8.36)
    const draftLine = svoyTovar ? { ...draft, base: '0', usd: '', disc: '', svoy: true } : draft
    const problem = lineProblem(draftLine)
    if (problem) return toast(`«${draft.name}»: ${tr(problem)}`, 'err')
    const l = { ...draftLine, mk: null }
    setPrihod((x) => ({
      lines: x.form.editKey ? x.lines.map((y) => (y.key === x.form.editKey ? l : y)) : [...x.lines, l],
      form: freshForm(x),
      flash: l.key,
    }))
    if (!editing) beepOk()
    focusScan()
  }
  const onEnter = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      commit()
    }
  }

  function removeLine(key) {
    setPrihod((x) => ({
      lines: x.lines.filter((l) => l.key !== key),
      checked: x.checked.filter((k) => k !== key),
      ...(x.form.editKey === key ? { form: freshForm(x) } : {}),
    }))
  }

  // ── Новый товар: заводим карточку и сразу ставим строкой в этот приход ──
  // В «Товарах» он появляется с тем же названием, штрихкодом, единицей, категорией,
  // закупочной (цена поставщика со скидкой), ценой продажи и сроком, что в строке.
  // Сам товар заводится с нулём: остаток даст «Оприходовать», как у всех товаров.
  // Штрихкода нет — даём свой внутренний код (его можно распечатать этикеткой)
  async function commitNew() {
    if (savingNew) return
    const name = String(form.q || '').trim()
    if (!name) {
      toast(tr('Впишите название нового товара'), 'err')
      return nameRef.current?.focus()
    }
    // Состав (1.8.7): задан состав — товар составной. Своего остатка у него нет,
    // поэтому количество/цену поставщика не проверяем и в накладную его не ставим —
    // при продаже списывается сырьё по составу
    // Модуль «Сырьё и состав» выключен (1.8.11) — состав не учитываем, товар обычный
    const recipe = rawOn ? (Array.isArray(form.recipe) ? form.recipe : []).filter((r) => Number(r.units) > 0) : []
    const composite = recipe.length > 0
    // Товар, который делают заранее (1.8.36), идёт в накладную строкой, как обычный:
    // сырьё по техкарте спишется при проведении прихода. Цена поставщика ему не нужна —
    // проверяем только количество. Собираемый в чеке в накладную не идёт: остатка у него нет
    const svoyNov = composite
    if (!composite || svoyNov) {
      const problem = lineProblem(svoyNov ? { ...draft, base: '0', disc: '' } : draft)
      if (problem) return toast(`«${name}»: ${tr(problem)}`, 'err')
    }
    // Код ищем и генерируем по ВСЕМ товарам (1.8.30): на «Приходе сырья» в products лежит
    // только сырьё, и повтор кода с обычным товаром иначе остался бы незамеченным
    const barcode = normalizeScan(String(form.code || '').trim()) || generateEan13(vseTovary.map((p) => p.barcode))
    if (!barcode) return toast(tr('Не удалось сгенерировать код'), 'err')
    const dup = vseTovary.find((p) => p.barcode && canonBarcode(p.barcode) === canonBarcode(barcode))
    if (dup) return toast(tr('Такой штрихкод уже есть') + ': ' + dup.name, 'err')
    const f = {
      ...emptyProduct,
      name,
      barcode,
      category: form.novCat || '',
      unit: novUnit,
      unitsPerPack: String(novUpp),
      // У дробного — кг в мешке (1.5.12): карточка считает упаковку по нему
      vesUp: isVesovoy({ unit: novUnit }) ? packField(novUpp, true) : '',
      cost: String(lineCost(draft)),
      price: String(form.price ?? ''),
      // Цена продажи в долларах (1.8.37): строка в долларах — товар сразу долларовый.
      // Сомониевая цена рядом остаётся снимком по нынешнему курсу (её считает reUsd)
      priceUsd: vUsd ? String(form.priceUsd ?? '') : '',
      piecePrice: String(form.piece ?? ''),
      expiryDate: form.expiryDate || '',
      // Мин. остаток из полной карточки (1.8.17); не задали — прежние 5 по умолчанию
      minStock: String(form.novMinStock ?? '').trim() !== '' ? String(form.novMinStock) : '5',
      // Полная карточка товара прямо в приходе (1.8.17): вид, дозировка, фото, аналоги
      type: form.novType || '',
      dosage: form.novDosage || '',
      image: form.novImage || '',
      analogIds: Array.isArray(form.novAnalogs) ? form.novAnalogs : [],
      // Состав: productPayload сам сделает товар составным и обнулит остаток
      recipe,
      // Состав есть — товар делается заранее (1.8.45): режим считается по составу
      recipeMode: recipeModeFor(recipe),
      // Сырьё — не для продажи (1.8.8): скрыт из кассы (только при включённом модуле)
      forSale: rawOn && (raw || form.novRaw) ? false : true,
    }
    setSavingNew(true)
    try {
      const created = await db.push('products', { ...productPayload(f), stock: 0, looseUnits: 0 })
      if (composite && !svoyNov) {
        // Собираемый в чеке товар строкой в приход не ставим: своего остатка
        // у него нет вовсе — сырьё списывается в момент продажи
        setPrihod((x) => ({ form: freshForm(x) }))
        beepOk()
        toast(`«${created.name}» ${tr('заведён как составной — остаток не ведётся, списывается сырьё')}`)
        return focusScan()
      }
      const l = {
        ...lineFromProduct(created, { disc: form.disc }),
        qty: form.qty,
        pieces: form.pieces,
        // Свой товар: цены поставщика нет — в строке ноль, себестоимость считается по сырью
        base: svoyNov ? '0' : form.base,
        disc: svoyNov ? '' : form.disc,
        // Своё изделие (1.8.42): по этой пометке накладная из одних таких строк
        // не спрашивает, чем заплатили поставщику, — платить не за что
        ...(svoyNov ? { svoy: true } : {}),
        price: form.price,
        expiryDate: form.expiryDate,
      }
      setPrihod((x) => ({ lines: [...x.lines, l], flash: l.key, form: freshForm(x) }))
      beepOk()
      toast(
        `«${created.name}» ${
          svoyNov
            ? tr('заведён и добавлен в приход — сырьё по техкарте спишется из «Сырья», когда проведёте приход')
            : tr('заведён в «Товарах» и добавлен в приход')
        }`,
      )
      focusScan()
    } catch (e) {
      toast(tr(e.message), 'err')
    } finally {
      setSavingNew(false)
    }
  }

  // ── Отмеченные строки ──
  const allKeys = lines.map((l) => l.key)
  const toggle = (key) => setPrihod((x) => ({ checked: x.checked.includes(key) ? x.checked.filter((k) => k !== key) : [...x.checked, key] }))
  const allChecked = lines.length > 0 && checked.length === lines.length

  // ── Поиск по строкам накладной ──
  const [lq, setLq] = useState('')
  const shown = useMemo(() => {
    const q = lq.trim().toLowerCase()
    if (!q) return lines
    return lines.filter((l) => l.name.toLowerCase().includes(q) || String(l.barcode || '').includes(q))
  }, [lines, lq])

  return (
    <div className="prh-new">
      {/* ── Накладная ── */}
      <section className="panel prh-sheet" data-tour="af.line">
        <div className="prh-sheet-head">
          {/* На вкладке сырья в заголовке видно, какая это накладная: их две (1.8.30) */}
          <h2><span className="h2-title"><span className="ic"><LuReceipt size={17} /></span>{t(raw ? 'Накладная на сырьё' : 'Накладная')}</span></h2>
          <div className="prh-sheet-search">
            <LuSearch size={15} aria-hidden="true" />
            <input value={lq} onChange={(e) => setLq(e.target.value)} placeholder={t('Поиск по строкам…')} aria-label={t('Поиск по строкам…')} />
            <KameraKnopka onCode={setLq} testid="kamera-prihod-stroki" />
          </div>
        </div>
        <div className="prh-grid-wrap">
          <table className="prh-grid table-cards">
            <thead>
              <tr>
                <th className="prh-c-chk">
                  <input type="checkbox" checked={allChecked} disabled={!lines.length} onChange={(e) => setPrihod({ checked: e.target.checked ? allKeys : [] })} aria-label={t('Отметить все строки')} />
                </th>
                <th className="num">№</th>
                <th>{t('Наименование')}</th>
                <th>{t('Штрихкод')}</th>
                <th>{t('В упаковке')}</th>
                {srokOn && <th>{t('Срок годности')}</th>}
                <th className="num">{t('Кол-во')}</th>
                <th className="num">{t('Цена')}</th>
                <th className="num">{t('Скидка')}</th>
                <th className="num">{t('Цена со скидкой')}</th>
                <th className="num">{t('Розн. цена')}</th>
                <th className="num">{t('Итого')}</th>
                <th className="num">{t('Сумма в рознице')}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {shown.map((l) => {
                const n = lines.indexOf(l) + 1
                const cls = [form.editKey === l.key ? 'sel' : '', st.flash === l.key ? 'flash' : '', checked.includes(l.key) ? 'chk' : ''].join(' ').trim()
                // Карточка строки на телефоне — без пустого и повторённого (cell-hide; на компьютере
                // в таблице всё как было): «Срок —», «Скидка —», «Цена со скидкой», равная цене,
                // «В упаковке 1 шт». Штрихкод — мелкой строкой под названием, а не строкой карточки
                const bezSkidki = num(l.disc) > 0 ? '' : ' cell-hide'
                const prostayaUpak = !l.div && !packChanged(l) ? ' cell-hide' : ''
                // Своё изделие (1.8.46): цены поставщика у него нет — за торт не платят.
                // Ноль в денежных клетках читался как «купили за ноль», поэтому там прочерк.
                // Розничная цена и сумма в рознице остаются: их вписывают, и они настоящие.
                // Модуль «Сырьё и состав» выключен — своих изделий не бывает вовсе: торт
                // покупают, цену поставщика у него спрашивают, и прятать её нельзя
                const svoya = rawOn && svoyaStroka(l)
                return (
                  <tr key={l.key} className={cls} onClick={() => editLine(l)} title={t('Открыть строку в форме')}>
                    <td className="prh-c-chk cell-check" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" checked={checked.includes(l.key)} onChange={() => toggle(l.key)} aria-label={`${t('Отметить')}: ${l.name}`} />
                    </td>
                    <td className="num muted prh-c-n" data-label="№">{n}</td>
                    <td className="prh-c-name cell-main" title={l.name}>
                      {l.name}
                      {telefon && l.barcode && <div className="tag-cat prh-c-sub">{l.barcode}</div>}
                    </td>
                    <td className="muted prh-c-code cell-hide" data-label={t('Штрихкод')}>{l.barcode || '—'}</td>
                    <td className={'muted' + (packChanged(l) ? ' prh-changed' : '') + prostayaUpak} data-label={t('В упаковке')}>{packText(l, t)}</td>
                    {srokOn && <td className={'muted' + (l.expiryDate ? '' : ' cell-hide')} data-label={t('Срок годности')}>{l.expiryDate ? l.expiryDate.split('-').reverse().join('.') : '—'}</td>}
                    <td className="num" data-label={t('Кол-во')}><b>{qtyText(l, t)}</b></td>
                    {/* Строку вводили по доллару (1.8.37): под сомони — то, что вписали в валюте */}
                    <td className="num" data-label={t('Цена')}>
                      {svoya ? '—' : n2(num(l.base))}
                      {!svoya && l.cur === 'usd' && String(l.usd ?? '').trim() !== '' && <div className="tag-cat prh-c-usd" data-testid="prh-row-usd">${n2(num(l.usd))}</div>}
                    </td>
                    <td className={'num' + bezSkidki} data-label={t('Скидка')}>{num(l.disc) > 0 ? pct(l.disc) : '—'}</td>
                    <td className={'num' + bezSkidki} data-label={t('Цена со скидкой')}>{svoya ? '—' : n2(lineCost(l))}</td>
                    <td className={'num' + (num(l.price) !== l.price0 ? ' prh-changed' : '')} data-label={t('Розн. цена')} title={num(l.price) !== l.price0 ? `${t('Было')}: ${money(l.price0)}` : undefined}>
                      {n2(num(l.price))}
                      {/* Цена продажи в долларах (1.8.37): товар будет продаваться по доллару */}
                      {/* Цена не задана — метки «$0» не рисуем: товар останется в сомони, и строка не должна обещать обратного (1.8.39) */}
                      {l.cur === 'usd' && String(l.priceUsd ?? '').trim() !== '' && <div className="tag-cat prh-c-usd" data-testid="prh-row-price-usd">${n2(num(l.priceUsd))}</div>}
                      {/* Своя цена за 1 шт (1.5.11) — второй строкой; у долларового её не бывает */}
                      {l.cur !== 'usd' && ownPiece(l) !== null && <div className={'tag-cat' + (pieceChanged(l) ? ' prh-changed' : '')}>{n2(ownPiece(l))}/{t(l.ves ? l.unit : 'шт')}</div>}
                    </td>
                    <td className="num" data-label={t('Итого')}><b>{svoya ? '—' : n2(lineTotal(l))}</b></td>
                    <td className="num" data-label={t('Сумма в рознице')}>{n2(lineRetail(l))}</td>
                    <td className="prh-c-act cell-actions" onClick={(e) => e.stopPropagation()}>
                      <button type="button" className="btn ghost sm icon" onClick={() => removeLine(l.key)} title={t('Убрать из прихода')} aria-label={`${t('Убрать из прихода')}: ${l.name}`}>
                        <LuTrash2 size={15} />
                      </button>
                    </td>
                  </tr>
                )
              })}
              {!lines.length && (
                <tr className="prh-empty"><td colSpan="14">{t('Строк пока нет. Отсканируйте штрихкод или найдите товар по названию в форме ниже.')}</td></tr>
              )}
              {lines.length > 0 && !shown.length && (
                <tr className="prh-empty"><td colSpan="14">{t('Ничего не найдено')}</td></tr>
              )}
            </tbody>
            {lines.length > 0 && (
              <tfoot>
                {/* На телефоне итог — карточкой с подписями. Под колонкой «Цена» здесь сумма
                    накладной до скидки — в карточке она и подписана «Сумма», как в итогах справа */}
                <tr>
                  <td colSpan={srokOn ? 6 : 5}>{t('Итого')}: {s.count} {t('поз.')}</td>
                  <td className="num" data-label={t('Кол-во')}>{n2(s.packs)}</td>
                  {/* Без скидки «Сумма» равна «Итого», а «Скидка» — прочерк: на телефоне их нет */}
                  <td className={'num' + (s.discount > 0 ? '' : ' cell-hide')} data-label={t('Сумма')}>{vsyoSvoyo ? '—' : n2(s.base)}</td>
                  <td className={'num' + (s.discount > 0 ? '' : ' cell-hide')} data-label={t('Скидка')}>{s.discount > 0 ? pct(s.discountPct) : '—'}</td>
                  <td className="cell-hide"></td>
                  <td className="cell-hide"></td>
                  <td className="num" data-label={t('Итого')}>{vsyoSvoyo ? '—' : n2(s.total)}</td>
                  <td className="num" data-label={t('Сумма в рознице')}>{n2(s.retail)}</td>
                  <td className="cell-hide"></td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>

      {/* ── Итоги ──
          На телефоне, пока накладная пуста, итогов нет: тёмный блок из одних нулей (370 px)
          стоял между накладной и формой, и до «Штрихкода» приходилось листать лишний экран */}
      {(!telefon || lines.length > 0) && <aside className="prh-sum" data-tour="af.total" aria-label={t('Итоги прихода')}>
        {/* Своя накладная (1.8.47): платить некому — на месте поставщика стоит тот, кто
            изготовил. В смешанной видны оба: за купленное отвечает поставщик */}
        {!vsyoSvoyo && (
          <div className="prh-sum-sup">
            <span>{t('Поставщик')}</span>
            <b className={sup ? '' : 'none'}>{sup ? sup.name : t('Без поставщика')}</b>
          </div>
        )}
        {estSvoi && <MakerSummary madeById={st.madeById} madeByName={st.madeByName} label={t('Изготовил')} />}
        <dl>
          <div><dt>{t('Позиций')}</dt><dd>{s.count}</dd></div>
          <div><dt>{t('Кол-во')}</dt><dd>{n2(s.packs)}</dd></div>
          {/* Своя накладная (1.8.46): закупки не было — денежных строк тут нет. Остаётся
              то, что правда есть: позиции, количество и ожидаемая выручка. Наценку тоже
              убираем: считать её не от чего, закупочная цена — ноль */}
          {!vsyoSvoyo && (<>
            <div><dt>{t('Сумма')}</dt><dd>{money(s.base)}</dd></div>
            <div><dt>{t('Скидка')}</dt><dd>{pct(s.discountPct)}{s.discount > 0 ? ` · ${money(s.discount)}` : ''}</dd></div>
            <div className="prh-sum-total"><dt>{t('Итого')}</dt><dd>{money(s.total)}</dd></div>
            <div><dt>{t('Ожидаемая наценка')}</dt><dd>{pct(s.markupPct)} · {money(s.markup)}</dd></div>
          </>)}
          {/* Без денежных строк выручка — единственный итог накладной, её и выделяем */}
          <div className={vsyoSvoyo ? 'prh-sum-total' : undefined}><dt>{t('Ожидаемая выручка')}</dt><dd>{money(s.retail)}</dd></div>
        </dl>
      </aside>}

      {/* ── Форма под таблицей ── */}
      <section className="panel prh-form">
        <div className="prh-subtabs" role="tablist">
          <button type="button" role="tab" aria-selected={sub === 'add'} className={sub === 'add' ? 'active' : ''} data-tour="af.tab-add" onClick={() => setPrihod({ sub: 'add' })}>
            <LuPlus size={15} /> {editing ? t('Правка строки') : t(raw ? 'Добавить сырьё' : 'Добавить товар')}
          </button>
          <button type="button" role="tab" aria-selected={sub === 'sel'} className={sub === 'sel' ? 'active' : ''} data-tour="af.tab-sel" onClick={() => setPrihod({ sub: 'sel' })}>
            <LuListChecks size={15} /> {t('Отмеченные строки')}{checked.length ? <span className="prh-badge">{checked.length}</span> : null}
          </button>
          <button type="button" role="tab" aria-selected={sub === 'finish'} className={sub === 'finish' ? 'active' : ''} data-tour="af.tab-oplata" onClick={() => setPrihod({ sub: 'finish' })}>
            <LuCheck size={15} /> {t('Сохранить поступление')}
          </button>
        </div>

        {sub === 'add' && (
          <div className="prh-add">
            <div className="prh-av">
              <div className="prh-av-col">
                <ProductPick
                  rows
                  ids={{ code: 'prh-q', name: 'prh-name' }}
                  labels={{ code: t('Штрих-код | Код'), name: t('Наименование') }}
                  codeTour="af.scan"
                  nameTour="af.name"
                  codeRef={scanRef}
                  // На телефоне курсор сам в «Штрихкод» не ставим: открылась бы клавиатура, а
                  // страница уехала бы мимо накладной и итогов к форме
                  autoFocus={!telefon}
                  products={products}
                  code={form.code || ''}
                  name={form.q}
                  chosen={chosen}
                  // Товар выбран и поменяли одно поле — другое относится к прежнему товару:
                  // форма начинается заново, с набранным. Товар не выбран — оба поля вписаны
                  // руками (новый товар: код и название) и друг друга не трогают
                  onCode={(v) => setPrihod((x) => ({ form: retyped(x.form, chosen, 'code', v, freshForm(x)) }))}
                  onName={(v) => setPrihod((x) => ({ form: retyped(x.form, chosen, 'q', v, freshForm(x)) }))}
                  readOnly={!!editing}
                  nov={nov}
                  nameRef={nameRef}
                  onPick={choose}
                  onEnterChosen={() => setFocusQty((n) => n + 1)}
                  onUnknownCode={(barcode) => {
                    const chuzhoy = chuzhoyPoKodu(barcode)
                    if (chuzhoy) return skazatProChuzhoy(chuzhoy)
                    return can('products.create') ? startNew({ code: barcode }) : toast(tr('Товар с таким штрихкодом не найден'), 'err')
                  }}
                  onUnknownName={(name) => (can('products.create') ? startNew({ q: name }) : toast(tr('Товар не найден'), 'err'))}
                  // Ушли из поля с кодом или названием, которого в базе нет, — сразу «новый товар».
                  // Код из соседней вкладки новым товаром не становится (1.8.30)
                  onLeaveUnknown={(v) => {
                    if (v.code && chuzhoyPoKodu(v.code)) return
                    if (can('products.create')) startNew({ ...v, quiet: true })
                  }}
                  // Новый товар без штрихкода — кнопка-палочка генерирует внутренний код (1.8.7)
                  onGenerateCode={can('products.create') ? genCode : undefined}
                />
                {nov && isInternalBarcode(form.code) && (
                  <div className="tag-cat" style={{ marginTop: -2, marginBottom: 6 }}>{t('Внутренний код магазина — распечатайте этикетку')}</div>
                )}
                {/* У составного товара (1.8.10) остатка/закупки нет — эти поля не показываем */}
                {!novComposite && (<>
                <div className="prh-f" data-tour="af.qty">
                  <label className={draft && lineUnits(draft) <= 0 ? 'req' : ''}>{t('Количество')}<span className="prh-star" aria-hidden="true">*</span></label>
                  <div className="prh-ctl prh-qty">
                    <label className="prh-unit">
                      <NumberInput ref={qtyRef} integer={!(draft?.ves && !draft?.div)} value={form.qty} onChange={numField('qty')} onKeyDown={onEnter} disabled={!draft} aria-label={t('Количество')} />
                      {/* Товар не выбран — «шт»: новые товары и товары по одной штуке теперь в штуках
                          (17.11.2026, просьба владельца), «уп» тут вводило в заблуждение */}
                      <span>{draft ? t(draft.upak || (draft.ves && draft.div ? 'уп' : draft.unit)) : t('шт')}</span>
                    </label>
                    {draft?.div && (
                      <label className="prh-unit">
                        <NumberInput
                          integer={!draft.ves}
                          value={form.pieces}
                          placeholder="0"
                          onChange={numField('pieces')}
                          onKeyDown={onEnter}
                          aria-label={draft.ves ? `${t('Сверх упаковок')}, ${t(draft.unit)}` : t('Штук сверх упаковок')}
                        />
                        <span>{draft.ves ? t(draft.unit) : t('шт')}</span>
                      </label>
                    )}
                  </div>
                </div>
                {/* ── Валюта строки (1.8.37) ── */}
                {/* Переключатель стоит здесь, в форме товара, а не у кнопки «Оприходовать»:
                    валюта своя у каждой строки (решение владельца 12.12.2026). Доллар — цену
                    поставщика и цену продажи вписывают в долларах, рядом курс: в базу идут
                    сомони по нему, а товар с долларовой ценой продажи и на кассе продаётся
                    по доллару. Курс один на всю накладную — поправили, пересчитались все строки */}
                {valyutaOn && (
                <div className="prh-f" data-testid="prh-currency">
                  <label>{t('Валюта')}</label>
                  <div className="prh-ctl prh-cur">
                    <div className="prh-cur-btns">
                      {VALYUTY.map(([key, label, Icon]) => (
                        <button
                          key={key}
                          type="button"
                          className={'arr-pay-btn' + (form.cur === key ? ' active' : '')}
                          onClick={() => setCur(key)}
                          data-testid={`cur-${key}`}
                        >
                          <Icon size={15} />
                          <span>{t(label)}</span>
                        </button>
                      ))}
                    </div>
                    {vUsd && (
                      <label className="prh-unit prh-cur-rate">
                        <NumberInput value={st.rate} placeholder="9.20" onChange={(e) => setRate(e.target.value)} aria-label={t('Курс доллара')} data-testid="cur-rate" />
                        <span>{t('курс')}</span>
                      </label>
                    )}
                  </div>
                </div>
                )}
                {/* Свой товар (1.8.36): цену поставщика не спрашиваем — его себестоимость
                    считается по тем партиям сырья, которые реально снимет приход */}
                {cenaPoSyriu ? (
                  <div className="prh-f" data-testid="prh-cena-po-tk">
                    <label>{t('Цена поставщика')}</label>
                    <div className="prh-ctl">
                      <span className="prh-note prh-note-wrap">{t('считается по техкарте — по списанному сырью')}</span>
                    </div>
                  </div>
                ) : (
                <div className="prh-f">
                  <label className={draft && String(vUsd ? form.usd : form.base).trim() === '' ? 'req' : ''}>
                    {vUsd ? `${t('Цена поставщика')}, $` : t('Цена поставщика')}<span className="prh-star" aria-hidden="true">*</span>
                  </label>
                  <div className="prh-ctl">
                    {/* Накладная в долларах: вводят валюту, а в базу уходит пересчёт в сомони */}
                    {vUsd ? (
                      <NumberInput className="prh-num" value={form.usd} onChange={numField('usd')} onKeyDown={onEnter} disabled={!draft} placeholder="0" aria-label={`${t('Цена поставщика')}, $`} data-testid="prh-usd" />
                    ) : (
                      <NumberInput className="prh-num" value={form.base} onChange={numField('base')} onKeyDown={onEnter} disabled={!draft} placeholder="0" aria-label={t('Цена поставщика')} />
                    )}
                    {draft && vUsd && (kurs > 0
                      ? <span className="prh-note" data-testid="prh-v-somoni">= <b>{money(num(form.base))}</b></span>
                      : <span className="prh-note prh-need-rate">{t('Укажите курс доллара')}</span>)}
                    {/* Цена поставщика со скидкой — именно она станет закупочной на складе */}
                    {draft && <span className="prh-note">{t('включая скидку')}: <b>{money(discCost(form.base, form.disc))}</b></span>}
                  </div>
                </div>
                )}
                {/* У своего товара скидки поставщика не бывает: платить за него некому (1.8.36) */}
                {!cenaPoSyriu && (
                <div className="prh-f" data-tour="af.disc">
                  <label>{t('Скидка')}</label>
                  <div className="prh-ctl prh-disc">
                    <label className="prh-unit">
                      <NumberInput value={form.disc} onChange={(e) => setDisc(e.target.value)} onKeyDown={onEnter} placeholder="0" aria-label={t('Скидка, %')} />
                      <span>%</span>
                    </label>
                    <label className="prh-check">
                      <input type="checkbox" checked={st.discAll} onChange={(e) => toggleDiscAll(e.target.checked)} />
                      {t('На все товары')}
                    </label>
                  </div>
                </div>
                )}
                <div className="prh-f">
                  <label>{srokOn ? t('Срок годности') : t('Текущий остаток')}</label>
                  <div className="prh-ctl">
                    {srokOn && <input type="date" value={form.expiryDate} onChange={(e) => setForm({ expiryDate: e.target.value })} onKeyDown={onEnter} disabled={!draft} aria-label={t('Срок годности')} />}
                    <span className="prh-note">{srokOn ? <>{t('Текущий остаток')}: </> : null}<b>{chosen || editing ? stockText(products.find((p) => p.id === draft.productId) || {}) : '—'}</b></span>
                  </div>
                </div>
                </>)}
              </div>

              <div className="prh-av-col">
                {/* У товара из базы упаковка и категория — из карточки, менять их здесь нельзя;
                    у нового товара — задаются тут же */}
                {/* У составного товара упаковка/остаток не нужны (1.8.10) */}
                {!novComposite && (
                <div className="prh-f" data-tour="af.pack">
                  <label htmlFor={nov ? 'prh-nov-upp' : 'prh-pack'}>{podpisPack}</label>
                  <div className="prh-ctl">
                    {nov ? (
                      <>
                        <NumberInput
                          id="prh-nov-upp"
                          integer={!isVesovoy({ unit: novUnit })}
                          className="prh-num-s"
                          value={novUppEditable ? form.pack ?? '' : ''}
                          placeholder={novUppEditable && !isVesovoy({ unit: novUnit }) ? '1' : '—'}
                          disabled={!novUppEditable}
                          onChange={numField('pack')}
                          onFocus={packFocus}
                          onBlur={packBlur}
                          onKeyDown={packEnter}
                          aria-label={podpisUpak({ unit: novUnit }, t)}
                        />
                        <select
                          id="prh-nov-unit"
                          value={novUnit}
                          aria-label={t('Единица измерения')}
                          // Смена единицы — упаковка заново: у штуки её нет, у дробного она в кг,
                          // у упаковки — в штуках. Штуки сверх упаковок обнуляем
                          onChange={(e) => setForm({ novUnit: e.target.value, pack: null, pieces: '' })}
                        >
                          {EDINICY.map((x) => (
                            <option key={x.v} value={x.v}>{t(x.v) === t(x.name) ? t(x.v) : `${t(x.v)} — ${t(x.name)}`}</option>
                          ))}
                        </select>
                      </>
                    ) : (
                      <>
                        {/* Упаковку товара из базы тоже можно поменять (1.5.12): мешок муки 50 кг,
                            пачка по 24 вместо 20. Карточка получит её при проведении прихода. У
                            единицы «шт» штук внутри нет */}
                        <label className="prh-unit">
                          <NumberInput
                            id="prh-pack"
                            className={'prh-num-s' + (draft && packChanged(draft) ? ' changed' : '')}
                            integer={!draft?.ves}
                            value={packValue}
                            placeholder="—"
                            disabled={!draft || (draft.unit === 'шт' && !draft.ves && uppOf(draft) <= 1)}
                            onChange={numField('pack')}
                            onFocus={packFocus}
                            onBlur={packBlur}
                            onKeyDown={packEnter}
                            aria-label={podpisUpak({ unit: edUpak || draft?.unit }, t)}
                            title={draft?.ves ? t('Мешок, канистра: сколько в упаковке. Пусто — продаётся только на вес') : t('Штук в упаковке')}
                          />
                          <span>{draft?.ves ? t(draft.unit) : t('шт')}</span>
                        </label>
                        {draft && packChanged(draft) && (
                          <span className="prh-was">{t('Было')}: {packField(draft.upp0, draft.ves) || (draft.ves ? t('на вес') : '1')}</span>
                        )}
                      </>
                    )}
                  </div>
                </div>
                )}
                {/* Упаковку сменили у товара с ценами: за что были прежние цены (1.5.12) */}
                {draft && packAsk(draft) && (() => {
                  const ask = packAsk(draft)
                  const upL = t(draft.upak || 'уп')
                  const pack = (u) => (draft.ves ? (u > 1000 ? `${upL} ${packField(u, true).replace('.', ',')} ${t(draft.unit)}` : `1 ${t(draft.unit)}`) : `${upL} ${u} ${t('шт')}`)
                  return (
                    <div className={'prh-f prh-repack' + (draft.packScale ? '' : ' req')} data-tour="af.repack" role="radiogroup" aria-label={t('Прежние цены')}>
                      <label>{t('Прежние цены')}</label>
                      <div className="prh-ctl prh-repack-ch">
                        <label>
                          <input type="radio" name="prh-repack" checked={form.packScale === 'scale'} onChange={() => chooseScale('scale')} />
                          {t('были за')} {pack(ask.was)} — {t('пересчитать')} ×{String(kop(ask.ratio)).replace('.', ',')}
                        </label>
                        <label>
                          <input type="radio" name="prh-repack" checked={form.packScale === 'keep'} onChange={() => chooseScale('keep')} />
                          {t('уже за')} {pack(ask.now)} — {t('оставить')}
                        </label>
                      </div>
                    </div>
                  )
                })()}
                <div className="prh-f">
                  <label htmlFor={nov ? 'prh-nov-cat' : undefined}>{t('Категория')}</label>
                  <div className="prh-ctl">
                    {nov ? (
                      <>
                        <select id="prh-nov-cat" value={form.novCat || ''} onChange={(e) => setForm({ novCat: e.target.value })} aria-label={t('Категория')}>
                          <option value="">{t('— без категории —')}</option>
                          {categoryOptions(form.novCat || '', catList).map((o) => <option key={o.value} value={o.value}>{t(o.value)}</option>)}
                        </select>
                        <AddCategoryBtn dialog={dialog} toast={toast} options={categoryNames(catList)} onPicked={(name) => setForm({ novCat: name })} />
                      </>
                    ) : (
                      <input className="prh-ro" readOnly tabIndex={-1} value={draft?.category || ''} placeholder="—" aria-label={t('Категория')} />
                    )}
                  </div>
                </div>
                <div className="prh-f" data-tour="af.markup">
                  <label className={draft && String(vUsd ? form.priceUsd : form.price).trim() === '' ? 'req' : ''}>
                    {vUsd ? `${t('Розничная цена')}, $` : t('Розничная цена')}
                    {mkShown !== '' && <em className="prh-mk-tag">{mkShown}%</em>}
                  </label>
                  <div className="prh-ctl prh-price">
                    {/* Цену продажи вписали в долларах (1.8.37): товар становится долларовым —
                        касса продаёт его по доллару. Рядом в сомони — по курсу: по ним печатают
                        ценник и считают стоимость остатка. Вписали в сомони — товар обычный */}
                    {vUsd ? (
                      <NumberInput
                        className={'prh-num' + (draft && !nov && usdPriceChanged(draft) ? ' changed' : '')}
                        value={form.priceUsd}
                        onChange={(e) => setUsdRetail(e.target.value)}
                        onKeyDown={onEnter}
                        disabled={!draft}
                        aria-label={`${t('Розничная цена')}, $`}
                        data-testid="prh-price-usd"
                        title={draft && !nov && draft.priceUsd0 !== null && usdPriceChanged(draft) ? `${t('Было')}: $${n2(draft.priceUsd0)}` : undefined}
                      />
                    ) : (
                    <NumberInput
                      className={'prh-num' + (draft && !nov && num(form.price) !== form.price0 ? ' changed' : '')}
                      value={form.price}
                      onChange={(e) => setForm({ price: e.target.value, mk: null })}
                      onKeyDown={onEnter}
                      disabled={!draft}
                      aria-label={t('Розничная цена')}
                      title={draft && !nov && num(form.price) !== form.price0 ? `${t('Было')}: ${money(form.price0)}` : undefined}
                    />
                    )}
                    <label className="prh-unit prh-mk">
                      <NumberInput
                        value={form.mk ?? markupOf(cost, form.price)}
                        onChange={(e) => setMarkup(e.target.value)}
                        onBlur={() => setForm({ mk: null })}
                        onKeyDown={onEnter}
                        disabled={!draft || !(cost > 0)}
                        placeholder="—"
                        aria-label={t('Наценка, %')}
                      />
                      <span>%</span>
                    </label>
                    {/* Цена в долларах — рядом сразу сомони по курсу: по ним ценник и остаток */}
                    {draft && vUsd && (kurs > 0
                      ? (String(form.priceUsd ?? '').trim() === ''
                        ? <span className="prh-note prh-need-rate" data-testid="prh-price-pusto">{t('пусто — товар останется в сомони')}</span>
                        : <span className="prh-note" data-testid="prh-price-somoni">= <b>{money(num(form.price))}</b></span>)
                      : <span className="prh-note prh-need-rate">{t('Укажите курс доллара')}</span>)}
                    {draft && !nov && !vUsd && num(form.price) !== form.price0 && <span className="prh-was">{t('Было')}: {money(form.price0)}</span>}
                  </div>
                </div>
                {/* ── Штука долларового товара (1.8.37) ── */}
                {/* У него штука — долларовая цена / штук в упаковке, и своей цены штуки не
                    бывает: касса её не применяет. Поэтому вместо поля — расчёт в долларах */}
                {!novComposite && draft?.div && vUsd && (
                  <div className="prh-f prh-f-info" data-tour="af.piece">
                    <label>{draft.ves ? `${t('Цена за 1')} ${t(draft.unit)}, $` : `${t('Цена за 1 шт')}, $`}</label>
                    <div className="prh-ctl prh-piece">
                      <b className="prh-val" data-testid="prh-piece-usd">${n2(piecePrice({ ...draft, price: form.priceUsd }))}</b>
                      <span className="prh-note prh-note-wrap">{t('у товара по доллару своей цены штуки не бывает')}</span>
                    </div>
                  </div>
                )}
                {!novComposite && draft?.div && !vUsd && (
                  <div className="prh-f prh-f-info" data-tour="af.piece">
                    <label>{draft.ves ? `${t('Цена за 1')} ${t(draft.unit)}` : t('Цена за 1 шт')}</label>
                    {/* Слева — по расчёту (цена / штук в упаковке), справа — своя (1.5.11):
                        вписали — касса продаёт отдельные штуки по ней, пусто — по расчёту */}
                    <div className="prh-ctl prh-piece">
                      <b className={'prh-val' + (ownPiece(draft) !== null ? ' prh-val-off' : '')}>{money(piecePrice(draft))}</b>
                      <label className="prh-unit prh-piece-own">
                        <NumberInput
                          className={'prh-num' + (!nov && pieceChanged(draft) ? ' changed' : '')}
                          value={form.piece ?? ''}
                          onChange={(e) => setForm({ piece: e.target.value })}
                          onKeyDown={onEnter}
                          placeholder={t('своя')}
                          aria-label={draft.ves ? `${t('Своя цена за 1')} ${t(draft.unit)}` : t('Своя цена за 1 шт')}
                          title={draft.ves ? t('Своя цена за 1 кг: по ней касса продаёт отдельные килограммы. Пусто — по расчёту') : t('Своя цена за 1 шт: по ней касса продаёт отдельные штуки. Пусто — по расчёту')}
                        />
                        <span>{t('сомони')}</span>
                      </label>
                    </div>
                    {!nov && pieceChanged(draft) && (
                      <span className="prh-was">{t('Было')}: {draft.piece0 === null ? t('по расчёту') : money(draft.piece0)}</span>
                    )}
                  </div>
                )}
                {!novComposite && (
                  <div className="prh-f prh-f-info">
                    <label>{t('Сумма строки')}</label>
                    <b className="prh-val">{draft ? money(lineTotal(draft)) : '—'}</b>
                  </div>
                )}
              </div>
            </div>

            {/* Полная карточка нового товара прямо в приходе (1.8.17): те же поля, что в
                «Товарах» — вид, дозировка, мин. остаток, фото, аналоги. Хранятся в nov*-полях
                черновика, в карточку уходят при «Завести и добавить» (productPayload) */}
            {nov && (
              <div className="prh-nov-extras" style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
                <ProductExtras
                  value={{
                    type: form.novType || '',
                    dosage: form.novDosage || '',
                    minStock: form.novMinStock ?? '',
                    image: form.novImage || '',
                    analogIds: Array.isArray(form.novAnalogs) ? form.novAnalogs : [],
                  }}
                  set={(k, v) => setForm({ [{ type: 'novType', dosage: 'novDosage', minStock: 'novMinStock', image: 'novImage', analogIds: 'novAnalogs' }[k]]: v })}
                  products={products}
                  unit={novUnit}
                  selfId={null}
                />
              </div>
            )}

            {/* Сырьё — не для продажи (1.8.8): новый товар создаётся с флагом; существующий
                помечается сразу. Скрывает товар из кассы (ингредиенты состава) */}
            {rawOn && !raw && (nov || rawProd) && canRaw && (
              <label className="prh-raw" style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginTop: 10 }}>
                <input type="checkbox" checked={isRaw} onChange={(e) => toggleRaw(e.target.checked)} style={{ width: 16, height: 16 }} />
                <span>{t('Сырьё — не для продажи (скрыть из кассы)')}</span>
              </label>
            )}

            {/* Состав нового товара (1.8.7): задашь состав — товар делается заранее
                (1.8.45), и его же приход спишет сырьё. Модуль «Сырьё и состав» (1.8.11) */}
            {/* vseTovary, а не products: на этой вкладке в products лежат только товары для
                продажи, и сырьё — то, ради чего техкарта и нужна — в списке не нашлось бы */}
            {nov && rawOn && !raw && can('raw.recipe') && (
              <div className="prh-nov-recipe" style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
                {/* Техкарта считается на ОДНУ штуку товара, а не на упаковку: у ячейки
                    яиц (1.8.45) это «из чего делается 1 шт», а не «1 ячейка» */}
                <RecipeEditor
                  value={form.recipe || []}
                  onChange={(r) => setForm({ recipe: r })}
                  products={vseTovary}
                  selfId={null}
                  unit={edinica({ unit: novUnit })}
                  price={form.price}
                />
              </div>
            )}

            {/* Техкарта выбранного товара (1.8.36): видно сразу, из чего торт и сколько
                сырья уйдёт на набранное количество */}
            {rawOn && !raw && tovarSTehkartoy && (
              <TehkartaBlok tovar={tovarSTehkartoy} units={draft ? lineUnits(draft) : 0} products={vseTovary} toast={toast} />
            )}

            {/* Подсказки про USB-сканер и про «строку из таблицы, Enter» — для компьютера: на
                телефоне нет ни таблицы, ни Enter. Там остаётся только та, что про новый товар */}
            {(!telefon || nov) && (
              <div className="scan-hint prh-av-hint">
                <span className="ic">{nov ? <LuPackagePlus size={15} /> : <LuScanLine size={15} />}</span>
                {editing
                  ? t('Правите строку из таблицы. Enter — сохранить её.')
                  : nov
                    ? t('Нового товара нет в базе — он заведётся в «Товарах», когда нажмёте «Завести и добавить». Без штрихкода программа даст свой код.')
                    : t('USB-сканер работает как клавиатура. Незнакомый штрихкод — заведём товар прямо в этой форме')}
              </div>
            )}

            <div className="prh-add-actions prh-av-actions">
              <button type="button" className="btn ghost" onClick={clearForm}>
                <span className="ic"><LuEraser size={15} /></span> {editing ? t('Отмена') : t('Очистить форму')}
              </button>
              <button type="button" className="btn green" data-tour="af.add" onClick={commit} disabled={!draft || savingNew}>
                <span className="ic">{editing ? <LuCheck size={16} /> : nov ? <LuPackagePlus size={16} /> : <LuPlus size={16} />}</span>{' '}
                {editing ? t('Сохранить строку') : nov ? (savingNew ? t('Сохранение…') : t('Завести и добавить')) : t('Добавить')}
              </button>
              {editing && (
                <button type="button" className="btn ghost danger-text" onClick={() => { removeLine(editing.key); focusScan() }}>
                  <span className="ic"><LuTrash2 size={15} /></span> {t('Убрать строку')}
                </button>
              )}
            </div>
          </div>
        )}

        {sub === 'sel' && <SelectedPanel lines={lines} checked={checked} dialog={dialog} />}

        {sub === 'finish' && (
          <FinishPanel suppliers={suppliers} sup={sup} total={s.total} lines={lines} dialog={dialog} toast={toast} onSaved={onSaved} editLine={editLine} vsyoSvoyo={vsyoSvoyo} estSvoi={estSvoi} />
        )}
      </section>

    </div>
  )
}

// ── Техкарта товара прямо в приходе (1.8.36) ──
//
// Торт делают заранее: его приход и есть выпуск — сырьё по техкарте уходит из раздела
// «Сырьё» (1.8.43: рабочий запас, а не склад), а себестоимость считается по снятым
// партиям. Поэтому техкарту видно сразу в форме: из чего торт, сколько сырья уйдёт на
// набранное количество и хватает ли его.
//
// Считает здесь только ПОКАЗ: настоящие партии снимет сервер (или касса без связи) —
// у него и остатки свежее. Не хватит сырья — он откажется проводить приход и скажет,
// чего и сколько не хватает; здесь это видно заранее, до «Оприходовать».
//
// «Изменить» открывает ту же техкарту, что в карточке товара: поправленное уходит в
// карточку сразу — иначе пришлось бы уходить со страницы и терять набранную накладную.
function TehkartaBlok({ tovar, units, products, toast }) {
  const t = useT()
  const can = useCan()
  const [okno, setOkno] = useState(null)
  const [sohranyaem, setSohranyaem] = useState(false)

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products])
  const stroki = useMemo(() => (tovar.recipe || []).filter((r) => Number(r.units) > 0), [tovar])
  const vypusk = madeAhead(tovar)
  // Сколько сырья в работе — остаток раздела «Сырьё» (1.8.43). Именно оттуда приход торта
  // его и спишет; склад сырья стал запасом, из него переносят руками. Просроченное сервер
  // обойдёт сам: здесь показ, точные партии снимет он
  const vRabote = (id) => Math.max(0, Math.trunc(stockUnits(byId.get(id))))

  const nado = (r) => Number(r.units) * Math.max(0, Math.trunc(num(units)))
  const malo = vypusk ? stroki.filter((r) => vRabote(r.ingredientId) < nado(r)) : []

  // ── «Хватит на» (1.8.47) ──
  // Главный вопрос у прихода торта — сколько штук вообще получится из того, что лежит
  // в «Сырье». По каждой строке это остаток, делённый на расход на одну штуку, а по всей
  // техкарте — самое маленькое из них: узкое место и есть ответ
  const ed = edinica(tovar)
  const hvatitNa = (r) => (Number(r.units) > 0 ? Math.floor(vRabote(r.ingredientId) / Number(r.units)) : null)
  const hvatki = stroki.map(hvatitNa).filter((n) => n !== null)
  const hvatitVsego = hvatki.length === stroki.length && hvatki.length > 0 ? Math.min(...hvatki) : null
  // Узкое место: строка, из-за которой столько и получается. Таких может быть несколько —
  // называем одну, остальные видно в самой таблице
  const uzkoe = hvatitVsego === null ? null : stroki.find((r) => hvatitNa(r) === hvatitVsego)
  const uzkoeImya = uzkoe ? (byId.get(uzkoe.ingredientId)?.name || t('удалённый товар')) : ''

  function otkryt() {
    setOkno({
      recipe: stroki.map((r) => ({ ingredientId: r.ingredientId, units: r.units, qty: recipeQtyText(byId.get(r.ingredientId), r.units) })),
    })
  }

  async function sohranit() {
    const recipe = (okno.recipe || []).filter((r) => Number(r.units) > 0).map((r) => ({ ingredientId: r.ingredientId, units: r.units }))
    setSohranyaem(true)
    try {
      await db.update('products', tovar.id, { recipe, recipeMode: recipeModeFor(recipe) })
      setOkno(null)
      toast(`${tr('Техкарта сохранена')}: ${tovar.name}`)
    } catch (e) {
      toast(tr(e.message), 'err')
    } finally {
      setSohranyaem(false)
    }
  }

  return (
    <div className="prh-tk" data-testid="prh-tk" style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
      <div className="prh-tk-head">
        <b>{t('Техкарта')}: {tovar.name}</b>
        {can('raw.recipe') && (
          <button type="button" className="btn ghost" onClick={otkryt} data-testid="prh-tk-edit">{t('Изменить')}</button>
        )}
      </div>
      <div className="tag-cat" style={{ marginTop: 2 }}>
        {vypusk
          ? t('Сырьё спишется из «Сырья» само, когда проведёте приход. Себестоимость посчитается по снятым партиям.')
          : t('Этот товар собирается при продаже — сырьё спишется в чеке, приходом его обычно не оформляют.')}
      </div>

      {stroki.length === 0 ? (
        <div className="tk-pusto" style={{ marginTop: 6 }}>{t('Техкарта пустая — товар приходит как обычный.')}</div>
      ) : (
        /* Таблицей (1.8.47): до этого строки шли подписями «на 1: …, нужно: …, в сырье: …»
           и числа приходилось сравнивать глазами. В колонках они стоят друг под другом,
           а крайняя отвечает на главный вопрос — сколько штук получится */
        <table className="table-cards prh-tk-tab" data-testid="prh-tk-rows">
          <thead>
            <tr>
              <th>{t('Сырьё')}</th>
              <th className="num">{t('На 1')} {t(ed)}</th>
              {vypusk && <th className="num">{t('Нужно')}</th>}
              <th className="num">{t('В «Сырье»')}</th>
              {vypusk && <th className="num">{t('Хватит на')}</th>}
            </tr>
          </thead>
          <tbody>
            {stroki.map((r) => {
              const ing = byId.get(r.ingredientId)
              const est = vRabote(r.ingredientId)
              const nuzhno = nado(r)
              const nehvatka = vypusk && est < nuzhno
              const skolko = hvatitNa(r)
              return (
                <tr className={nehvatka ? 'low' : undefined} key={r.ingredientId}>
                  <td className="cell-main" data-label={t('Сырьё')}>{ing ? ing.name : t('удалённый товар')}</td>
                  <td className="num" data-label={`${t('На 1')} ${t(ed)}`}>{unitsShort(r.units, ing, t)}</td>
                  {vypusk && <td className="num" data-label={t('Нужно')}><b>{nuzhno > 0 ? unitsShort(nuzhno, ing, t) : '—'}</b></td>}
                  <td className="num" data-label={t('В «Сырье»')}>{unitsShort(est, ing, t)}</td>
                  {vypusk && (
                    <td className="num" data-label={t('Хватит на')}>
                      <b>{skolko === null ? '—' : `${skolko} ${t(ed)}`}</b>
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
          {vypusk && hvatitVsego !== null && (
            <tfoot>
              <tr className={hvatitVsego <= 0 ? 'low' : undefined}>
                <td colSpan={5} data-testid="prh-tk-hvatit">
                  <b>{t('Сырья хватит на')} {hvatitVsego} {t(ed)}</b>
                  {uzkoeImya && <span className="tag-cat"> · {t('меньше всего')}: {uzkoeImya}</span>}
                </td>
              </tr>
            </tfoot>
          )}
        </table>
      )}

      {malo.length > 0 && (
        <div className="prh-tk-malo" data-testid="prh-tk-malo">
          {t('В «Сырье» не хватает')}:{' '}
          {malo.map((r) => {
            const ing = byId.get(r.ingredientId)
            return `${ing ? ing.name : t('удалённый товар')} — ${t('нужно')} ${unitsShort(nado(r), ing, t)}, ${t('есть')} ${unitsShort(vRabote(r.ingredientId), ing, t)}`
          }).join(' · ')}
          {can('sklad.view') && <div>{t('Перенесите недостающее со склада сырья в «Сырьё».')}</div>}
        </div>
      )}

      {okno && (
        <Modal title={`${t('Техкарта')}: ${tovar.name}`} onClose={() => setOkno(null)} wide>
          <RecipeEditor
            value={okno.recipe}
            onChange={(r) => setOkno((x) => ({ ...x, recipe: r }))}
            products={products}
            selfId={tovar.id}
            unit={edinica(tovar)}
            price={tovar.price}
          />
          <div className="prh-add-actions">
            <button type="button" className="btn ghost" onClick={() => setOkno(null)}>{t('Отмена')}</button>
            <button type="button" className="btn green" onClick={sohranit} disabled={sohranyaem} data-testid="prh-tk-save">
              {sohranyaem ? t('Сохранение…') : t('Сохранить техкарту')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}

// ── Отмеченные строки: одно действие сразу на все ──
function SelectedPanel({ lines, checked, dialog }) {
  const t = useT()
  const srokOn = useModul('expiry')
  const toast = useToast()
  const [disc, setDisc] = useState('')
  const [mk, setMk] = useState('')
  const [exp, setExp] = useState('')
  const marked = lines.filter((l) => checked.includes(l.key))
  const apply = (fn, done) => {
    setPrihod((x) => ({ lines: x.lines.map((l) => (x.checked.includes(l.key) ? fn(l) : l)) }))
    toast(done)
  }

  if (!marked.length) {
    return (
      <div className="prh-sel">
        <div className="note info">{t('Отметьте строки галочками в таблице — здесь им можно разом задать скидку, наценку или срок годности, или убрать их из прихода.')}</div>
        {lines.length > 0 && (
          <button type="button" className="btn ghost" onClick={() => setPrihod({ checked: lines.map((l) => l.key) })}>
            <span className="ic"><LuListChecks size={15} /></span> {t('Отметить все строки')}
          </button>
        )}
      </div>
    )
  }

  async function removeMarked() {
    const ok = await dialog.confirm({
      title: t('Убрать отмеченные строки?'),
      message: `${t('Отмечено строк')}: ${marked.length}. ${t('Они исчезнут из этого прихода, товары в базе останутся.')}`,
      danger: true,
      confirmText: t('Убрать'),
    })
    if (!ok) return
    setPrihod((x) => ({
      lines: x.lines.filter((l) => !x.checked.includes(l.key)),
      checked: [],
      // Валюта (1.8.37) остаётся выбранной: накладную чаще вводят целиком в одной
      ...(x.checked.includes(x.form.editKey) ? { form: { ...blankForm(), cur: x.cur } } : {}),
    }))
  }

  return (
    <div className="prh-sel">
      <div className="prh-sel-head">
        <b>{t('Отмечено строк')}: {marked.length} {t('из')} {lines.length}</b>
        <button type="button" className="btn ghost sm" onClick={() => setPrihod({ checked: lines.map((l) => l.key) })}>{t('Отметить все строки')}</button>
        <button type="button" className="btn ghost sm" onClick={() => setPrihod({ checked: [] })}>{t('Снять отметки')}</button>
      </div>
      <div className="prh-sel-grid">
        <div className="prh-f">
          <label>{t('Скидка, %')}</label>
          <div className="prh-sel-row">
            <NumberInput value={disc} onChange={(e) => setDisc(e.target.value)} placeholder="0" />
            <button type="button" className="btn" disabled={String(disc).trim() === '' || num(disc) > 100} onClick={() => apply((l) => ({ ...l, disc }), t('Скидка задана отмеченным строкам'))}>{t('Задать')}</button>
          </div>
        </div>
        <div className="prh-f">
          <label>{t('Наценка, %')}</label>
          <div className="prh-sel-row">
            <NumberInput value={mk} onChange={(e) => setMk(e.target.value)} placeholder="0" />
            <button
              type="button"
              className="btn"
              disabled={String(mk).trim() === ''}
              onClick={() => apply((l) => { const p = priceFromMarkup(lineCost(l), mk); return p !== null ? { ...l, price: String(p) } : l }, t('Цена продажи пересчитана по наценке'))}
            >
              {t('Задать')}
            </button>
          </div>
        </div>
        {srokOn && <div className="prh-f">
          <label>{t('Срок годности')}</label>
          <div className="prh-sel-row">
            <input type="date" value={exp} onChange={(e) => setExp(e.target.value)} />
            <button type="button" className="btn" disabled={!exp} onClick={() => apply((l) => ({ ...l, expiryDate: exp }), t('Срок годности задан отмеченным строкам'))}>{t('Задать')}</button>
          </div>
        </div>}
      </div>
      <div className="prh-add-actions" style={{ justifyContent: 'flex-start' }}>
        <button type="button" className="btn ghost danger-text" onClick={removeMarked}>
          <span className="ic"><LuTrash2 size={15} /></span> {t('Убрать отмеченные из прихода')}
        </button>
      </div>
    </div>
  )
}

// ── Сохранить поступление: поставщик, чем заплатили, «Оприходовать» ──
function FinishPanel({ suppliers, sup, total, lines, dialog, toast, onSaved, editLine, vsyoSvoyo, estSvoi }) {
  const t = useT()
  const can = useCan()
  const st = usePrihod()
  // Валюта — модуль (1.8.28): выключен — приход уходит в сомони без пометки о курсе
  const valyutaOn = useModul('valyuta')
  const kurs = rateNum(st.rate)
  // ── Доллар в накладной (1.8.37) ──
  // Валюта у строк, а не у всей накладной: курс нужен, если хоть одну строку вводили по
  // доллару. Он же пометкой уходит на документ — суммы в нём уже пересчитаны в сомони
  const estUsdLines = valyutaOn && lines.some((l) => l.cur === 'usd')
  // Сколько из этой накладной приходится на долларовые строки (в сомони — по курсу)
  const usdTjs = useMemo(() => kop(lines.filter((l) => l.cur === 'usd').reduce((x, l) => x + lineTotal(l), 0)), [lines])
  const { method, paid, fromCash, sourceId } = st.pay
  const sources = useCashSources()
  const tills = useMemo(() => sources || [], [sources])
  // Касса по умолчанию — касса сайта (без устройства), иначе первая открытая
  useEffect(() => {
    if (tills.length && !tills.some((x) => x.shiftId === sourceId)) setPay({ sourceId: (tills.find((x) => !x.deviceId) || tills[0]).shiftId })
  }, [tills, sourceId])

  function submit() {
    if (!lines.length) return toast(tr('Добавьте хотя бы один товар'), 'err')
    for (const l of lines) {
      const problem = lineProblem(l)
      if (problem) {
        toast(`«${l.name}»: ${tr(problem)}`, 'err')
        return editLine(l)
      }
    }
    // Долларовые строки без курса: цены в сомони не посчитать — приход не проводим
    if (estUsdLines && !kurs) return toast(tr('Укажите курс доллара'), 'err')
    // Накладная из одних своих изделий (1.8.42): платить поставщику не за что — способ
    // оплаты не спрашиваем и на сервер отправляем пустым. Деньги из кассы при этом не
    // берутся и долг не заводится: сырьё уже оплачено, когда его покупали
    if (!vsyoSvoyo && !method) return toast(tr('Выберите, чем заплатили поставщику'), 'err')
    // Выбрали «другой» — имя обязательно, иначе непонятно, чей это выпуск (1.8.47)
    if (estSvoi && st.madeById === OTHER && !String(st.madeByName || '').trim()) return toast(tr('Впишите имя изготовителя'), 'err')
    const sposob = vsyoSvoyo ? '' : method
    if ((sposob === 'cash' || sposob === 'debt') && !sup) return toast(tr('Для этого способа выберите поставщика из справочника'), 'err')
    const debt = sposob === 'debt' ? Math.max(0, total - Math.max(0, Number(paid) || 0)) : 0
    const paidNow = sposob === 'debt' ? Math.min(Math.max(0, Number(paid) || 0), total) : 0
    const paidCash = sposob === 'cash' ? total : sposob === 'debt' && fromCash ? paidNow : 0
    if (paidCash > 0 && !tills.length) return toast(tr('Нет открытой смены — из кассы взять нечего.'), 'err')
    try {
      // Мгновенно: склад пополняется сразу; при ошибке сети — откат и сообщение
      // Без склада (нет права или модуль выключен) выбора нет — приход только в магазин
      const naSklad = st.kuda === 'sklad' && can('sklad.view')
      receiveArrival({
        ...(naSklad ? { place: 'sklad' } : {}),
        payMethod: sposob,
        paidCash,
        shiftId: paidCash > 0 ? sourceId || '' : '',
        supplier: sup?.name || '',
        supplierId: sup?.id || '',
        debt,
        // Доллар в накладной — пометкой на документе: в ней есть строки, введённые по
        // доллару (суммы в них уже пересчитаны в сомони по этому курсу)
        ...(estUsdLines ? { currency: 'usd', rate: kurs } : {}),
        // Кто изготовил (1.8.47): выпуск запишется на него, ему же пойдёт бонус за штуку.
        // «другой» — сотрудника нет в базе, остаётся только подпись именем
        ...(estSvoi
          ? st.madeById === OTHER
            ? { madeByName: String(st.madeByName || '').trim() }
            : st.madeById
              ? { madeById: st.madeById }
              : {}
          : {}),
        items: lines.map((l) => toItem(l, st.rate)),
      }).catch((e) => toast(e.message, 'err'))
      toast(naSklad ? tr('Приход оприходован на склад') : tr('Приход оприходован, склад пополнен'))
      resetDraft()
      onSaved?.()
    } catch (e) {
      toast(e.message, 'err')
    }
  }

  async function startOver() {
    const ok = await dialog.confirm({
      title: t('Начать приход заново?'),
      message: t('Все строки этого прихода будут убраны. Товары в базе останутся.'),
      danger: true,
      confirmText: t('Начать заново'),
    })
    if (ok) resetDraft()
  }

  return (
    <div className="prh-finish">
      <div className="prh-finish-cols">
        <div>
          {/* Своя накладная (1.8.47): поставщика тут нет — платить некому. Вместо него
              спрашиваем, кто изготовил. Есть и покупные строки — видны оба поля */}
          {!vsyoSvoyo && (
            <SupplierPick
              suppliers={suppliers}
              value={st.supplierId}
              onChange={(id) => setPrihod({ supplierId: id })}
              dialog={dialog}
              toast={toast}
              tour="af.supplier"
              canAdd={can('suppliers.edit')}
            />
          )}
          {estSvoi && (
            <MakerPick
              value={st.madeById}
              name={st.madeByName}
              onChange={(patch) => setPrihod(patch)}
              tour="af.izgotovitel"
            />
          )}
          {vsyoSvoyo ? (
            <div className="note info" data-testid="prh-svoyo" style={{ margin: '4px 0' }}>
              {t('Это свои изделия: поставщику платить не за что — спишется сырьё по техкарте.')}
            </div>
          ) : (
            <PayBlock tills={tills} total={total} canDebt={can('arrivals.debt')} tour="af.credit" />
          )}
          {/* Куда кладётся товар (1.8.0): в магазин — на продажу; на склад — в запас */}
          <KudaBlock />
        </div>
        <div className="prh-finish-total">
          {/* ── Своя накладная — без денег (1.8.46, просьба владельца) ──
              За свои изделия поставщику не платят, и сумма тут всегда ноль. «К оплате
              поставщику 0 сомони» читалось как ошибка, поэтому у такой накладной денег
              не показываем вовсе: остаётся кнопка «Оприходовать». Хватит одной покупной
              строки — сумма возвращается, за неё деньги отдают */}
          {!vsyoSvoyo && (<>
            <span>{t('К оплате поставщику')}</span>
            <b>{money(total)}</b>
            {/* Строки по доллару: рядом — сколько из этой суммы в валюте (платим-то в ней) */}
            {estUsdLines && kurs > 0 && (
              <span className="prh-note" data-testid="prh-total-usd">{t('по доллару')}: ${n2(tjsToUsd(usdTjs, st.rate))} · {t('курс')} {n2(kurs)}</span>
            )}
          </>)}
          {st.kuda === 'sklad' && can('sklad.view') && (
            <span className="badge low" data-testid="prh-na-sklad" style={{ alignSelf: 'flex-start' }}>
              {st.rejim === 'syrio' ? t('Сырьё — на склад сырья') : t('Товар — на склад')}
            </span>
          )}
          {!vsyoSvoyo && <small>{lines.length} {t('поз.')}{sup ? ` · ${sup.name}` : ''}</small>}
          <button type="button" className="btn green big" data-tour="af.submit" disabled={!lines.length} onClick={submit}>
            <span className="ic"><LuCheck size={18} /></span> {t('Оприходовать')}
          </button>
          {lines.length > 0 && (
            <button type="button" className="btn ghost sm" onClick={startOver}>
              <span className="ic"><LuRotateCcw size={14} /></span> {t('Начать заново')}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

// ── Куда: магазин или склад (1.8.0) ──
// Склад — отдельный запас: продажи берут товар только из магазина. Приход на склад
// пополняет склад, в магазин товар потом переносят («Склад → В магазин» или
// «Свой склад» слева). Без права на склад выбора нет — приход идёт в магазин.
//
// В сырьевой накладной (1.8.43) те же две кнопки названы по-своему: «В сырьё» — сразу
// в работу, оттуда его берёт приход торта (так стоит по умолчанию), «На склад сырья» —
// в запас, откуда переносят руками, когда в работе кончилось
export function KudaBlock() {
  const can = useCan()
  const st = usePrihod()
  if (!can('sklad.view')) return null
  const syrio = st.rejim === 'syrio'
  const KNOPKI = syrio
    ? [
        ['shop', tr('В сырьё'), LuWheat],
        ['sklad', tr('На склад сырья'), LuWarehouse],
      ]
    : [
        ['shop', tr('В магазин'), LuStore],
        ['sklad', tr('На склад'), LuWarehouse],
      ]
  return (
    <div style={{ margin: '10px 0 4px' }} data-tour="af.kuda" data-testid="prh-kuda">
      <label style={{ display: 'block', fontSize: 13, color: 'var(--muted)', marginBottom: 6 }}>{tr('Куда')}</label>
      <div className="arr-pay" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
        {KNOPKI.map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            data-kuda={key}
            className={'arr-pay-btn' + ((st.kuda || 'shop') === key ? ' active' : '')}
            onClick={() => setPrihod({ kuda: key })}
          >
            <Icon size={16} />
            <span>{label}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

// ── Чем заплатили поставщику ──
// Четыре кнопки: из кассы (деньги уходят из ящика открытой смены — записывается
// оплата поставщику и попадает в Z-отчёт), наличными мимо кассы, картой, в долг
// (с полем «оплачено сейчас»; оплаченную часть тоже можно взять из ящика)
function PayBlock({ tills, total, canDebt, tour }) {
  const st = usePrihod()
  const { method, paid, fromCash, sourceId } = st.pay
  const debt = Math.max(0, total - Math.max(0, Number(paid) || 0))
  const KNOPKI = [
    ['cash', tr('Из кассы'), LuCalculator],
    ['own', tr('Наличными'), LuBanknote],
    ['card', tr('Картой'), LuCreditCard],
    ...(canDebt ? [['debt', tr('В долг'), LuClock]] : []),
  ]
  const nuzhenYashik = method === 'cash' || (method === 'debt' && fromCash)
  return (
    <div data-tour={tour} style={{ margin: '4px 0 4px' }}>
      <label style={{ display: 'block', fontSize: 13, color: 'var(--muted)', marginBottom: 6 }}>{tr('Чем заплатили')}</label>
      <div className="arr-pay">
        {KNOPKI.map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            className={'arr-pay-btn' + (method === key ? ' active' : '')}
            disabled={key === 'cash' && !tills.length}
            title={key === 'cash' && !tills.length ? tr('Нет открытой смены — из кассы взять нечего.') : undefined}
            onClick={() => setPay({ method: key })}
          >
            <Icon size={16} />
            <span>{label}</span>
          </button>
        ))}
      </div>
      {!method && <div className="arr-pay-hint">{tr('Выберите, чем заплатили поставщику')}</div>}
      {method === 'debt' && (
        <div className="prh-debt-row">
          <div className="field" style={{ maxWidth: 220, marginBottom: 0 }}>
            <label>{tr('Оплачено сейчас (сомони)')}</label>
            <NumberInput value={paid} placeholder="0" onChange={(e) => setPay({ paid: e.target.value })} />
          </div>
          <div className="total-row" style={{ flex: 1, margin: '0 0 6px' }}>
            <span>{tr('В долг поставщику')}</span>
            <span style={{ color: 'var(--danger)' }}>{money(debt)}</span>
          </div>
        </div>
      )}
      {method === 'debt' && Number(paid) > 0 && (
        <label className="prh-check-row" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, marginTop: 8 }}>
          <input type="checkbox" checked={fromCash} disabled={!tills.length} onChange={(e) => setPay({ fromCash: e.target.checked })} style={{ width: 16, height: 16 }} />
          {tr('оплаченное — из кассы')}
          {!tills.length && <span className="tag-cat">{tr('Нет открытой смены — из кассы взять нечего.')}</span>}
        </label>
      )}
      {nuzhenYashik && tills.length > 1 && (
        <div className="field" style={{ maxWidth: 320, marginTop: 8, marginBottom: 0 }}>
          <label>{tr('Из какой кассы')}</label>
          <select value={sourceId} onChange={(e) => setPay({ sourceId: e.target.value })}>
            {tills.map((x) => <option key={x.shiftId} value={x.shiftId}>{x.label || sourceName(x, tr)}</option>)}
          </select>
        </div>
      )}
    </div>
  )
}

