import { Prisma } from '@prisma/client'
import { TX_LONG } from '../common/tx'

// ── Поставщики из Excel (04.12.2026) ──
//
// Магазин переходит на FinMax со своей прежней программы, и список поставщиков с долгами у
// него уже выгружен в Excel. Файл разбирает окно (client/src/lib/importPostavshikov.js):
// находит колонки по шапке, отбрасывает строку итога и повторы. Сюда приходит готовый
// список — но он пришёл по сети, поэтому всё проверяется заново: длины, числа, повторы.
//
// Поставщика с таким же названием НЕ трогаем (решение владельца 04.12.2026): его долг и
// история приходов важнее того, что написано в файле. Такие строки считаются отдельно, и
// панель показывает их числом — видно, что файл загрузился не целиком и почему.
//
// Долг из файла кладётся и в openingDebt, и в debt — ровно как при обычном заведении
// поставщика (suppliers.service.create): «долг на момент заведения».
//
// Всё одной транзакцией: либо загрузилось всё, либо ничего — половина списка долгов хуже,
// чем его отсутствие.

export const MAX_IMPORT_SUPPLIERS = 5000
// Деньги в базе — до 9 999 999 999,99 (как в DTO поставщика)
const MAX_MONEY = 9_999_999_999.99

export type SupplierRow = { name?: unknown; phone?: unknown; openingDebt?: unknown }

const str = (v: unknown, max: number) =>
  String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)

// Долг: только положительное число до копеек. Пусто, ноль, минус и мусор — поставщик без долга
const money = (v: unknown) => {
  const n = Number(v)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.min(Math.round(n * 100) / 100, MAX_MONEY)
}

export type ImportSuppliersResult = { created: number; existed: number; dropped: number }
export type CleanRow = { name: string; phone: string; openingDebt: number }

// Разбор списка — отдельно от записи: его проверяют тесты без базы (test/import-suppliers.test.js)
export function cleanSuppliers(items: unknown): { rows: CleanRow[]; dropped: number } {
  const rows: CleanRow[] = []
  const seen = new Set<string>()
  let dropped = 0
  for (const raw of Array.isArray(items) ? items : []) {
    const r = (raw || {}) as SupplierRow
    const name = str(r.name, 120)
    if (!name) {
      dropped++
      continue
    }
    const key = name.toLowerCase()
    if (seen.has(key) || rows.length >= MAX_IMPORT_SUPPLIERS) {
      dropped++
      continue
    }
    seen.add(key)
    rows.push({ name, phone: str(r.phone, 60), openingDebt: money(r.openingDebt) })
  }
  return { rows, dropped }
}

// prisma — клиент магазина (у панели — через runInTenant, у самого магазина — его обычный)
export async function importSuppliers(prisma: Prisma.TransactionClient | any, items: unknown[]): Promise<ImportSuppliersResult> {
  const { rows, dropped } = cleanSuppliers(items)
  if (!rows.length) return { created: 0, existed: 0, dropped }

  return prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const have = await tx.supplier.findMany({ select: { name: true } })
    const busy = new Set(have.map((s) => s.name.trim().toLowerCase()))
    const fresh = rows.filter((r) => !busy.has(r.name.toLowerCase()))
    if (fresh.length) {
      await tx.supplier.createMany({
        data: fresh.map((r) => ({
          name: r.name,
          phone: r.phone,
          openingDebt: new Prisma.Decimal(r.openingDebt),
          debt: new Prisma.Decimal(r.openingDebt),
        })),
      })
    }
    return { created: fresh.length, existed: rows.length - fresh.length, dropped }
  }, TX_LONG)
}
