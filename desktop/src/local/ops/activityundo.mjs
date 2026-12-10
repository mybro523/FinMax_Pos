// ── Удаление записи из истории активности (1.8.34) ──
//
// Одна дверь на всё: окно просит «убери эту запись», а что это было — решается здесь.
//   • документ (чек, приход, расход, деньги в кассе) удаляется своим разделом: тем же
//     обработчиком, что и кнопка в журнале раздела, — с возвратом товара и денег;
//   • правка справочника отменяется: «заведено» — запись убирается, «изменено» —
//     возвращаются прежние значения из снимка «как было» (его снимает шлюз, до
//     обработчика: иначе прежние значения пропали бы вместе с ответом);
//   • чего касса сама не умеет (смена, списание, склад, погашение долга), уходит на
//     сервер — он это умеет (server/src/activity/docs.service.ts). Без сервера такую
//     запись можно только убрать из истории.
//
// После удачного удаления документа его строки журнала снимаются: следов не остаётся ни
// в деньгах, ни здесь. У отменённой правки справочника снимается её строка.
import { activityRow, DOC_SECTIONS, dropActivityRow, dropDoc, REF_TABLES } from '../activity.mjs'
import { bad, notFound } from '../db.mjs'
import { fromCents } from '../money.mjs'
import { addDeferred, removeDeferred } from './deferred.mjs'
import { createProduct, deleteProduct, fieldsFromRow, updateProduct } from './products.mjs'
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
} from './refs.mjs'
import { createSupplier, deleteSupplier, updateSupplier } from './supplierops.mjs'
import { deleteRole, deleteUser } from './team.mjs'

// Тексты отказов. У каждого — что можно сделать вместо отмены: окно предлагает убрать
// строку из истории, не трогая данные
const NO_SNIMOK = 'Эта запись сделана до обновления программы: прежних значений у кассы нет. Строку можно убрать из истории.'
const NE_UMEEM = 'Такую запись касса вернуть не может — это делает сервер магазина. Строку можно убрать из истории.'
const SOLO = 'Без сервера такую запись вернуть нельзя. Строку можно убрать из истории.'
const NO_DOC = 'У этой записи нет номера документа — вернуть её нечем. Строку можно убрать из истории.'

// Раздел документа → адрес, по которому его удаляют. Те же адреса, что у кнопок в
// журналах разделов: правила удаления (возврат партий, пересчёт смены) не повторяются
const DOC_PUT = {
  sale: (id) => `/sales/${id}`,
  return: (id) => `/returns/${id}`,
  arrival: (id) => `/arrivals/${id}`,
  expense: (id) => `/expenses/${id}`,
  income: (id) => `/incomes/${id}`,
  cashmove: (id) => `/cash-moves/${id}`,
  supplierpayment: (id) => `/supplier-payments/${id}`,
  supplierreturn: (id) => `/supplier-returns/${id}`,
  inventory: (id) => `/inventory/${id}`,
  production: (id) => `/production/${id}`,
  writeoff: (id) => `/writeoffs/${id}`,
  sklad: (id) => `/sklad/moves/${id}`,
  shift: (id) => `/shifts/${id}`,
  debtpay: (id) => `/payments/${id}`,
}

// Справочники: чем отменить каждое из трёх действий.
//   del   — «заведено»: убрать запись;
//   back  — «изменено»: вернуть прежние значения;
//   again — «удалено»: завести заново, с ПРЕЖНИМ номером (на номер ссылаются документы).
// Форма запроса собирается из снимка — обработчики те же, что у окна, со всеми проверками
const SPRAVOCHNIKI = {
  product: {
    del: (ctx, id) => deleteProduct(ctx, id),
    back: (ctx, id, was) => updateProduct(ctx, id, tovar(was)),
    again: (ctx, was) => createProduct(ctx, tovar(was), { id: was.id }),
  },
  category: {
    del: (ctx, id) => deleteCategory(ctx, id),
    back: (ctx, id, was) => updateCategory(ctx, id, { name: was.name, noExpiry: !!was.noExpiry }),
    again: (ctx, was) => createCategory(ctx, { name: was.name, noExpiry: !!was.noExpiry }, { id: was.id }),
  },
  producttype: {
    del: (ctx, id) => deleteProductType(ctx, id),
    back: (ctx, id, was) => updateProductType(ctx, id, { name: was.name, analogs: !!was.analogs }),
    again: (ctx, was) => createProductType(ctx, { name: was.name, analogs: !!was.analogs }, { id: was.id }),
  },
  payservice: {
    del: (ctx, id) => deletePayService(ctx, id),
    again: (ctx, was) => createPayService(ctx, { name: was.name }, { id: was.id }),
  },
  expensecategory: {
    del: (ctx, id) => deleteArticle(ctx, 'expense', id),
    again: (ctx, was) => createArticle(ctx, 'expense', { name: was.name }, { id: was.id }),
  },
  incomecategory: {
    del: (ctx, id) => deleteArticle(ctx, 'income', id),
    again: (ctx, was) => createArticle(ctx, 'income', { name: was.name }, { id: was.id }),
  },
  supplier: {
    del: (ctx, id) => deleteSupplier(ctx, id),
    back: (ctx, id, was) => updateSupplier(ctx, id, { name: was.name, phone: was.phone || '', note: was.note || '' }),
    again: (ctx, was) =>
      createSupplier(ctx, { name: was.name, phone: was.phone || '', note: was.note || '', openingDebt: was.openingDebtC ? fromCents(was.openingDebtC) : 0 }, { id: was.id }),
  },
  deferred: {
    del: (ctx, id) => removeDeferred(ctx, id),
    // Отложенный штрихкод узнают по самому штрихкоду, а не по номеру
    again: (ctx, was) => addDeferred(ctx, { barcode: was.barcode }),
  },
  // Сотрудник и роль: лишнего можно убрать, а прежний пароль и права касса не хранит —
  // их правку отменяют на сайте
  user: { del: (ctx, id) => deleteUser(ctx, id) },
  role: { del: (ctx, id) => deleteRole(ctx, id) },
}

