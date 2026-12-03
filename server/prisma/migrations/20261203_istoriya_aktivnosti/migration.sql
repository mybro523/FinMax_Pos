-- ── История активности, версия 1.8.26 ──
-- Единый журнал всего, что делали в магазине: документы (продажа, приход, расход, касса)
-- и правки справочников (цена товара, сотрудник, категория). По нему владелец находит
-- ошибочную запись и удаляет её; вместе с документом уходят и его строки журнала.

CREATE TABLE "ActivityLog" (
    "id" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT,
    "userName" TEXT NOT NULL DEFAULT '',
    "kind" TEXT NOT NULL,
    "section" TEXT NOT NULL DEFAULT '',
    "docId" TEXT,
    "title" TEXT NOT NULL DEFAULT '',
    "amount" DECIMAL(12,2),

    CONSTRAINT "ActivityLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ActivityLog_at_idx" ON "ActivityLog"("at");
CREATE INDEX "ActivityLog_docId_idx" ON "ActivityLog"("docId");
CREATE INDEX "ActivityLog_section_at_idx" ON "ActivityLog"("section", "at");
