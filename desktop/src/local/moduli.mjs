// Копия client/src/lib/moduli.js для программы (desktop): проверка desktop/test/moduli.test.mjs
// сверяет её с каноном сайта — менять только вместе.
// ── Модули магазина (1.8.1) ──
//
// Владелец сервиса выбирает, какие разделы есть у клиента: при заведении магазина и
// потом в его карточке (магазинам без интернета — в коде активации). Выключенный модуль
// исчезает целиком: плитки нет в меню, раздел не открыть и по ссылке, сервер не пускает
// даже владельца, а связанное в других разделах (поле срока годности в приходе, кнопка
// «В долг» в кассе, «Куда: Склад»…) спрятано.
//
// Хранится список ВЫКЛЮЧЕННЫХ (modulesOff): пустой список — всё включено. Так магазины,
// заведённые до 1.8.1, ничего не заметят.
//
// ПОРЯДОК НЕ МЕНЯТЬ И НИЧЕГО НЕ УДАЛЯТЬ: номер в списке — номер бита в коде активации
// (бит стоит — модуль выключен). Новые модули — только в конец.
// Тот же список — server/src/common/moduli.ts и desktop/src/local/moduli.mjs (проверка
// сервера сверяет все три).
//
// perms — права модуля. Право пропадает (у всех, включая владельца), только когда
// выключены ВСЕ модули, где оно названо: «Отчёты: просмотр» нужно и «Отчёту продажи»,
// и «Отчёту ОПУ».
// Обязательные разделы (Касса, Смена кассы, Товары, Приход товара, Поставщики,
// Сотрудники, Роли и права, Настройки) модулями не являются и не выключаются.
export const MODULES = [
  { key: 'dashboard', label: 'Панель управления', routes: ['/dashboard'], perms: ['dashboard.view'] },
  { key: 'debts', label: 'Долги клиентов', routes: ['/debts'], perms: ['debts.view', 'debts.pay', 'pos.debt'] },
  { key: 'discounts', label: 'История скидок', routes: ['/discounts'], perms: ['discounts.view'] },
  { key: 'deferred', label: 'Отложенные штрихкоды', routes: ['/deferred'], perms: ['deferred.view', 'deferred.manage', 'pos.defer'] },
  { key: 'salesReport', label: 'Отчёт продажи', routes: ['/sales-report'], perms: ['reports.view', 'reports.export'] },
  // Склад (1.8.0). С 1.8.43 у него два раздела меню: «Склад» — товары, «Склад сырья» —
  // запас сырья. Оба адреса здесь: выключат модуль — пропадут оба
  { key: 'sklad', label: 'Склад', routes: ['/sklad', '/sklad-syrio'], perms: ['sklad.view', 'sklad.move'] },
  { key: 'returns', label: 'Возврат товара', routes: ['/returns'], perms: ['returns.view', 'returns.create'] },
  { key: 'writeoffs', label: 'Списание', routes: ['/writeoffs'], perms: ['writeoffs.view', 'writeoffs.create'] },
  { key: 'expiry', label: 'Срок годности', routes: ['/expiry'], perms: ['expiry.view'] },
  { key: 'inventory', label: 'Инвентаризация', routes: ['/inventory'], perms: ['inventory.view', 'inventory.count', 'inventory.apply'] },
  { key: 'orders', label: 'Авто-заявка', routes: ['/orders'], perms: ['orders.view'] },
  { key: 'supplierReport', label: 'Отчёт поставщиков', routes: ['/supplier-report'], perms: [] },
  { key: 'incomes', label: 'Доходы', routes: ['/incomes'], perms: ['incomes.view', 'incomes.create', 'incomes.edit', 'settings.incomeCategories'] },
  { key: 'expenses', label: 'Расходы', routes: ['/expenses'], perms: ['expenses.view', 'expenses.create', 'expenses.edit', 'settings.expenseCategories'] },
  { key: 'opu', label: 'Отчёт ОПУ', routes: ['/reports'], perms: ['reports.view', 'reports.export', 'reports.opu'] },
  { key: 'obuchenie', label: 'Обучение', routes: ['/obuchenie'], perms: [] },
  // Сырьё и состав (1.8.11, свой раздел с 1.8.30): раздел меню «Сырьё» (/syrio) плюс
  // встроенные элементы — редактор состава, галочка «Сырьё — не для продажи» в карточке
  // и в приходе, вкладка «Приход сырья». Выключен — раздела нет, встроенное спрятано
  // (moduleOn), а продажа составных товаров остаётся data-driven и от модуля не зависит.
  // «Склад сырья» (1.8.43) принадлежит сразу двум модулям: пропадёт и без «Склада»,
  // и без «Сырья» — раздел без любого из них бессмыслен
  { key: 'raw', label: 'Сырьё и состав', routes: ['/syrio', '/sklad-syrio'], perms: ['raw.view', 'raw.recipe'] },
  // Отложенные товары (1.8.20): не раздел меню, а встроенные элементы — вкладка «Отложенные
  // товары» на странице «Отложенные штрихкоды» и значок/F7 «отложить» в кассе. routes/perms
  // пусты: модуль только прячет эти элементы на фронте (moduleOn). Сам список отложенных
  // хранится на устройстве (localStorage), от модуля не зависит.
  { key: 'otlozhTovary', label: 'Отложенные товары', routes: [], perms: [] },
  // Фискальный принтер Fiscat (1.8.21): не раздел меню, а фискализация продаж и смены на
  // фискальном устройстве в сети магазина. routes пусты: модуль только включает
  // фискализацию и показывает её настройки на фронте (moduleOn(user,'fiskal')). Работает
  // лишь в программе на кассе (устройство — локальное, по http); на сайте настроек нет.
  { key: 'fiskal', label: 'Фискальный принтер', routes: [], perms: ['settings.fiskal'] },
  // Цены в долларах (1.8.28, расширен в 1.8.37): валюта у строки прихода, долларовая цена в
  // карточке товара, продажа такого товара на кассе по курсу чека и долларовые итоги в смене
  // и отчётах. Не раздел меню: routes/perms пусты, модуль только показывает эти поля и
  // переключатели (moduleOn(user,'valyuta')); товар, которому долларовую цену уже задали,
  // продаётся по ней и при выключенном модуле — иначе он ушёл бы по сомониевой цене-снимку.
  // ВЫКЛЮЧЕН ПО УМОЛЧАНИЮ (решение владельца 04.12.2026: «кому надо — потом включить»):
  // см. defaultOff ниже — у такого модуля ключ в списке читается наоборот, «включён»
  { key: 'valyuta', label: 'Цены в долларах', routes: [], perms: [], defaultOff: true },
  // Производство (1.8.33): не раздел меню, а вкладка «Выпуск продукции» в «Приходе товара»
  // и переключатель в техкарте — когда списывается сырьё: при продаже или при выпуске.
  // Работает только вместе с «Сырьём и составом»: без техкарты выпускать нечего, поэтому
  // при выключенном raw вкладки нет, даже если этот модуль включён
  { key: 'proizvodstvo', label: 'Производство', routes: [], perms: ['production.view', 'production.create', 'production.delete'] },
]

