// ── Права сотрудников ──
//
// Тот же список, что на сервере (server/src/auth/permissions.ts): проверка сервера
// сверяет ключи, чтобы два списка не разошлись. Здесь к ключам добавлены подписи
// для экрана «Роли и права» и помощники для интерфейса: по ним прячутся плитки
// разделов и кнопки, на которые у сотрудника нет права.
//
// Владелец может всё: у него нет роли, и спрашивать его права незачем.
// Расширение в путях не указано: файл грузится и проверками без сборщика.
import { offPerms } from './moduli.js'
export const PERMISSION_GROUPS = [
  {
    key: 'sales',
    title: 'Продажи',
    items: [
      ['pos.sell', 'Касса: продажа'],
      ['pos.discount', 'Касса: скидка на позицию'],
      ['pos.debt', 'Касса: продажа в долг'],
      ['pos.defer', 'Касса: отложить незнакомый штрихкод'],
      ['returns.view', 'Возврат товара: журнал'],
      ['returns.create', 'Возврат товара: оформить возврат'],
      ['discounts.view', 'История скидок'],
    ],
  },
  {
    key: 'stock',
    title: 'Склад',
    items: [
      ['products.view', 'Товары: просмотр'],
      ['products.create', 'Товары: завести товар'],
      ['products.edit', 'Товары: изменить карточку и цены'],
      ['products.delete', 'Товары: удалить'],
      ['products.history', 'Товары: история движения'],
      ['products.labels', 'Товары: печать ценников'],
      ['arrivals.view', 'Приход товара: просмотр'],
      ['arrivals.create', 'Приход товара: оформить приход'],
      ['arrivals.edit', 'Приход товара: изменить и удалить'],
      ['arrivals.debt', 'Приход товара: в долг поставщику'],
      ['arrivals.return', 'Приход товара: возврат поставщику'],
      // Свой склад (1.8.0): отдельный запас товара вне зала — тот же порядок, что на сервере
      ['sklad.view', 'Склад: просмотр'],
      ['sklad.move', 'Склад: перенос в магазин и правка остатка'],
      ['expiry.view', 'Срок годности'],
      // Выпуск продукции (1.8.33): сырьё по техкарте уходит, готовое встаёт на остаток
      ['production.view', 'Производство: журнал выпусков'],
      ['production.create', 'Производство: выпустить продукцию'],
      ['production.delete', 'Производство: отменить выпуск'],
      ['writeoffs.view', 'Списание: журнал'],
      ['writeoffs.create', 'Списание: списать товар'],
      ['inventory.view', 'Инвентаризация: просмотр'],
      ['inventory.count', 'Инвентаризация: создать лист и пересчитать'],
      ['inventory.apply', 'Инвентаризация: применить пересчёт'],
      ['deferred.view', 'Отложенные штрихкоды: просмотр'],
      ['deferred.manage', 'Отложенные штрихкоды: завести товар и убрать'],
      ['orders.view', 'Авто-заявка'],
    ],
  },
  {
    key: 'finance',
    title: 'Финансы',
    items: [
      ['dashboard.view', 'Панель управления: выручка, прибыль, остатки'],
      ['shift.view', 'Смена кассы: своя смена'],
      ['shift.open', 'Смена кассы: открыть и закрыть'],
      ['shift.cash', 'Смена кассы: внести и изъять наличные'],
      ['shift.others', 'Смена кассы: смены других кассиров и отмена внесений'],
      ['shift.closeAny', 'Смена кассы: закрыть смену другого сотрудника'],
      ['debts.view', 'Долги клиентов: просмотр'],
      ['debts.pay', 'Долги клиентов: принять оплату'],
      ['customers.create', 'Клиенты: добавить'],
      ['customers.delete', 'Клиенты: удалить'],
      ['suppliers.view', 'Поставщики: просмотр и долги'],
      ['suppliers.edit', 'Поставщики: завести и изменить'],
      ['suppliers.pay', 'Поставщики: оплатить долг'],
      ['suppliers.delete', 'Поставщики: удалить'],
      ['expenses.view', 'Расходы: журнал'],
      ['expenses.create', 'Расходы: внести расход'],
      ['expenses.edit', 'Расходы: изменить и удалить'],
      ['incomes.view', 'Доходы: журнал'],
      ['incomes.create', 'Доходы: внести доход'],
      ['incomes.edit', 'Доходы: изменить и удалить'],
      ['reports.view', 'Отчёты: просмотр'],
      ['reports.export', 'Отчёты: выгрузка CSV'],
    ],
  },
  {
    key: 'admin',
    title: 'Управление',
    items: [
      ['settings.categories', 'Настройки: категории товаров'],
      ['settings.expenseCategories', 'Настройки: статьи расходов'],
      ['settings.incomeCategories', 'Настройки: статьи доходов'],
      ['settings.payServices', 'Настройки: сервисы перевода'],
      ['settings.print', 'Настройки: печать и данные чека'],
      ['settings.devices', 'Настройки: кассы и устройства'],
      ['settings.backup', 'Настройки: резервная копия'],
      // История активности (1.8.26): кто что делал в магазине и удаление ошибочных записей
      ['activity.view', 'Настройки: история активности'],
      ['profile.password', 'Настройки: сменить свой пароль'],
    ],
  },
]

