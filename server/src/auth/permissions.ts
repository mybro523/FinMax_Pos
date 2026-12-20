// ── Права сотрудников магазина ──
//
// Раньше ролей было две: владелец и кассир, и всё, что не для кассира, помечалось
// «только владелец». Теперь владелец сам решает, кому что можно: роль — это имя
// и набор прав из этого списка. Владелец всегда может всё; его права не редактируются,
// иначе он мог бы запереть сам себя.
//
// Ключ права — «раздел.действие». Этот же список лежит в интерфейсе
// (client/src/lib/permissions.js) с подписями и переводами; проверка на сервере
// сверяет оба списка, чтобы они не разошлись.
import { offPerms } from '../common/moduli'

export type PermissionGroup = { key: string; title: string; items: [string, string][] }

export const PERMISSION_GROUPS: PermissionGroup[] = [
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
      ['products.merge', 'Товары: объединить одинаковые'],
      ['products.history', 'Товары: история движения'],
      ['products.labels', 'Товары: печать ценников'],
      // Сырьё (1.8.48): свои права вместо чужих. «Сырьё» и «Склад сырья» — разделы меню,
      // техкарта — редактор состава в карточке товара. Живут под модулем «Сырьё и состав»
      ['raw.view', 'Сырьё: разделы «Сырьё» и «Склад сырья»'],
      ['raw.recipe', 'Сырьё: техкарта — из чего сделан товар'],
      ['arrivals.view', 'Приход товара: просмотр'],
      ['arrivals.create', 'Приход товара: оформить приход'],
      ['arrivals.edit', 'Приход товара: изменить и удалить'],
      ['arrivals.debt', 'Приход товара: в долг поставщику'],
      ['arrivals.return', 'Приход товара: возврат поставщику'],
      // Свой склад (1.8.0): отдельный запас товара вне зала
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
      // Отчёт ОПУ (1.8.48): отдельно от «Отчёта продажи» — в нём видно прибыль магазина
      ['reports.opu', 'Отчёт ОПУ: прибыль и убытки'],
      ['reports.export', 'Отчёты: выгрузка CSV'],
    ],
  },
  {
    key: 'admin',
    title: 'Управление',
    items: [
      // ── Сотрудники и роли (1.8.48) ──
      // Раньше оба раздела были «только владелец», и доверить кадры заведующему было
      // нельзя. Теперь это обычные права — а чтобы ими нельзя было поднять себя до
      // владельца, сервер не даёт никому, кроме владельца, трогать владельца и выдавать
      // права, которых нет у него самого (users.service, roles.service)
      ['team.view', 'Сотрудники: просмотр списка'],
      ['team.edit', 'Сотрудники: завести, изменить, уволить'],
      ['team.salary', 'Сотрудники: оклад, бонусы и начисленное'],
      ['roles.view', 'Роли и права: просмотр'],
      ['roles.edit', 'Роли и права: заводить роли и менять права'],
      ['settings.categories', 'Настройки: категории товаров'],
      ['settings.expenseCategories', 'Настройки: статьи расходов'],
      ['settings.incomeCategories', 'Настройки: статьи доходов'],
      ['settings.payServices', 'Настройки: сервисы перевода'],
      ['settings.print', 'Настройки: печать и данные чека'],
      ['settings.devices', 'Настройки: кассы и устройства'],
      // Пин-код кассы (1.8.42) и фискальный принтер (1.8.21) — свои права с 1.8.48
      ['settings.pin', 'Настройки: пин-код кассы'],
      ['settings.fiskal', 'Настройки: фискальный принтер'],
      ['settings.backup', 'Настройки: резервная копия'],
      ['settings.reset', 'Настройки: стереть данные магазина'],
      // История активности (1.8.26): кто что делал в магазине. С 1.8.48 отмена действия —
      // своё право: одно нажатие там убирает смену с чеками, и просмотра для этого мало
      ['activity.view', 'Настройки: история активности'],
      ['activity.delete', 'Настройки: отменять действия в истории'],
      ['profile.password', 'Настройки: сменить свой пароль'],
      // Выгрузка в Excel и печать списков (1.8.48): кнопки в шапке разделов
      ['export.data', 'Выгрузка в Excel и печать списков'],
    ],
  },
]

