-- ── Доллар в цене товара (1.8.37) ──
-- Товар можно продавать по доллару: его розничная цена живёт в долларах (Product.priceUsd),
-- а price (сомони) остаётся снимком по курсу последнего прихода — по нему печатают ценники
-- и считают стоимость остатка. На кассе цена пересчитывается по курсу чека.
--
-- Чек после этого может быть сразу в двух валютах: сомониевые строки считаются в
-- total/cost/profit, долларовые — в totalUsd/costUsd/profitUsd, в долларах. Складывать их
-- нельзя: это разные деньги и разные ящики, поэтому и оплачиваются они отдельно
-- (payment и paymentUsd). У строки чека в долларах только цена и скидка; себестоимость всегда
-- в сомони — товар куплен за сомони.
-- (payment и paymentUsd). rate — курс на момент чека: по нему считается возврат и по нему
-- отчёты показывают долларовую выручку в сомони.
--
-- Всё, что было до этого, остаётся в сомони: пустая валюта — прежнее поведение.

ALTER TABLE "Product" ADD COLUMN "priceUsd" DECIMAL(12,2);

ALTER TABLE "ArrivalItem" ADD COLUMN "currency" TEXT NOT NULL DEFAULT '';
ALTER TABLE "ArrivalItem" ADD COLUMN "rate" DECIMAL(12,4);
ALTER TABLE "ArrivalItem" ADD COLUMN "priceUsd" DECIMAL(12,2);

ALTER TABLE "SaleItem" ADD COLUMN "currency" TEXT NOT NULL DEFAULT '';

ALTER TABLE "Sale" ADD COLUMN "totalUsd" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "Sale" ADD COLUMN "costUsd" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "Sale" ADD COLUMN "profitUsd" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "Sale" ADD COLUMN "rate" DECIMAL(12,4);
ALTER TABLE "Sale" ADD COLUMN "paymentUsd" TEXT;

ALTER TABLE "Shift" ADD COLUMN "openingCashUsd" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "Shift" ADD COLUMN "salesUsd" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "Shift" ADD COLUMN "salesCashUsd" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "Shift" ADD COLUMN "salesCardUsd" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "Shift" ADD COLUMN "salesTransferUsd" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "Shift" ADD COLUMN "profitUsd" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "Shift" ADD COLUMN "expectedCashUsd" DECIMAL(12,2) NOT NULL DEFAULT 0;