export const MODULE_KEYS = MODULES.map((m) => m.key)
const KNOWN = new Set(MODULE_KEYS)

// Список выключенных из чего угодно (ответ сервера, старая запись, мусор) → только
// известные ключи, без повторов, в порядке MODULES
export function cleanModulesOff(list) {
  if (!Array.isArray(list)) return []
  const set = new Set(list.filter((k) => typeof k === 'string' && KNOWN.has(k)))
  return MODULE_KEYS.filter((k) => set.has(k))
}

// ── Модули, выключенные по умолчанию (1.8.28) ──
// Обычный модуль включён, пока его не выключили: хранится список ВЫКЛЮЧЕННЫХ, и новый модуль
// сам оказывается у всех. Модулю, который нужен единицам, это не подходит. Поэтому у него
// ключ в том же списке читается НАОБОРОТ: ключ есть — модуль включён. Так он не достаётся сам
// собой ни старым магазинам (у них список пуст), ни новым, ни старым кодам активации (бит не
// стоит), а место модуля в списке — тот же бит — остаётся прежним.
const DEFAULT_OFF = new Set(MODULES.filter((m) => m.defaultOff).map((m) => m.key))

// Какие модули выключены на самом деле — с учётом «выключенных по умолчанию»
export function effectiveOff(list) {
  const set = new Set(cleanModulesOff(list))
  return MODULE_KEYS.filter((k) => (DEFAULT_OFF.has(k) ? !set.has(k) : set.has(k)))
}

// Для окна выбора модулей у владельца сервиса: стоит ли галочка и как её переключить
export const moduleOnIn = (list, key) => !effectiveOff(list).includes(key)
export function setModuleIn(list, key, on) {
  const set = new Set(cleanModulesOff(list))
  if (on === DEFAULT_OFF.has(key)) set.add(key)
  else set.delete(key)
  return cleanModulesOff([...set])
}

const offOf = (userOrList) => effectiveOff(Array.isArray(userOrList) ? userOrList : userOrList?.modulesOff)

// Права, которых нет из-за выключенных модулей: право пропадает, только когда выключены
// все модули, где оно названо
export function offPerms(userOrList) {
  const off = new Set(offOf(userOrList))
  const out = new Set()
  if (!off.size) return out
  for (const m of MODULES) {
    if (!off.has(m.key)) continue
    for (const p of m.perms) {
      if (MODULES.every((x) => !x.perms.includes(p) || off.has(x.key))) out.add(p)
    }
  }
  return out
}

// Включён ли модуль у этого магазина (user — «кто я», в нём modulesOff)
export const moduleOn = (user, key) => !offOf(user).includes(key)

// Открыт ли адрес раздела: адрес выключенного модуля — закрыт (и вложенные адреса тоже)
export function routeOn(user, path) {
  const off = offOf(user)
  if (!off.length || typeof path !== 'string') return true
  return !MODULES.some((m) => off.includes(m.key) && m.routes.some((r) => path === r || path.startsWith(r + '/')))
}

// ── Код активации ──
// Маска выключенных: бит i — модуль MODULES[i] выключен. 0 — всё включено
export function modulesMask(list) {
  let mask = 0
  for (const k of cleanModulesOff(list)) mask |= 1 << MODULE_KEYS.indexOf(k)
  return mask >>> 0
}
export function modulesFromMask(mask) {
  const m = Number(mask) >>> 0
  return MODULE_KEYS.filter((_, i) => (m >>> i) & 1)
}