export const ALL_PERMISSIONS: string[] = PERMISSION_GROUPS.flatMap((g) => g.items.map(([key]) => key))
const KNOWN = new Set(ALL_PERMISSIONS)
export const isPermission = (key: unknown): key is string => typeof key === 'string' && KNOWN.has(key)

// Кассир по умолчанию: касса, смена и возвраты — минимум, с которого владелец
// начинает и добавляет остальное сам
export const CASHIER_DEFAULT: string[] = [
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
  // Кнопки «Экспорт Excel» и «Печать» в шапке разделов были открыты всем до 1.8.48 —
  // у кассира они есть в его смене
  'export.data',
]

// Заготовки, которые заводятся вместе с системными ролями. Их можно переименовать,
// перенастроить или удалить
// Чего нет у заведующего (1.8.48): ключи от магазина как такового. Копия базы, кассы и
// устройства, пин-код, фискальный принтер, «стереть данные», отмена действий в истории,
// удаление смены, кадры и права — это решения владельца. Смотреть людей и их оклады
// заведующий может: он считает зарплату
const NE_ZAVEDUYUSHCHEMU = new Set([
  'settings.backup',
  'settings.devices',
  'settings.pin',
  'settings.fiskal',
  'settings.reset',
  'activity.view',
  'activity.delete',
  'team.edit',
  'roles.edit',
])
// Наблюдатель смотрит магазин, а не людей: список сотрудников и роли — не его дело.
// activity.view хоть и оканчивается на «.view», но через историю отменяют действия
const NE_NABLYUDATELYU = new Set(['activity.view', 'team.view', 'roles.view'])

export const ROLE_PRESETS: { name: string; description: string; permissions: string[] }[] = [
  {
    name: 'Заведующий',
    description: 'Склад, финансы и настройки магазина, кроме копий, устройств и управления людьми',
    permissions: ALL_PERMISSIONS.filter((k) => !NE_ZAVEDUYUSHCHEMU.has(k)),
  },
  {
    name: 'Наблюдатель',
    description: 'Только просмотр: панель, журналы и отчёты без права что-либо менять',
    // Свой пароль наблюдатель меняет сам: это не действие с данными магазина.
    // Отчёт ОПУ и выгрузка в Excel — тоже просмотр, хоть и не оканчиваются на «.view»
    permissions: ALL_PERMISSIONS.filter(
      (k) =>
        (k.endsWith('.view') && !NE_NABLYUDATELYU.has(k)) ||
        k === 'shift.others' ||
        k === 'profile.password' ||
        k === 'reports.opu' ||
        k === 'export.data',
    ),
  },
]

export const SYSTEM_CASHIER = { name: 'Кассир', description: 'Приём оплаты и кассовые операции' }
export const OWNER_ROLE = { id: 'owner', name: 'Владелец', description: 'Все права. Роль нельзя изменить или удалить' }

// Права вошедшего: владелец может всё, остальные — то, что записано в их роли.
// Кассир без роли (учётная запись из прежней версии) получает права кассира по умолчанию
//
// Модули магазина (1.8.1): права выключенных модулей пропадают у всех, включая владельца
// (offPerms, common/moduli.ts). modulesOff — список выключенных у магазина этой записи
export function permissionsOf(
  acc: { role: string; roleRef?: { permissions: string[] } | null; pharmacy?: { modulesOff?: string[] } | null },
  modulesOff?: unknown,
): string[] {
  const own = acc.role === 'founder' ? ALL_PERMISSIONS : acc.roleRef ? acc.roleRef.permissions.filter(isPermission) : CASHIER_DEFAULT
  const off = offPerms(modulesOff !== undefined ? modulesOff : acc.pharmacy?.modulesOff)
  return off.size ? own.filter((k) => !off.has(k)) : own
}

// ── Смена своего пароля ──
// По праву «Настройки: сменить свой пароль». Владелец магазина и владелец сервиса
// меняют свой пароль всегда: запереть их без пароля было бы нельзя исправить
export const NO_PASSWORD_CHANGE = 'Менять пароль вам не разрешено. Пароль меняет владелец в разделе «Сотрудники».'
export function mayChangeOwnPassword(acc: { role: string; roleRef?: { permissions: string[] } | null }): boolean {
  if (acc.role === 'founder' || acc.role === 'superadmin') return true
  return permissionsOf(acc).includes('profile.password')
}