// Карточка товара из снимка: поля — как их присылает окно, плюс техкарта (1.8.33)
const tovar = (was) => ({ ...fieldsFromRow(was), ...(Array.isArray(was?.recipe) ? { recipe: was.recipe } : {}) })

// Сами данные справочников, которые касса не ведёт (покупатели), удаляет сервер: запрос
// уходит к нему тем же способом, что у давнего документа
const REF_PUT = { customer: (id) => `/customers/${id}` }

// Этих удалений главный от соседней кассы не принимает (REG_OPS в gateway.mjs): сделанное
// здесь до него не дошло бы, и цифры магазина разошлись. Удаляют такое на главном
const NE_S_KASSY = new Set(['sale', 'return', 'production', 'inventory'])
const NA_GLAVNOM = 'Такие записи удаляют на главном компьютере магазина'

const glagolOf = (kind) => String(kind || '').split('.').pop()

// Убрать запись истории: номер — строки журнала, а не документа. ?row=1 — убрать только
// строку, ничего не меняя в данных
export function undoActivity(ctx, id, matchLocal) {
  const row = activityRow(ctx.db, id)
  if (!row) throw notFound('Запись не найдена')
  if (String(ctx.query?.row ?? '') === '1') return dropActivityRow(ctx.db, id)
  if (DOC_SECTIONS.has(row.section)) return udalitDokument(ctx, row, matchLocal)
  const data = otmenitPravku(ctx, row)
  // Отменяет сервер — строку снимем, когда он подтвердит (шлюз, __dropRow)
  if (data && data.__remote) return { ...data, __dropRow: row.id }
  dropActivityRow(ctx.db, row.id)
  return data
}

// ── Документ ──
// Удаляем его тем же обработчиком, что и раздел. Документа на кассе нет (давний) или
// касса таких не удаляет — просим сервер и снимаем здесь строки журнала о нём
function udalitDokument(ctx, row, matchLocal) {
  const put = DOC_PUT[row.section]
  if (!put || !row.docId) throw bad(NO_DOC)
  if (ctx.register && NE_S_KASSY.has(row.section)) throw bad(NA_GLAVNOM)
  const put1 = put(row.docId)
  const found = matchLocal('DELETE', put1)
  const serveru = () => {
    if (ctx.standalone) throw bad(SOLO)
    return { __remote: true, __path: put1, __dropDoc: row.docId }
  }
  if (!found) return serveru()
  const data = found.handler({ ...ctx, params: found.params, query: found.query, body: null })
  if (data && (data.__remote || data.__deep)) return serveru()
  dropDoc(ctx.db, row.docId)
  return data
}

// ── Правка справочника ──
function otmenitPravku(ctx, row) {
  const spec = SPRAVOCHNIKI[row.section]
  const glagol = glagolOf(row.kind)
  const id = row.docId
  if (!id) throw bad(NO_DOC)
  if (glagol === 'create') {
    if (spec?.del) return spec.del(ctx, id)
    const put = REF_PUT[row.section]
    if (!put || ctx.standalone) throw bad(ctx.standalone ? SOLO : NE_UMEEM)
    return { __remote: true, __path: put(id) }
  }
  // Прежние значения берутся только из снимка: угадывать их нельзя
  if (!REF_TABLES[row.section] || !(glagol === 'delete' ? spec?.again : spec?.back)) throw bad(NE_UMEEM)
  if (!row.before) throw bad(NO_SNIMOK)
  return glagol === 'delete' ? spec.again(ctx, row.before) : spec.back(ctx, id, row.before)
}
