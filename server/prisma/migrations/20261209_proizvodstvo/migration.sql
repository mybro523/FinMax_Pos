-- ── Выпуск продукции (1.8.33) ──
-- Товар с техкаркой можно делать заранее: сырьё списывается при выпуске, а готовое
-- встаёт на остаток магазина. Признак recipeMode говорит, когда уходит сырьё:
--   'sale'       — как было с 1.8.5: товар собирается в момент продажи, своего остатка нет;
--   'production' — товар делают выпуском: свой остаток есть, сырьё ушло раньше.
-- Все нынешние товары остаются на 'sale' — поведение магазинов не меняется.

ALTER TABLE "Product" ADD COLUMN "recipeMode" TEXT NOT NULL DEFAULT 'sale';

CREATE TABLE "Production" (
    "id" TEXT NOT NULL,
    "clientId" TEXT,
    "date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT,
    "productId" TEXT,
    "name" TEXT NOT NULL,
    "units" INTEGER NOT NULL,
    "src" TEXT NOT NULL DEFAULT 'sklad',
    "cost" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "note" TEXT NOT NULL DEFAULT '',
    "expiryDate" TIMESTAMP(3),
    "items" JSONB NOT NULL DEFAULT '[]',

    CONSTRAINT "Production_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Production_clientId_key" ON "Production"("clientId");
CREATE INDEX "Production_date_idx" ON "Production"("date");
CREATE INDEX "Production_productId_idx" ON "Production"("productId");

ALTER TABLE "Production" ADD CONSTRAINT "Production_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Production" ADD CONSTRAINT "Production_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ── Журнал изменений: выпуски доходят до программы для Windows ──
-- Функция журнала заведена в схеме магазина миграцией 20261004 (sync_log_change)
DROP TRIGGER IF EXISTS "Production_sync_log" ON "Production";
CREATE TRIGGER "Production_sync_log" AFTER INSERT OR UPDATE OR DELETE ON "Production"
  FOR EACH ROW EXECUTE FUNCTION "sync_log_change"();
