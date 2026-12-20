-- ── Права «от А до Я» (1.8.48) ──
--
-- Роль хранит права списком ключей. Новые права появляются в «Ролях и правах», но в уже
-- заведённых ролях их нет — и то, что вчера работало, завтра перестало бы. Поэтому новое
-- право добавляется туда, где было соответствующее прежнее:
--   • выгрузка в Excel и печать списков были открыты всем — значит, всем ролям;
--   • «Сырьё» и «Склад сырья» открывались правом на товары, техкарта — правом их менять;
--   • объединить дубли можно было с правкой и удалением сразу;
--   • отчёт ОПУ открывался общим правом на отчёты;
--   • отменить действие в истории мог тот, кому она открыта;
--   • фискальный принтер настраивался там же, где чек.
--
-- Пин-код кассы, «стереть данные магазина», удаление смены, сотрудники и роли до 1.8.48
-- были «только владелец». Их никому не раздаём: владелец решит сам, кому их дать.
-- Та же миграция есть у кассы без интернета (desktop/src/local/schema.mjs).

UPDATE "Role" SET "permissions" = array_append("permissions", 'export.data')
  WHERE NOT ('export.data' = ANY("permissions"));

UPDATE "Role" SET "permissions" = array_append("permissions", 'raw.view')
  WHERE 'products.view' = ANY("permissions") AND NOT ('raw.view' = ANY("permissions"));

UPDATE "Role" SET "permissions" = array_append("permissions", 'raw.recipe')
  WHERE 'products.edit' = ANY("permissions") AND NOT ('raw.recipe' = ANY("permissions"));

UPDATE "Role" SET "permissions" = array_append("permissions", 'products.merge')
  WHERE 'products.edit' = ANY("permissions") AND 'products.delete' = ANY("permissions")
    AND NOT ('products.merge' = ANY("permissions"));

UPDATE "Role" SET "permissions" = array_append("permissions", 'reports.opu')
  WHERE 'reports.view' = ANY("permissions") AND NOT ('reports.opu' = ANY("permissions"));

UPDATE "Role" SET "permissions" = array_append("permissions", 'activity.delete')
  WHERE 'activity.view' = ANY("permissions") AND NOT ('activity.delete' = ANY("permissions"));

UPDATE "Role" SET "permissions" = array_append("permissions", 'settings.fiskal')
  WHERE 'settings.print' = ANY("permissions") AND NOT ('settings.fiskal' = ANY("permissions"));
