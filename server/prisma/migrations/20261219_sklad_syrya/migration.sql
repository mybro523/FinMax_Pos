-- ── Склад сырья: сырьё со склада переезжает в «Сырьё» (19.12.2026, версия 1.8.43) ──
--
-- Решение владельца. Приход готового товара (торта) теперь списывает сырьё из РАБОЧЕГО
-- запаса — того самого раздела меню «Сырьё», а не со склада: владелец видел мешки муки
-- на экране «Сырья», а приход торта говорил «не хватает на складе». Склад сырья стал
-- отдельным разделом-запасом («Склад сырья»), из него переносят в работу руками.
--
-- Поэтому сырьё, которое сейчас лежит на складе, разом переезжает в работу: иначе после
-- обновления приход торта перестал бы находить сырьё там, где оно лежит.
--
-- Партия сохраняет свой id. Это не косметика: такая же миграция есть в программе для
-- Windows (desktop/src/local/schema.mjs). Касса без связи переложит партии у себя сама,
-- а когда связь появится — журнал изменений принесёт ровно те же id, и партия
-- обновится, а не задвоится.
--
-- ВАЖНО: прежним программам миграция не мешает — и партии магазина, и остаток карточки
-- у них были всегда; меняется только то, в какой таблице лежит сырьё.

-- 1) Партии сырья со склада становятся партиями магазина: та же цена, тот же срок,
--    тот же приход и тот же id
INSERT INTO "Batch" ("id", "productId", "expiryDate", "units", "cost", "arrivalId", "note", "createdAt")
SELECT b."id", b."productId", b."expiryDate", b."units", b."cost", b."arrivalId", '', b."createdAt"
FROM "SkladBatch" b
JOIN "Product" p ON p."id" = b."productId"
WHERE p."forSale" = false;

-- 2) Остаток карточки — на столько же штук больше. Остаток хранится как целые упаковки
--    плюс штуки сверх (stock, looseUnits), поэтому пересчитываем через общее число штук.
--    Справа от = в PostgreSQL стоят СТАРЫЕ значения строки — оба поля считаются от них
UPDATE "Product" p SET
  "stock" = (p."stock" * GREATEST(p."unitsPerPack", 1) + p."looseUnits" + s."units") / GREATEST(p."unitsPerPack", 1),
  "looseUnits" = (p."stock" * GREATEST(p."unitsPerPack", 1) + p."looseUnits" + s."units") % GREATEST(p."unitsPerPack", 1)
FROM (SELECT "productId", SUM("units")::int AS "units" FROM "SkladBatch" GROUP BY "productId") s
WHERE s."productId" = p."id" AND p."forSale" = false AND s."units" <> 0;

-- 3) Со склада эти партии уходят: на складе товаров сырья больше нет
DELETE FROM "SkladBatch" b USING "Product" p
WHERE p."id" = b."productId" AND p."forSale" = false;