export const ALL_PERMISSIONS = PERMISSION_GROUPS.flatMap((g) => g.items.map(([key]) => key))

// Кассир по умолчанию: касса, смена и возвраты. То же, что заводит сервер
export const CASHIER_DEFAULT = [
  'pos.sell',
  'pos.discount',
  'pos.debt',
  'pos.defer',
  'customers.create',
  'returns.view',
  'returns.create',
  'shift.view',
  'shift.open',
  'shift.cash',
]

export const OWNER_ROLE_ID = 'owner'

export const isOwner = (user) => user?.role === 'founder'

// Права вошедшего. Сотрудник, вошедший до появления ролей, ещё не принёс их с
// сервера — до обновления «кто я» он считается кассиром по умолчанию
// Права выключенных модулей магазина (lib/moduli.js) пропадают у всех, и у владельца
export function permissionsOf(user) {
  if (!user) return []
  const off = offPerms(user)
  const strip = (list) => (off.size ? list.filter((k) => !off.has(k)) : list)
  if (user.role === 'founder') return strip(ALL_PERMISSIONS)
  if (Array.isArray(user.permissions)) return strip(user.permissions)
  return strip(user.role === 'cashier' ? CASHIER_DEFAULT : [])
}

// Достаточно любого из перечисленных прав
// Касса магазина без интернета (1.7.0): удалить покупателя, пересчитать остаток и сменить свой
// пароль можно только на главном компьютере — даже владельцу. Кнопок этого на кассе нет
export const MAIN_ONLY = new Set(['customers.delete', 'inventory.count', 'inventory.apply', 'profile.password'])
// Право выключенного модуля (lib/moduli.js) не даётся никому — и владельцу
export function can(user, ...keys) {
  if (!user) return false
  const off = offPerms(user)
  const list = keys.filter((k) => !(user.register && MAIN_ONLY.has(k)) && !off.has(k))
  if (!list.length) return false
  if (user.role === 'founder') return true
  const own = permissionsOf(user)
  return list.some((k) => own.includes(k))
}

// ── Кассир: касса сразу после входа ──
// Сотрудник со встроенной ролью «Кассир» (её имя владелец может сменить, но не удалить)
// плиток меню не видит вовсе: после входа сразу открывается касса, а «Меню» внизу
// открывает окно со списком его разделов. Касса закрыта для его роли — обычное меню.
// Сервер и программа прежней версии роль не называют — тогда тоже обычное меню
export const isKassir = (user) => user?.role === 'cashier' && user?.roleSystem === 'cashier'
export const kassaFirst = (user) => isKassir(user) && can(user, 'pos.sell')

export function labelOf(key) {
  for (const g of PERMISSION_GROUPS) for (const [k, label] of g.items) if (k === key) return label
  return key
}
