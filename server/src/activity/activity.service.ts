import { Injectable } from '@nestjs/common'
import { Prisma } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { Zapis } from './describe'

// ── История активности (1.8.26) ──
//
// Журнал всего, что делали в магазине. Пишется сам, из перехватчика: обычные разделы о
// нём ничего не знают. Два правила, на которых всё держится:
//   • удачная запись (POST/PATCH) — строка в журнал;
//   • удачное удаление документа — не новая строка, а СНЯТИЕ всех строк про этот документ.
// Поэтому в журнале только то, что сейчас есть на самом деле: удалили ошибочный расход —
// он исчез и из денег, и отсюда, следов не осталось (так просил владелец).
//
// Журнал — вспомогательный: его сбой не должен ронять саму продажу или приход. Поэтому
// запись идёт в стороне и свои ошибки проглатывает.

// Сколько строк отдаём за раз: журнал листают, а не грузят целиком
export const STRANICA = 100
export const MAX_STRANICA = 500

export type Otbor = {
  from?: string
  to?: string
  section?: string
  userId?: string
  q?: string
  before?: string
  limit?: number
}

@Injectable()
export class ActivityService {
  constructor(private prisma: PrismaService) {}

  // Записать действие. Ошибку журнала глотаем: из-за неё запрос падать не должен
  async log(z: Zapis, user: { id?: string | null; name?: string }) {
    try {
      await this.prisma.activityLog.create({
        data: {
          userId: user?.id || null,
          userName: user?.name || '',
          kind: z.kind,
          section: z.section,
          docId: z.docId,
          title: z.title,
          amount: z.amount === null ? null : new Prisma.Decimal(z.amount),
        },
      })
    } catch {
      /* журнал не важнее продажи */
    }
  }

  // Документ удалили — его следов в журнале быть не должно
  async dropDoc(docId: string) {
    try {
      await this.prisma.activityLog.deleteMany({ where: { docId } })
    } catch {
      /* см. log */
    }
  }

  // Страница журнала, свежие первыми. before — «отдать то, что старее этой строки»
  async list(o: Otbor) {
    const limit = Math.min(Math.max(Number(o.limit) || STRANICA, 1), MAX_STRANICA)
    const where: Prisma.ActivityLogWhereInput = {}
    const at: Prisma.DateTimeFilter = {}
    if (o.from) at.gte = new Date(o.from)
    if (o.to) at.lte = new Date(o.to)
    if (at.gte || at.lte) where.at = at
    if (o.section) where.section = o.section
    if (o.userId) where.userId = o.userId
    if (o.q) where.title = { contains: String(o.q).trim(), mode: 'insensitive' }
    // Листаем по времени и номеру: у записей одной миллисекунды порядок всё равно един
    if (o.before) {
      const edge = await this.prisma.activityLog.findUnique({ where: { id: o.before } })
      if (edge) where.OR = [{ at: { lt: edge.at } }, { at: edge.at, id: { lt: edge.id } }]
    }
    const rows = await this.prisma.activityLog.findMany({
      where,
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    })
    const more = rows.length > limit
    return { rows: rows.slice(0, limit), more }
  }
}
