// ── Локальный сервер магазина ──
//
// Те же адреса, что у настоящего сервера, но отвечает на них локальная база. Окно
// не знает разницы: оно просит «/sales», а откуда придёт ответ, решает основная
// часть программы. Здесь перечислено всё, что касса умеет без интернета:
// продажа, возврат, смена, долг и его погашение, приход, списание, возврат поставщику,
// отложенные штрихкоды, расходы и доходы, внесение и изъятие наличных; с версии 1.4.14 —
// и справочники: товары, категории и типы, поставщики и оплаты им, сервисы перевода,
// статьи расходов и доходов, — а также правка и удаление прихода, расхода, дохода,
// возврата поставщику, внесения и изъятия.
//
// История товара и карточка поставщика — «сначала сервер»: у него все документы за всё
// время; нет связи — касса считает по своим журналам (FALLBACK ниже). Чего здесь нет
// вовсе (сотрудники, пересчёт остатков, резервная копия), уходит на сервер.
import { hasPerm } from './accounts.mjs'
import { listActivity } from './activity.mjs'
import { undoActivity } from './ops/activityundo.mjs'
import { deleteReturn, deleteSale } from './ops/docdelete.mjs'
import { cleanModulesOff } from './moduli.mjs'
import { categoriesList, productTypesList, customersList, deferredList, productByBarcode, productsList, productsSince, productView1 } from './catalog.mjs'
import { forbidden, notFound, q } from './db.mjs'
import { listDocs, listShifts, liveDoc, WINDOW_DAYS } from './docs.mjs'
import { createArrival } from './ops/arrival.mjs'
import { createCustomer, payDebt } from './ops/customer.mjs'
import { addDeferred, removeDeferred } from './ops/deferred.mjs'
import { pinCheck, pinStatus } from './ops/pin.mjs'
import { cashSources, createExpense, expenseCategoriesList } from './ops/expense.mjs'
import { createIncome, incomeCategoriesList } from './ops/income.mjs'
import { createProduction, deleteProduction } from './ops/production.mjs'
import { skladEdit, skladList, skladToShop } from './ops/sklad.mjs'
import { createCashMove } from './ops/cash.mjs'
import { suppliersDebts, payServicesList, suppliersList } from './suppliers.mjs'
import { createReturn } from './ops/return.mjs'
import { createSupplierReturn } from './ops/supplierreturn.mjs'
import { assertSaleAllowed, checkout } from './ops/sale.mjs'
import { closeShift, openShift, shiftView } from './ops/shift.mjs'
import { createWriteOff } from './ops/writeoff.mjs'
import { createProduct, deleteProduct, updateProduct } from './ops/products.mjs'
import {
  createArticle,
  createCategory,
  createPayService,
  createProductType,
  deleteArticle,
  deleteCategory,
  deletePayService,
  deleteProductType,
  updateCategory,
  updateProductType,
} from './ops/refs.mjs'
import { createSupplier, deleteSupplier, importSuppliers, paySupplier, removeSupplierPayment, updateSupplier } from './ops/supplierops.mjs'
import { deleteCashMove, deleteExpense, deleteIncome, deleteSupplierReturn, updateExpense, updateIncome } from './ops/docedits.mjs'
import { arrivalView, deleteArrival, updateArrival } from './ops/arrivaledit.mjs'
import { applyInventory, createInventory, deleteInventory, inventoriesList, inventoryOne, saveCounts } from './ops/inventory.mjs'
import { createRole, createUser, deleteRole, deleteUser, makersList, rolesList, staffList, updateRole, updateUser, usersList } from './ops/team.mjs'
import { lastSuppliers, productHistory, supplierCard } from './history.mjs'
import { DAY_MS } from './time.mjs'

const MAX_DAYS = 3650