export type Actor = { role?: string; permissions?: string[]; modulesOff?: string[] }
export const isOwner = (u: Actor | null | undefined) => u?.role === 'founder'
// Достаточно любого из перечисленных прав. Право выключенного модуля (1.8.1) не в счёт ни у
// кого, даже у владельца: раздела у магазина нет вовсе
export function hasPerm(u: Actor | null | undefined, ...keys: string[]): boolean {
  if (!u) return false
  const off = offPerms(u.modulesOff)
  const list = off.size ? keys.filter((k) => !off.has(k)) : keys
  if (!list.length) return false
  if (u.role === 'founder') return true
  const own = u.permissions || []
  return list.some((k) => own.includes(k))
}

// Что нужно, чтобы касса прислала операцию, сделанную без связи: то же, что и на сайте
// Право, которого нет ни в одной роли: операцию пропускает только владелец
export const OWNER_ONLY = 'owner.only'

export const OP_PERMISSIONS: Record<string, string[]> = {
  sale: ['pos.sell'],
  return: ['returns.create'],
  writeoff: ['writeoffs.create'],
  arrival: ['arrivals.create'],
  'shift.open': ['shift.open'],
  'shift.close': ['shift.open'],
  'debt.pay': ['debts.pay'],
  'customer.create': ['customers.create'],
  'deferred.add': ['pos.defer', 'deferred.manage'],
  'deferred.remove': ['deferred.manage'],
  expense: ['expenses.create'],
  income: ['incomes.create'],
  'cash.move': ['shift.cash'],
  'supplier.return': ['arrivals.return'],
  // ── Выпуск продукции (1.8.33), с 1.8.36 — часть прихода ──
  // Отдельной накладной «Выпуск» больше нет: сырьё списывается, когда торт
  // оприходовали. Поэтому права прихода тут достаточно — иначе касса списала бы сырьё
  // у себя, а сервер отверг бы выпуск, и остатки разъехались бы
  production: ['production.create', 'arrivals.create'],
  'production.delete': ['production.delete'],
  // Склад (1.8.0): перенос в магазин и правка остатка — как на сайте
  'sklad.toShop': ['sklad.move'],
  'sklad.edit': ['sklad.move'],
  // ── Справочники и правки документов без связи — те же права, что на сайте ──
  'product.create': ['products.create'],
  'product.update': ['products.edit'],
  'product.delete': ['products.delete'],
  'category.create': ['settings.categories'],
  'category.update': ['settings.categories'],
  'category.delete': ['settings.categories'],
  // Типы товаров настраиваются там же, где категории
  'productType.create': ['settings.categories'],
  'productType.update': ['settings.categories'],
  'productType.delete': ['settings.categories'],
  'payService.create': ['settings.payServices'],
  'payService.delete': ['settings.payServices'],
  'expenseCategory.create': ['settings.expenseCategories'],
  'expenseCategory.delete': ['settings.expenseCategories'],
  'incomeCategory.create': ['settings.incomeCategories'],
  'incomeCategory.delete': ['settings.incomeCategories'],
  'supplier.create': ['suppliers.edit'],
  'supplier.update': ['suppliers.edit'],
  'supplier.delete': ['suppliers.delete'],
  'supplier.pay': ['suppliers.pay'],
  'supplierPayment.delete': ['suppliers.pay'],
  'supplierReturn.delete': ['arrivals.edit'],
  'expense.update': ['expenses.edit'],
  'expense.delete': ['expenses.edit'],
  'income.update': ['incomes.edit'],
  'income.delete': ['incomes.edit'],
  'cashMove.delete': ['shift.others'],
  'arrival.update': ['arrivals.edit'],
  'arrival.delete': ['arrivals.edit'],
  // Инвентаризация (1.4.15) — как на сайте: завести, считать и удалить лист — право
  // пересчитывать, применить — отдельное право
  'inventory.create': ['inventory.count'],
  'inventory.count': ['inventory.count'],
  'inventory.apply': ['inventory.apply'],
  'inventory.delete': ['inventory.count'],
  // Сотрудники и роли: с 1.8.48 — права, а не «только владелец». Сами проверки «кого и
  // кому можно» делает тот же код, что и на сайте (users.service, roles.service): касса
  // прислала операцию — сервер применяет её от имени того, кто её сделал
  'user.create': ['team.edit'],
  'user.update': ['team.edit'],
  'user.delete': ['team.edit'],
  'role.create': ['roles.edit'],
  'role.update': ['roles.edit'],
  'role.delete': ['roles.edit'],
}
