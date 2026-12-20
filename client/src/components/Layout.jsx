import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  LuLayoutDashboard, LuShoppingCart, LuPill, LuPackagePlus,
  LuClipboardList, LuReceipt, LuTrendingUp, LuSettings, LuClock, LuTag, LuCalculator,
  LuUsers, LuCalendarClock, LuUndo2, LuTrash2, LuClipboardCheck, LuTriangleAlert,
  LuGraduationCap, LuHandCoins, LuTruck, LuShieldCheck, LuChartColumn, LuScale, LuCoins, LuInfo, LuWarehouse,
  LuWheat, LuBoxes,
} from 'react-icons/lu'
import { useAuth, leavePharmacy } from '../db/auth'
import { can, kassaFirst } from '../lib/permissions'
import { moduleOn, routeOn } from '../lib/moduli'
import { useT } from '../lib/i18n'
import { isDesktop } from '../lib/desktop'
import AppFoot from './AppFoot'
import OfflineBar from './OfflineBar'
import LicenceBanner from './LicenceBanner'
import { BrandWord } from './ui'
import emblem from '../assets/brand/emblem-64.png'

// ── Разделы программы ──
// Бокового меню больше нет: после входа открывается главный экран с плитками
// (pages/Home.jsx), а раздел занимает весь экран. Список здесь один на всех:
// по нему строятся плитки, маршруты, туры, обучение и окно «Меню» кассира.
//
// perm — право, без которого раздел закрыт (плитка серая, адрес уводит на главный
// экран). also — второе право, нужное вместе с первым («Склад сырья» — и склад, и
// сырьё). main — главное действие, золотая плитка.
// Порядок — как попросил владелец магазина (1.5.5), слева направо и сверху вниз: сетка
// меню — 6 колонок × 4 ряда, касса занимает две клетки, и 23 раздела встают в неё ровно.
// 1.8.0: добавился «Склад» — сетка 5 × 5 (24 раздела, касса — две клетки), тоже ровно.
// 1.8.43: добавился «Склад сырья» — 26 разделов, 27 клеток; по шесть в ряд это те же
// пять рядов (Home.jsx сам считает колонки и растягивает последний неполный ряд).
// noPic — у раздела нет объёмной картинки Icons8: на плитке его значок
export const NAV = [
  { to: '/dashboard', label: 'Панель управления', Icon: LuLayoutDashboard, perm: 'dashboard.view' },
  { to: '/pos', label: 'Касса', Icon: LuShoppingCart, perm: 'pos.sell', main: true },
  { to: '/shift', label: 'Смена кассы', Icon: LuCalculator, perm: 'shift.view' },
  { to: '/debts', label: 'Долги клиентов', Icon: LuReceipt, perm: 'debts.view' },
  { to: '/discounts', label: 'История скидок', Icon: LuTag, perm: 'discounts.view' },
  { to: '/deferred', label: 'Отложенные штрихкоды', Icon: LuClock, perm: 'deferred.view', badge: true },
  { to: '/sales-report', label: 'Отчёт продажи', Icon: LuChartColumn, perm: 'reports.view' },
  { to: '/arrivals', label: 'Приход товара', Icon: LuPackagePlus, perm: 'arrivals.view' },
  { to: '/products', label: 'Товары', Icon: LuPill, perm: 'products.view' },
  // Сырьё (1.8.30) — свой раздел рядом с «Товарами»: тот же экран, отбор «не для продажи».
  // Живёт под модулем «Сырьё и состав» (lib/moduli.js): выключен — плитки и адреса нет
  { to: '/syrio', label: 'Сырьё', Icon: LuWheat, perm: 'raw.view', noPic: true },
  { to: '/sklad', label: 'Склад', Icon: LuWarehouse, perm: 'sklad.view', noPic: true },
  // Склад сырья (1.8.43) — рядом со «Складом»: тот же экран, отбор «не для продажи».
  // Живёт сразу под двумя модулями — «Склад» и «Сырьё и состав» (lib/moduli.js).
  // Значок — коробки, а не колос: колос уже у «Сырья», и две одинаковые плитки
  // подряд в меню не различить
  { to: '/sklad-syrio', label: 'Склад сырья', Icon: LuBoxes, perm: 'sklad.view', also: 'raw.view', noPic: true },
  { to: '/returns', label: 'Возврат товара', Icon: LuUndo2, perm: 'returns.view' },
  { to: '/writeoffs', label: 'Списание', Icon: LuTrash2, perm: 'writeoffs.view' },
  { to: '/expiry', label: 'Срок годности', Icon: LuCalendarClock, perm: 'expiry.view', expiryBadge: true },
  { to: '/inventory', label: 'Инвентаризация', Icon: LuClipboardCheck, perm: 'inventory.view' },
  { to: '/orders', label: 'Авто-заявка', Icon: LuClipboardList, perm: 'orders.view' },
  { to: '/suppliers', label: 'Поставщики', Icon: LuTruck, perm: 'suppliers.view' },
  { to: '/supplier-report', label: 'Отчёт поставщиков', Icon: LuScale, perm: 'suppliers.view' },
  { to: '/incomes', label: 'Доходы', Icon: LuCoins, perm: 'incomes.view' },
  { to: '/expenses', label: 'Расходы', Icon: LuHandCoins, perm: 'expenses.view' },
  // На плитке — коротко (1.7.7, просьба владельца); внутри раздела — «Отчёт о прибылях и убытках»
  { to: '/reports', label: 'Отчёт ОПУ', Icon: LuTrendingUp, perm: 'reports.opu' },
  { to: '/employees', label: 'Сотрудники', Icon: LuUsers, perm: 'team.view' },
  { to: '/roles', label: 'Роли и права', Icon: LuShieldCheck, perm: 'roles.view' },
  // Обучение — не рабочий раздел: в него заходят, когда забыли, как что-то делается
  { to: '/obuchenie', label: 'Обучение', Icon: LuGraduationCap, help: true },
  { to: '/settings', label: 'Настройки', Icon: LuSettings },
]