// ── За какой срок просят журнал ──
// Правила те же, что на сервере (server/src/common/period.ts). Недавнее касса
// отдаёт сама. Давнее — отрезок дат, «за всё время» или срок длиннее того, что
// хранится на компьютере, — есть только на сервере; тогда возвращается deep,
// и основная часть программы идёт за ним в интернет.
export function periodOf(kind, query, now) {
  const window = WINDOW_DAYS[kind]
  if (query.from || query.to) {
    const from = query.from ? new Date(query.from) : null
    const to = query.to ? new Date(query.to) : null
    return {
      deep: true,
      from: from && !Number.isNaN(from.getTime()) ? from.toISOString() : null,
      to: to && !Number.isNaN(to.getTime()) ? to.toISOString() : null,
    }
  }
  const asked = query.days === undefined || query.days === '' ? window : Number(query.days)
  // Явный ноль означает «всё время»
  if (!Number.isFinite(asked) || asked <= 0) return { deep: true, from: null, to: null }
  const days = Math.min(MAX_DAYS, Math.max(1, Math.trunc(asked)))
  const from = new Date(now - days * DAY_MS).toISOString()
  return days > window ? { deep: true, from, to: null } : { deep: false, from, to: null }
}

// Журнал за период. Если период глубже локального — отдаём пометку вместо данных
const journal = (kind) => (ctx) => {
  const period = periodOf(kind, ctx.query, ctx.now)
  // Магазин без интернета (1.6.0): все документы за всё время — здесь, на сервер ходить некуда
  if (ctx.standalone) return listDocs(ctx.db, kind, { from: period.from, to: period.to })
  if (period.deep) return { __deep: { kind, from: period.from, to: period.to } }
  return listDocs(ctx.db, kind, { from: period.from })
}

// Свои неотправленные документы за период — их добавляют к ответу сервера,
// когда за давним периодом ходили в интернет: сервер о них ещё не знает. Туда же —
// пришедшие от соседней кассы по местной сети (sync = 'peer'): их сервер тоже ещё не видел.
// Поправленные здесь (edited) заменяют копию сервера, удалённые здесь (deleted) — убирают её
export function pendingInPeriod(db, kind, { from, to }) {
  const rows = q(
    db,
    `SELECT body, sync FROM docs
     WHERE kind = ? AND sync IN ('pending', 'peer', 'edited', 'deleted') AND (? IS NULL OR date >= ?) AND (? IS NULL OR date <= ?)`,
  ).all(kind, from, from, to, to)
  return rows.map((r) => (r.sync === 'deleted' ? { ...JSON.parse(r.body), __deleted: true } : JSON.parse(r.body)))
}

// Право на действие — то же, что на сайте и на сервере. Любое из перечисленных
const perm = (keys, handler) => (ctx) => {
  if (!hasPerm(ctx.user, ...keys)) throw forbidden('Недостаточно прав')
  return handler(ctx)
}
// Модули магазина (1.8.1) — как @Modul на сервере: раздел закрыт, когда выключены ВСЕ
// перечисленные модули (журнал списаний нужен и отчётам, и панели). Владельцу тоже
const modul = (keys, handler) => (ctx) => {
  const off = cleanModulesOff(ctx.user?.modulesOff)
  if (off.length && keys.every((k) => off.includes(k))) throw forbidden('Этот раздел у вашего магазина выключен')
  return handler(ctx)
}
// Скидка, продажа в долг и приход в долг — отдельные права.
// Без открытой смены на этой кассе продажа не проводится: чек обязан войти в её отчёт.
// Те же проверки — у фискальной продажи (local/fiskal/sell.mjs), поэтому вынесены в общий
// assertSaleAllowed
const canSell = (ctx) => {
  assertSaleAllowed(ctx)
  return checkout(ctx, ctx.body)
}
// Правка и удаление документа: на кассе он есть — правим здесь; давний (журналы кассы
// короче) — запрос уходит на сервер, как раньше
const here = (kind, fn) => (ctx) => (liveDoc(ctx.db, kind, ctx.params[0]) ? fn(ctx) : { __remote: true })
const canArrive = (ctx) => {
  if (Number(ctx.body?.debt) > 0 && !hasPerm(ctx.user, 'arrivals.debt')) throw forbidden('Нет права оформлять приход в долг')
  // Модуль «Склад» выключен — приход только в магазин (как на сервере)
  if (ctx.body?.place === 'sklad' && cleanModulesOff(ctx.user?.modulesOff).includes('sklad')) throw forbidden('Склад у вашего магазина выключен')
  return createArrival(ctx, ctx.body)
}

