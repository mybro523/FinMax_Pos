import { useCallback, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { Link } from 'react-router-dom'
import { LuLogOut, LuMoon, LuSun, LuPower, LuLock, LuInfo, LuMaximize, LuMinimize } from 'react-icons/lu'
import Layout, { NAV, allowedNav, navShown } from '../components/Layout'
import { useToast } from '../components/ui'
import { useCollection, useCollectionIf } from '../db/store'
import { useAuth, logout } from '../db/auth'
import { expiringProducts } from '../lib/expiry'
import { moduleOn } from '../lib/moduli'
import { useLang, useT } from '../lib/i18n'
import { customerLabels, showCustomer } from '../lib/customerScreen'
import { useTheme, toggleTheme } from '../lib/theme'
import { isDesktop } from '../lib/desktop'
import { fitHub, resetHubMeasure } from '../lib/hubFont'
import { useShrift } from '../lib/shrift'
import { canFullscreen, toggleFullscreen, useFullscreen } from '../lib/fullscreen'
import { useCloseApp } from '../components/WindowButtons'

// ── Главный экран ──
// Открывается после входа вместо бокового меню: плитки с объёмными картинками одной
// сплошной сеткой, как на кассовом аппарате. Сетка одна на любом экране, кроме
// телефона: 6 колонок × 4 ряда, без прокрутки — плитки растягиваются под экран (см.
// index.css). Порядок разделов — как попросил владелец (NAV в Layout.jsx). Касса —
// главное действие: золотая и вдвое шире остальных. Раздел, на который у сотрудника нет
// права, остаётся на месте, но серый: человек видит, что такой раздел есть, и понимает,
// что его открывает владелец. Кассир (роль «Кассир») этого экрана не видит вовсе —
// после входа у него сразу касса (App.jsx).
//
// Кто вошёл, видно в полосе внизу окна (она одна на весь проект). Тема, выход и — в
// программе для Windows — «Закрыть программу» стоят в правом верхнем углу шапки,
// рядом с «О компании»: у кассы часто нет мыши с крестиком под рукой. На телефоне
// у этих кнопок остаются значки, подпись — во всплывающей подсказке. На сайте первой стоит
// «Во весь экран» (17.11.2026): без вкладок и адресной строки браузера меню — точь-в-точь
// как в программе (lib/fullscreen.js).
//
// Надписи на плитках (31.10): как можно крупнее, слово целиком, у всех плиток один размер,
// растут вместе с экраном; «КАССА» — в полтора раза крупнее. Размер считает lib/hubFont.js
// до того, как окно нарисуется, и заново — при смене размера окна, языка, цифр в углу и
// после загрузки шрифта.
function useHubFont(ref, key) {
  useLayoutEffect(() => {
    const grid = ref.current
    if (!grid) return undefined
    let alive = true
    const run = () => {
      if (!alive) return
      try {
        fitHub(grid)
      } catch {
        // расчёт не удался — остаются запасные размеры из CSS, меню работает
      }
    }
    run()
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(run) : null
    ro?.observe(grid)
    const fonts = document.fonts
    const onFonts = () => {
      resetHubMeasure()
      run()
    }
    fonts?.addEventListener?.('loadingdone', onFonts)
    fonts?.ready?.then(onFonts, () => {})
    return () => {
      alive = false
      ro?.disconnect()
      fonts?.removeEventListener?.('loadingdone', onFonts)
    }
  }, [ref, key])
}

// Телефон (до 600 px, как в index.css): сетка там в две колонки, и раскладку плиток по рядам
// считает Home (см. phoneWide ниже). Узкий экран (до 900 px, планшет стоя): шестая колонка
// там не нужна — плитки стали бы слишком узкими, а по высоте места хватает
const UZKO = '(max-width: 600px)'
const TESNO = '(max-width: 900px)'
function useMedia(q) {
  const podpiska = useCallback(
    (cb) => {
      if (typeof window.matchMedia !== 'function') return () => {}
      const mq = window.matchMedia(q)
      mq.addEventListener('change', cb)
      return () => mq.removeEventListener('change', cb)
    },
    [q],
  )
  const seychas = useCallback(() => typeof window.matchMedia === 'function' && window.matchMedia(q).matches, [q])
  return useSyncExternalStore(podpiska, seychas, () => false)
}

export default function Home() {
  const user = useAuth()
  const t = useT()
  const toast = useToast()
  const uzko = useMedia(UZKO)
  const tesno = useMedia(TESNO)
  // Закрыть программу — с тем же вопросом, что и кнопка в полосе внизу
  const closeApp = useCloseApp()
  const theme = useTheme()
  // Модуль «Отложенные штрихкоды» выключен — список не запрашиваем (сервер ответил бы отказом)
  const deferred = useCollectionIf('deferred', moduleOn(user, 'deferred'))
  const products = useCollection('products')
  // Разделы выключенных модулей магазина (lib/moduli.js) в меню не стоят вовсе: плитки
  // сдвигаются, рядов становится меньше — без пустых мест. Значок «истекает» — только
  // когда модуль «Срок годности» включён
  const shown = NAV.filter((n) => navShown(user, n))
  const expiring = moduleOn(user, 'expiry') ? expiringProducts(products).length : 0
  const deferredN = moduleOn(user, 'deferred') ? deferred.length : 0
  // Клеток: касса — две, остальные по одной
  const cells = shown.reduce((s, n) => s + (n.main ? 2 : 1), 0)
  // ── Сколько плиток в ряду (1.8.31) ──
  // Обычно 5 — так меню выглядит с самого начала. Но меню не должно расти в высоту: чем
  // больше рядов, тем ниже плитки и мельче надписи, а на невысоком экране меню ещё и
  // листается. Разделов стало больше (с 1.8.30 их 25, то есть 26 клеток), и пятью
  // колонками вышло бы шесть рядов. Поэтому, когда рядов стало бы больше RYADOV,
  // в ряд ставим шесть плиток: меню снова в пять рядов, а плитки выше
  const RYADOV = 5
  const cols = !tesno && Math.ceil(cells / 5) > RYADOV ? 6 : 5
  const rows = Math.max(1, Math.ceil(cells / cols))
  // Последний неполный ряд (часть модулей выключена) растягивается на всю ширину — без
  // пустых клеток в углу: колонки ряда делятся между его плитками, лишняя — последним.
  // На телефоне (2 колонки) одинокая последняя плитка — во всю ширину
  const spans = (() => {
    const out = new Map()
    const rem = cells % cols
    if (rem) {
      const last = []
      let left = rem
      for (let i = shown.length - 1; i >= 0 && left > 0; i--) {
        left -= shown[i].main ? 2 : 1
        last.unshift(shown[i])
      }
      if (left === 0 && !last.some((n) => n.main)) {
        const base = Math.floor(cols / last.length)
        const extra = cols % last.length
        last.forEach((n, i) => out.set(n.to, base + (i >= last.length - extra ? 1 : 0)))
      }
    }
    return out
  })()
  // Телефон (две колонки): плитки идут строго по порядку меню, как на компьютере, и без пустых
  // клеток. Касса — во всю ширину; плитка перед ней, которой не досталось пары («Панель
  // управления»), — тоже во всю ширину (wide: так её и не меряет lib/hubFont.js — размер
  // надписей считается по обычной плитке). Раньше справа от неё вставала «Смена кассы»
  // (grid-auto-flow: dense) — выше кассы и не в том порядке, в каком плитки идут для Tab и
  // экранного диктора. Последняя одинокая плитка — во всю ширину (fill2)
  const phoneWide = new Set()
  let phoneFill = null
  if (uzko) {
    let col = 0
    shown.forEach((n, i) => {
      if (n.main) {
        if (col === 1) phoneWide.add(shown[i - 1].to)
        col = 0
      } else col = 1 - col
    })
    if (col === 1) phoneFill = shown[shown.length - 1].to
  } else if (cells % 2 === 1) phoneFill = shown[shown.length - 1]?.to
  // Серая плитка (раздел закрыт для этой роли) на телефоне: подсказка в title на сенсорном
  // экране не показывается, и нажатие выглядело бы так, будто ничего не произошло. Вид — как у
  // отказа (не галочка «готово»): раздел не открылся
  const closedTap = uzko ? () => toast(t('Доступно по решению владельца'), 'err') : undefined

  const temaText = theme === 'dark' ? t('Светлая тема') : t('Тёмная тема')
  // «Во весь экран» — только на сайте (программа и так на весь экран), не на телефоне (index.css)
  // и не в браузере, который уже на весь экран сам (F11): из него страница выйти не может
  const full = useFullscreen()
  const fsShown = !isDesktop && full !== 'browser' && canFullscreen()
  const fsText = full === 'page' ? t('Обычный экран') : t('Во весь экран')

  const gridRef = useRef(null)
  // Размер надписей меню из «Настройки → Шрифт» (1.7.7) — пересчёт и при его смене
  const menuShrift = useShrift().menu
  useHubFont(gridRef, shown.map((n) => t(n.label)).join('|') + '#' + deferredN + '#' + expiring + '#' + menuShrift + '#' + rows + '#' + cols + '#' + uzko)

  // Экран покупателя (программа для Windows): после входа, при входе в другой магазин и
  // при смене языка — название магазина и «Добро пожаловать». Корзину покажет касса
  const lang = useLang()
  const shop = user?.pharmacy?.name || ''
  useEffect(() => {
    showCustomer({ mode: 'idle', lang, shop, labels: customerLabels(t) })
  }, [lang, shop, t])

  // ── Код главных разделов — заранее, пока человек смотрит на главный экран ──
  // Первое открытие кассы, товаров или панели иначе ждёт загрузки своего кода — на
  // слабом компьютере (часто это Windows 7) это заметная пауза. Грузим по одному, когда
  // окно свободно, и только разделы, которые этому сотруднику открыты. Только в программе:
  // код у неё на диске, а сайт с телефона тратил бы на это трафик
  const role = user?.role
  useEffect(() => {
    if (!isDesktop) return undefined
    const open = (to) => {
      const n = NAV.find((x) => x.to === to)
      return !!n && allowedNav(user, n)
    }
    const jobs = []
    if (open('/pos')) jobs.push(() => import('./Pos'))
    if (open('/products')) jobs.push(() => import('./Products'))
    if (open('/dashboard')) jobs.push(() => import('./Dashboard'), () => import('../components/DashboardCharts'))
    let stopped = false
    let at = 0
    const idle = (fn) => (typeof window.requestIdleCallback === 'function' ? window.requestIdleCallback(fn, { timeout: 4000 }) : setTimeout(fn, 400))
    const next = () => {
      if (stopped || at >= jobs.length) return
      jobs[at++]().catch(() => {}).finally(() => idle(next))
    }
    const start = setTimeout(() => idle(next), 1500)
    return () => {
      stopped = true
      clearTimeout(start)
    }
    // Права меняются вместе с ролью — по ней и перезапускаем
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role])

  return (
    <Layout
      hub
      title={t('Главное меню')}
      subtitle={user?.pharmacy?.name || ''}
      actions={
        <div className="hub-acts">
          {fsShown && (
            <button type="button" className="btn ghost hub-fs" onClick={toggleFullscreen} data-testid="hub-fullscreen" title={fsText} aria-label={fsText}>
              <span className="ic">{full === 'page' ? <LuMinimize size={16} /> : <LuMaximize size={16} />}</span> <span className="btn-text">{fsText}</span>
            </button>
          )}
          <Link to="/about" className="btn ghost" data-tour="hub.about" title={t('О компании')} aria-label={t('О компании')}>
            <span className="ic"><LuInfo size={16} /></span> <span className="btn-text">{t('О компании')}</span>
          </Link>
          <button type="button" className="btn ghost" onClick={toggleTheme} data-tour="hub.theme" title={temaText} aria-label={temaText}>
            <span className="ic">{theme === 'dark' ? <LuSun size={16} /> : <LuMoon size={16} />}</span> <span className="btn-text">{temaText}</span>
          </button>
          <button type="button" className="btn ghost" onClick={logout} data-tour="hub.logout" title={t('Выйти')} aria-label={t('Выйти')}>
            <span className="ic"><LuLogOut size={16} /></span> <span className="btn-text">{t('Выйти')}</span>
          </button>
          {isDesktop && (
            <button type="button" className="btn ghost" onClick={closeApp} data-tour="hub.quit" title={t('Закрыть программу')} aria-label={t('Закрыть программу')}>
              <span className="ic"><LuPower size={16} /></span> <span className="btn-text">{t('Закрыть программу')}</span>
            </button>
          )}
        </div>
      }
    >
      <div className="hub" data-tour="sidebar">
        <div className="hub-grid" ref={gridRef} style={{ '--hub-rows': rows, '--hub-cols': cols }}>
          {shown.map((n) => {
                const ok = allowedNav(user, n)
                const badge = n.badge && deferredN > 0 ? deferredN : n.expiryBadge && expiring > 0 ? expiring : 0
                const tileStyle = spans.has(n.to) ? { '--span': spans.get(n.to) } : undefined
                const cls = 'hub-tile' + (n.main ? ' gold wide' : phoneWide.has(n.to) ? ' wide' : '') + (ok ? '' : ' off') + (spans.has(n.to) ? ' stretch' : '') + (phoneFill === n.to ? ' fill2' : '')
                const inner = (
                  <>
                    {/* Цифра в углу — внутри надписи, справа: текст её обтекает и под неё не
                        заходит (размеры значка тоже из lib/hubFont.js) */}
                    <span className="hub-name">
                      {badge > 0 && <span className={'hub-badge' + (n.expiryBadge ? ' warn' : '')}>{badge}</span>}
                      <span className="hub-label">{t(n.label)}</span>
                    </span>
                    {/* Объёмная картинка раздела (Icons8 «3D Fluency», 100 px — размер бесплатной
                        лицензии, ссылка на Icons8 стоит внизу «О компании»): раздел узнаётся по
                        картинке, а не по надписи */}
                    {n.noPic ? (
                      <n.Icon className="hub-pic hub-pic-ic" aria-hidden="true" />
                    ) : (
                      <img className="hub-pic" src={`/menu/${n.to.slice(1)}.png`} alt="" width="100" height="100" loading="lazy" draggable="false" />
                    )}
                    {!ok && <span className="hub-lock" aria-hidden="true"><LuLock size={14} /></span>}
                  </>
                )
                return ok ? (
                  <Link key={n.to} to={n.to} className={cls} style={tileStyle} data-tour={'nav:' + n.to}>
                    {inner}
                  </Link>
                ) : (
                  <div
                    key={n.to}
                    className={cls}
                    style={tileStyle}
                    data-tour={'nav:' + n.to}
                    title={t('Доступно по решению владельца')}
                    aria-disabled="true"
                    onClick={closedTap}
                  >
                    {inner}
                  </div>
                )
          })}
        </div>
      </div>
    </Layout>
  )
}