// Есть ли раздел у магазина вообще: раздел выключенного модуля (lib/moduli.js) не
// показывается нигде — ни плиткой, ни серым, ни в «Меню» кассира
export const navShown = (user, n) => routeOn(user, n.to)
// Открыт ли раздел этому сотруднику
export const allowedNav = (user, n) => navShown(user, n) && (!n.perm || can(user, n.perm)) && (!n.also || can(user, n.also))

// Значок раздела, которого нет в меню (у остальных — значок их плитки)
const EXTRA_ICONS = { '/about': LuInfo }

// hub — это сам главный экран: у него одного есть шапка с именем системы.
// fill — раздел сам занимает всю высоту окна и листается внутри себя (касса
// на широком экране). Остальные разделы растут вниз и листаются страницей.
// title — название раздела: с 1.7.2 оно снова видно вверху страницы, крупно и со значком
// плитки меню, чтобы человек знал, куда зашёл (в кассе — нет: её и так видно, а место
// вверху нужно корзине). subtitle в разделах не пишется. actions — кнопки раздела, справа
// в той же строке; note — сводка раздела под названием («Общая задолженность: …»)
// noTitle — раздел без названия вверху (1.7.7: «Приход товара» — по просьбе владельца); кнопки остаются
export default function Layout({ title, subtitle, note, actions, fill, hub, noTitle = false, children }) {
  const user = useAuth()
  const t = useT()
  const location = useLocation()
  const navigate = useNavigate()
  // Владелец сервиса смотрит этот магазин от имени его владельца. Показываем крупно
  // и постоянно: перепутать чужой магазин со своим — самая дорогая из возможных
  // ошибок поддержки.
  const support = user?.impersonatedBy

  // ── Тур просит показать меню ──
  // Меню теперь — главный экран. Шаги общего тура сами ведут на него (у них
  // указан адрес), а старый запрос «открой меню» на всякий случай ведёт туда же.
  // У кассира главного экрана нет — его шаги тура пропускаются (lib/tury.js)
  const kassir = kassaFirst(user)
  useEffect(() => {
    const onMenu = (e) => {
      if (e.detail && !kassir && location.pathname !== '/') navigate('/')
    }
    window.addEventListener('tur:menu', onMenu)
    return () => window.removeEventListener('tur:menu', onMenu)
  }, [location.pathname, navigate, kassir])

  // Тур по разделу есть у каждого пункта меню, кроме самого «Обучения»:
  // что у каждого пункта есть урок, стережёт отдельная проверка
  // Обучение выключено у магазина (модуль «Обучение») — и кнопки «?» нет
  const hasTour = moduleOn(user, 'obuchenie') && NAV.some((n) => n.to === location.pathname && !n.help)
  const PageIcon = NAV.find((n) => n.to === location.pathname)?.Icon || EXTRA_ICONS[location.pathname] || null

  return (
    <div className={'app' + (hub ? ' app-hub' : '')}>
      <div className={'main' + (fill ? ' main-fill' : '')}>
        {support && (
          <div className="conn-banner support">
            <span className="ic"><LuTriangleAlert size={15} /></span>
            {t('Вы смотрите чужой магазин от имени владельца')} — {user?.pharmacy?.name || user?.name}
            <button className="back" onClick={() => leavePharmacy()}>{t('вернуться к себе')}</button>
          </div>
        )}
        {/* Нет связи и чеки, проданные без неё (сайт): components/OfflineBar.jsx. В программе
            для Windows полосы нет: касса там работает и без интернета, а что ушло на сервер,
            видно в «Настройках» (вкладка «Профиль») */}
        <OfflineBar />
        {/* Шапка — только у главного экрана: имя системы и его кнопки; закреплена вверху
            окна. В разделах её нет, место отдано странице: «Меню» и «?» стоят в полосе
            внизу (AppFoot.jsx), кнопки раздела — строкой вверху страницы. Значков версии,
            отправки и касс в сети в шапке нет — они в «Настройках» */}
        {hub && (
          <header className="topbar">
            <div className="topbar-left">
              <span className="brand-mini" aria-hidden="true">
                <img src={emblem} alt="" width="30" height="30" />
                <BrandWord />
              </span>
              <div className="topbar-title">
                <h1>{title}</h1>
                {subtitle && <div className="sub">{subtitle}</div>}
              </div>
            </div>
            <div className="topbar-actions">{actions}</div>
          </header>
        )}
        <main className="content" key={location.pathname}>
          {/* Касса: название на экране не пишется, но остаётся заголовком страницы для
              экранного диктора */}
          {!hub && fill && <h1 className="sr-only">{title}</h1>}
          {!hub && fill && (actions || note) ? (
            <div className="page-acts">
              {note && <span className="pa-note" title={note}>{note}</span>}
              <div className="pa-btns">{actions}</div>
            </div>
          ) : null}
          {/* Остальные разделы: название со значком слева, сводка под ним, кнопки справа */}
          {!hub && !fill && (
            <div className={'page-acts' + (noTitle ? '' : ' has-title')}>
              {noTitle ? (
                <>
                  <h1 className="sr-only">{title}</h1>
                  {note && <span className="pa-note" title={note}>{note}</span>}
                </>
              ) : (
                <div className="pa-head">
                  {PageIcon && <span className="pa-ic" aria-hidden="true"><PageIcon size={21} /></span>}
                  <div className="pa-tt">
                    <h1 className="pa-title" data-testid="page-title">{title}</h1>
                    {note && <div className="pa-note" title={note}>{note}</div>}
                  </div>
                </div>
              )}
              <div className="pa-btns">{actions}</div>
            </div>
          )}
          {/* Магазин без интернета: срок работы кончается или кончился (1.7.1) */}
          {isDesktop && <LicenceBanner />}
          {children}
        </main>
        <AppFoot razdel={!hub} tour={hasTour} />
      </div>

      {/* Хост для модалок страницы. Лежит внутри .app (у неё нет transform, поэтому
          position:fixed по-прежнему считается от экрана), но при этом React прячет его
          вместе со страницей, когда подгружает чанк другой страницы (Suspense). */}
      <div id="overlay-root" />
    </div>
  )
}
