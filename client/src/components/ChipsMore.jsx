import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { LuChevronDown, LuChevronUp } from 'react-icons/lu'
import { useT } from '../lib/i18n'

// ── Ряд кнопок-фильтров, которых бывает много (категории) ──
// На телефоне (17.11.2026, просьба владельца: ничего не листается вбок, кнопки — в несколько
// рядов) ряд показывает не больше двух строк, а остальное — по кнопке «Ещё» (index.css,
// .chips-more). На компьютере это обычный ряд .chips. Кнопка «Ещё» появляется, только если
// что-то действительно не поместилось; раскрытый ряд сворачивается той же кнопкой — и сам,
// когда выбрали кнопку из ряда: иначе раскрытая полоса закрывала бы полэкрана. Выбранная
// кнопка в свёрнутом ряду встаёт первой (index.css), поэтому выбор всегда виден
export default function ChipsMore({ className = '', children, ...rest }) {
  const t = useT()
  const ref = useRef(null)
  const [open, setOpen] = useState(false)
  const [over, setOver] = useState(false)
  // ── Когда перемерять ряд ──
  // Перемерять его после КАЖДОЙ отрисовки нельзя: чтение высоты заставляет браузер
  // пересчитать разметку страницы здесь же, не дожидаясь удобного момента, а ряд этот
  // стоит на экранах со списками в тысячи строк. Каждая буква, набранная в поиске,
  // платила за такой пересчёт — и за нового наблюдателя взамен прежнего (1.8.35).
  //
  // Мерить надо, когда кнопок стало больше или меньше и когда ряд раскрыли или свернули:
  // высота ряда ограничена двумя строками и сама по себе об этом не скажет. Ширина —
  // забота наблюдателя: окно сузили, кнопки перенеслись.
  const mereno = useRef({ n: -1, open: null })
  const ro = useRef(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const check = () => {
      const tesno = el.scrollHeight > el.clientHeight + 2
      setOver((bylo) => (bylo === tesno ? bylo : tesno))
    }
    if (!ro.current && typeof ResizeObserver === 'function') {
      ro.current = new ResizeObserver(check)
      ro.current.observe(el)
    }
    if (mereno.current.n === el.childElementCount && mereno.current.open === open) return
    mereno.current = { n: el.childElementCount, open }
    check()
  })
  useEffect(() => () => {
    ro.current?.disconnect()
    ro.current = null
  }, [])
  return (
    <>
      <div
        ref={ref}
        className={'chips chips-more' + (open ? ' open' : '') + (className ? ' ' + className : '')}
        {...rest}
        onClick={(e) => {
          rest.onClick?.(e)
          if (open && e.target.closest?.('.chip')) setOpen(false)
        }}
      >
        {children}
      </div>
      {(over || open) && (
        <button type="button" className="chips-more-btn" onClick={() => setOpen((v) => !v)} aria-expanded={open} data-testid="chips-more">
          {open ? <LuChevronUp size={15} /> : <LuChevronDown size={15} />} {open ? t('Свернуть') : t('Ещё')}
        </button>
      )}
    </>
  )
}