// Что и как отвечаем. Путь — уже без /api и без строки запроса
const ROUTES = [
  // since — отметка прошлого ответа: сайт и окно просят только изменения (1.8.35)
  ['GET', /^\/products$/, (ctx) => (ctx.query?.since ? productsSince(ctx.db, ctx.now, String(ctx.query.since)) : productsList(ctx.db, ctx.now))],
  [
    'GET',
    /^\/products\/barcode\/([^/]+)$/,
    (ctx) => {
      const row = productByBarcode(ctx.db, ctx.params[0])
      return row ? productView1(ctx.db, row, ctx.now) : null
    },
  ],
  ['GET', /^\/categories$/, (ctx) => categoriesList(ctx.db)],
  ['GET', /^\/product-types$/, (ctx) => productTypesList(ctx.db)],
  ['GET', /^\/customers$/, (ctx) => customersList(ctx.db)],
  ['GET', /^\/deferred$/, modul(['deferred'], (ctx) => deferredList(ctx.db))],
  // ── Пин-код кассы (1.8.42) ──
  // Задан ли пин и верен ли введённый — касса отвечает сама: без интернета кассир
  // иначе не убрал бы ошибочно пробитую строку. Задаёт пин владелец на сайте
  ['GET', /^\/shop\/pos-pin$/, (ctx) => pinStatus(ctx)],
  ['POST', /^\/shop\/pos-pin\/check$/, (ctx) => pinCheck(ctx, ctx.body)],
  ['GET', /^\/shifts$/, (ctx) => listShifts(ctx.db, ctx.deviceId).map((s) => shiftView(ctx.db, s))],
  ['GET', /^\/sales$/, journal('sale')],
  ['GET', /^\/returns$/, journal('return')],
  // Журнал приходов — закупочные цены: только с правом на раздел, как на сервере
  ['GET', /^\/arrivals$/, perm(['arrivals.view'], journal('arrival'))],
  // Возвраты поставщикам — тоже закупочные цены: по тому же праву
  ['GET', /^\/supplier-returns$/, perm(['arrivals.view'], journal('supplierreturn'))],
  // Списание — это убыток, поэтому журнал видит только владелец
  ['GET', /^\/writeoffs$/, modul(['writeoffs', 'salesReport', 'opu', 'dashboard'], perm(['writeoffs.view', 'reports.view', 'dashboard.view'], journal('writeoff')))],
  ['GET', /^\/payments$/, journal('payment')],
  // Расходы — деньги магазина и его чистая прибыль: только владельцу, как и на сервере
  // История активности (1.8.26): журнал всего, что делали на этой кассе. Право то же, что
  // открывает раздел в настройках, — по умолчанию оно только у владельца
  ['GET', /^\/activity$/, perm(['activity.view'], (ctx) => listActivity(ctx.db, ctx.query))],
  // Отменить любую запись истории (1.8.34) — по праву «Настройки: отменять действия в
  // истории» (1.8.48; до неё — только владелец), как на сервере. Номер здесь — строки журнала
  // этой кассы: у сервера свои номера, и пересылать их нельзя (ops/activityundo)
  ['DELETE', /^\/activity\/([^/]+)$/, perm(['activity.delete'], (ctx) => undoActivity(ctx, ctx.params[0], matchLocal))],
  // Удаление чека и возврата из истории активности (1.8.26). У магазина без интернета правда
  // здесь — откатываем сами; у магазина с сервером это делает он (там тот же откат по партиям)
  ['DELETE', /^\/sales\/([^/]+)$/, perm(['activity.delete'], (ctx) => (ctx.standalone ? deleteSale(ctx, ctx.params[0]) : { __remote: true }))],
  ['DELETE', /^\/returns\/([^/]+)$/, perm(['activity.delete'], (ctx) => (ctx.standalone ? deleteReturn(ctx, ctx.params[0]) : { __remote: true }))],
  ['DELETE', /^\/production\/([^/]+)$/, modul(['proizvodstvo'], perm(['production.delete'], (ctx) => deleteProduction(ctx, ctx.params[0])))],
  ['GET', /^\/expenses$/, modul(['expenses', 'salesReport', 'opu'], perm(['expenses.view', 'reports.view'], journal('expense')))],
  ['GET', /^\/expenses\/cash-sources$/, perm(['expenses.create'], (ctx) => cashSources(ctx.db, ctx.deviceId))],
  ['GET', /^\/expense-categories$/, perm(['expenses.view', 'expenses.create', 'settings.expenseCategories'], (ctx) => expenseCategoriesList(ctx.db))],
  // Доходы — деньги магазина: по тем же правам, что на сервере
  ['GET', /^\/incomes$/, modul(['incomes', 'salesReport', 'opu'], perm(['incomes.view', 'reports.view'], journal('income')))],
  ['GET', /^\/income-categories$/, perm(['incomes.view', 'incomes.create', 'settings.incomeCategories'], (ctx) => incomeCategoriesList(ctx.db))],
  // Склад (1.8.0): партии склада — по тем же правам, что у сервера (панель и приход тоже видят
  // остаток склада); журнал движений — разделу склада
  ['GET', /^\/sklad$/, modul(['sklad'], perm(['sklad.view', 'sklad.move', 'dashboard.view', 'arrivals.view', 'arrivals.create'], (ctx) => skladList(ctx.db)))],
  ['GET', /^\/sklad\/moves$/, perm(['sklad.view', 'sklad.move'], journal('skladmove'))],
  // Выпуск продукции (1.8.33): журнал, выпуск и отмена — как на сайте
  ['GET', /^\/production$/, modul(['proizvodstvo'], perm(['production.view'], journal('production')))],
  // Имена для поля «Кто изготовил» в приходе (1.8.47): нужны и кассиру, не только владельцу
  ['GET', /^\/production\/makers$/, modul(['proizvodstvo', 'raw'], perm(['arrivals.create', 'production.create'], (ctx) => makersList(ctx.db)))],
  // Поставщики нужны приходу — всем; долги в них видит только владелец
  ['GET', /^\/suppliers$/, (ctx) => suppliersList(ctx.db, hasPerm(ctx.user, 'suppliers.view'))],
  // Сводка «кому сколько должны» — с учётом своих непосланных приходов в долг
  ['GET', /^\/suppliers\/debts$/, perm(['suppliers.view'], (ctx) => suppliersDebts(ctx.db))],
  ['GET', /^\/supplier-payments$/, perm(['suppliers.view'], journal('supplierpayment'))],
  ['GET', /^\/pay-services$/, (ctx) => payServicesList(ctx.db)],
  ['GET', /^\/cash-moves$/, journal('cashmove')],
  ['GET', /^\/shifts\/cash-sources$/, (ctx) => cashSources(ctx.db, ctx.deviceId)],

  ['POST', /^\/sales$/, perm(['pos.sell'], canSell)],
  ['POST', /^\/returns$/, perm(['returns.create'], (ctx) => createReturn(ctx, ctx.body))],
  ['POST', /^\/arrivals$/, perm(['arrivals.create'], canArrive)],
  ['POST', /^\/supplier-returns$/, perm(['arrivals.return'], (ctx) => createSupplierReturn(ctx, ctx.body))],
  ['POST', /^\/writeoffs$/, perm(['writeoffs.create'], (ctx) => createWriteOff(ctx, ctx.body))],
  ['POST', /^\/expenses$/, perm(['expenses.create'], (ctx) => createExpense(ctx, ctx.body))],
  ['POST', /^\/incomes$/, perm(['incomes.create'], (ctx) => createIncome(ctx, ctx.body))],
  ['POST', /^\/production$/, modul(['proizvodstvo'], perm(['production.create'], (ctx) => createProduction(ctx, ctx.body)))],
  ['POST', /^\/sklad\/to-shop$/, perm(['sklad.move'], (ctx) => skladToShop(ctx, ctx.body))],
  ['POST', /^\/sklad\/edit$/, perm(['sklad.move'], (ctx) => skladEdit(ctx, ctx.body))],
  ['POST', /^\/shifts\/open$/, perm(['shift.open'], (ctx) => openShift(ctx, ctx.body))],
  ['POST', /^\/shifts\/cash$/, perm(['shift.cash'], (ctx) => createCashMove(ctx, ctx.body))],
  ['POST', /^\/shifts\/close$/, perm(['shift.open'], (ctx) => closeShift(ctx, ctx.body))],
  ['POST', /^\/customers$/, perm(['customers.create'], (ctx) => createCustomer(ctx, ctx.body))],
  ['POST', /^\/customers\/([^/]+)\/pay$/, perm(['debts.pay'], (ctx) => payDebt(ctx, ctx.params[0], ctx.body))],
  ['POST', /^\/deferred$/, perm(['pos.defer', 'deferred.manage'], (ctx) => addDeferred(ctx, ctx.body))],
  ['DELETE', /^\/deferred\/([^/]+)$/, perm(['deferred.manage'], (ctx) => removeDeferred(ctx, ctx.params[0]))],

  // ── Справочники и правки документов (версия 1.4.14) — те же права, что на сайте ──
  ['POST', /^\/products$/, perm(['products.create'], (ctx) => createProduct(ctx, ctx.body))],
  ['PATCH', /^\/products\/([^/]+)$/, perm(['products.edit'], (ctx) => updateProduct(ctx, ctx.params[0], ctx.body))],
  ['DELETE', /^\/products\/([^/]+)$/, perm(['products.delete'], (ctx) => deleteProduct(ctx, ctx.params[0]))],
  ['POST', /^\/categories$/, perm(['settings.categories'], (ctx) => createCategory(ctx, ctx.body))],
  ['PATCH', /^\/categories\/([^/]+)$/, perm(['settings.categories'], (ctx) => updateCategory(ctx, ctx.params[0], ctx.body))],
  ['DELETE', /^\/categories\/([^/]+)$/, perm(['settings.categories'], (ctx) => deleteCategory(ctx, ctx.params[0]))],
  // Типы товаров настраиваются там же, где категории
  ['POST', /^\/product-types$/, perm(['settings.categories'], (ctx) => createProductType(ctx, ctx.body))],
  ['PATCH', /^\/product-types\/([^/]+)$/, perm(['settings.categories'], (ctx) => updateProductType(ctx, ctx.params[0], ctx.body))],
  ['DELETE', /^\/product-types\/([^/]+)$/, perm(['settings.categories'], (ctx) => deleteProductType(ctx, ctx.params[0]))],
  ['POST', /^\/pay-services$/, perm(['settings.payServices'], (ctx) => createPayService(ctx, ctx.body))],
  ['DELETE', /^\/pay-services\/([^/]+)$/, perm(['settings.payServices'], (ctx) => deletePayService(ctx, ctx.params[0]))],
  ['POST', /^\/expense-categories$/, perm(['settings.expenseCategories'], (ctx) => createArticle(ctx, 'expense', ctx.body))],
  ['DELETE', /^\/expense-categories\/([^/]+)$/, perm(['settings.expenseCategories'], (ctx) => deleteArticle(ctx, 'expense', ctx.params[0]))],
  ['POST', /^\/income-categories$/, perm(['settings.incomeCategories'], (ctx) => createArticle(ctx, 'income', ctx.body))],
  ['DELETE', /^\/income-categories\/([^/]+)$/, perm(['settings.incomeCategories'], (ctx) => deleteArticle(ctx, 'income', ctx.params[0]))],
  ['POST', /^\/suppliers$/, perm(['suppliers.edit'], (ctx) => createSupplier(ctx, ctx.body))],
  // Поставщики с долгами из Excel (1.8.29): переход магазина со своей прежней программы
  ['POST', /^\/suppliers\/import$/, perm(['suppliers.edit'], (ctx) => importSuppliers(ctx, ctx.body))],
  ['PATCH', /^\/suppliers\/([^/]+)$/, perm(['suppliers.edit'], (ctx) => updateSupplier(ctx, ctx.params[0], ctx.body))],
  ['DELETE', /^\/suppliers\/([^/]+)$/, perm(['suppliers.delete'], (ctx) => deleteSupplier(ctx, ctx.params[0]))],
  ['POST', /^\/suppliers\/([^/]+)\/pay$/, perm(['suppliers.pay'], (ctx) => paySupplier(ctx, ctx.params[0], ctx.body))],
  ['DELETE', /^\/supplier-payments\/([^/]+)$/, perm(['suppliers.pay'], here('supplierpayment', (ctx) => removeSupplierPayment(ctx, ctx.params[0])))],
  ['DELETE', /^\/supplier-returns\/([^/]+)$/, perm(['arrivals.edit'], here('supplierreturn', (ctx) => deleteSupplierReturn(ctx, ctx.params[0])))],
  ['PATCH', /^\/expenses\/([^/]+)$/, perm(['expenses.edit'], here('expense', (ctx) => updateExpense(ctx, ctx.params[0], ctx.body)))],
  ['DELETE', /^\/expenses\/([^/]+)$/, perm(['expenses.edit'], here('expense', (ctx) => deleteExpense(ctx, ctx.params[0])))],
  ['PATCH', /^\/incomes\/([^/]+)$/, perm(['incomes.edit'], here('income', (ctx) => updateIncome(ctx, ctx.params[0], ctx.body)))],
  ['DELETE', /^\/incomes\/([^/]+)$/, perm(['incomes.edit'], here('income', (ctx) => deleteIncome(ctx, ctx.params[0])))],
  // Отменить внесение или изъятие — по праву на чужие смены, как на сайте
  ['DELETE', /^\/cash-moves\/([^/]+)$/, perm(['shift.others'], here('cashmove', (ctx) => deleteCashMove(ctx, ctx.params[0])))],
  // Приход для окна правки: на кассе есть — отсюда; давний — с сервера
  ['GET', /^\/arrivals\/([^/]+)$/, perm(['arrivals.view'], (ctx) => arrivalView(ctx.db, ctx.params[0]) || { __remote: true })],
  ['PATCH', /^\/arrivals\/([^/]+)$/, perm(['arrivals.edit'], here('arrival', (ctx) => updateArrival(ctx, ctx.params[0], ctx.body)))],
  ['DELETE', /^\/arrivals\/([^/]+)$/, perm(['arrivals.edit'], here('arrival', (ctx) => deleteArrival(ctx, ctx.params[0])))],

  // ── Инвентаризация без связи (версия 1.4.15) ──
  // Права — как у сервера (inventory.controller): смотреть, пересчитывать, применять.
  // Лист, которого на кассе нет (давний, применённый раньше срока журналов), — у сервера
  // ── Сотрудники и роли (версия 1.4.16) — права, как на сайте (с 1.8.48; до неё — только
  // владелец). Кого и кому можно, решают сами ops/team.mjs — теми же словами, что сервер ──
  ['GET', /^\/users$/, perm(['team.view'], (ctx) => usersList(ctx.db, ctx.user))],
  ['POST', /^\/users$/, perm(['team.edit'], (ctx) => createUser(ctx, ctx.body))],
  ['PATCH', /^\/users\/([^/]+)$/, perm(['team.edit'], (ctx) => updateUser(ctx, ctx.params[0], ctx.body))],
  ['DELETE', /^\/users\/([^/]+)$/, perm(['team.edit'], (ctx) => deleteUser(ctx, ctx.params[0]))],
  ['GET', /^\/roles$/, perm(['roles.view'], (ctx) => rolesList(ctx.db))],
  ['POST', /^\/roles$/, perm(['roles.edit'], (ctx) => createRole(ctx, ctx.body))],
  ['PATCH', /^\/roles\/([^/]+)$/, perm(['roles.edit'], (ctx) => updateRole(ctx, ctx.params[0], ctx.body))],
  ['DELETE', /^\/roles\/([^/]+)$/, perm(['roles.edit'], (ctx) => deleteRole(ctx, ctx.params[0]))],
  // Кому выдают зарплату — те же права, что у сервера (expenses.controller, staff)
  ['GET', /^\/expenses\/staff$/, perm(['expenses.create', 'expenses.edit'], (ctx) => staffList(ctx.db))],
  ['GET', /^\/inventory$/, perm(['inventory.view'], (ctx) => inventoriesList(ctx.db))],
  ['GET', /^\/inventory\/([^/]+)$/, perm(['inventory.view'], (ctx) => inventoryOne(ctx.db, ctx.params[0]) || { __remote: true })],
  ['POST', /^\/inventory$/, perm(['inventory.count'], (ctx) => createInventory(ctx, ctx.body))],
  ['PATCH', /^\/inventory\/([^/]+)$/, perm(['inventory.count'], here('inventory', (ctx) => saveCounts(ctx, ctx.params[0], ctx.body)))],
  ['POST', /^\/inventory\/([^/]+)\/apply$/, perm(['inventory.apply'], here('inventory', (ctx) => applyInventory(ctx, ctx.params[0], ctx.body)))],
  ['DELETE', /^\/inventory\/([^/]+)$/, perm(['inventory.count'], here('inventory', (ctx) => deleteInventory(ctx, ctx.params[0])))],
]

// ── Сначала сервер, без связи — касса ──
// История товара, карточка поставщика и поставщики товаров: у сервера все документы за всё время, а у кассы —
// за последние месяцы. Поэтому на связи отвечает сервер, а без связи — касса, по своим
// журналам, с пометкой local (окно покажет, что это данные компьютера)
const FALLBACK = [
  ['GET', /^\/products\/([^/]+)\/history$/, perm(['products.history'], (ctx) => productHistory(ctx.db, ctx.params[0], ctx.query, ctx.now, { complete: !!ctx.standalone }) || notThere('Товар не найден'))],
  ['GET', /^\/suppliers\/([^/]+)$/, perm(['suppliers.view'], (ctx) => supplierCard(ctx.db, ctx.params[0], { complete: !!ctx.standalone }) || notThere('Поставщик не найден'))],
  // Поставщик каждого товара (авто-заявка, 1.7.2): у сервера — по приходам за всё время
  ['GET', /^\/products\/suppliers$/, perm(['orders.view'], (ctx) => lastSuppliers(ctx.db))],
]
const notThere = (text) => {
  throw notFound(text)
}

const decode = (s) => {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

// Строка запроса → простой объект (как её видит сервер)
export function parseQuery(path) {
  const at = path.indexOf('?')
  const out = {}
  if (at < 0) return out
  for (const [k, v] of new URLSearchParams(path.slice(at + 1))) out[k] = v
  return out
}

function match(list, method, path) {
  const route = path.split('?')[0]
  for (const [m, re, handler] of list) {
    if (m !== method) continue
    const found = route.match(re)
    if (found) return { handler, params: found.slice(1).map(decode), query: parseQuery(path) }
  }
  return null
}

// Найти обработчик. Нет — значит запрос не для локальной базы
export const matchLocal = (method, path) => match(ROUTES, method, path)
// Запрос «сначала сервер»: без связи на него ответит касса
export const matchFallback = (method, path) => match(FALLBACK, method, path)
