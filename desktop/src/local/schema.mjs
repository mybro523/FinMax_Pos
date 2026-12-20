// ── Устройство локальной базы ──
//
// Правки схемы только дописываются в конец списка: каждая запись — один шаг от
// прежней версии к следующей. База помнит, сколько шагов уже сделано, и при запуске
// новой версии программы проходит недостающие. Менять уже выпущенный шаг нельзя:
// на компьютерах магазинов он выполнен, и второй раз не выполнится.

// ── База магазина ──
// В ней всё, с чем работает касса без интернета. Три правила, на которых она стоит.
//
// 1. Остаток НЕ перезаписывается. Товар лежит партиями — как на сервере: у каждой
//    свой срок годности и своя закупочная цена. У партии два числа: сколько штук
//    было по словам сервера (sUnits) и сколько сейчас с учётом сделанного на этой
//    кассе (units). Всё сделанное здесь и ещё не принятое сервером записано журналом
//    движений (stock_moves). Пришёл свежий остаток с сервера — берём его за основу
//    и проигрываем журнал поверх. Иначе два источника правды затирали бы друг друга:
//    касса присылала бы «поставь остаток 5», пока вторая касса продаёт тот же товар.
//
// 2. С долгом клиента то же самое: что сказал сервер (sDebtC), журнал своих
//    изменений (debt_moves) и итог (debtC).
//
// 3. Документы (чек, возврат, приход, списание, погашение долга, смена) лежат в
//    одной таблице docs в том самом виде, в каком их отдаёт сервер. Интерфейс один
//    на сайт и программу и ждёт именно этот вид; хранить его как есть — значит
//    не переводить туда-обратно и не ошибиться в переводе.
export const PHARMACY_SCHEMA = [
  `
  CREATE TABLE products (
    id TEXT PRIMARY KEY,
    -- Место в списке сервера: он отдаёт товары по алфавиту со своими правилами
    -- сравнения букв, и повторять их здесь незачем — проще запомнить порядок
    ord INTEGER NOT NULL DEFAULT 0,
    name TEXT NOT NULL,
    barcode TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Прочее',
    priceC INTEGER NOT NULL DEFAULT 0,
    minStock INTEGER NOT NULL DEFAULT 5,
    unit TEXT NOT NULL DEFAULT 'уп',
    unitsPerPack INTEGER NOT NULL DEFAULT 1,
    dosage TEXT NOT NULL DEFAULT '',
    analogIds TEXT NOT NULL DEFAULT '[]',
    createdAt TEXT NOT NULL,
    -- Закупочная цена упаковки и ближайший срок годности: что сказал сервер (s…)
    -- и что получается с учётом приходов и продаж, сделанных здесь
    sCostC INTEGER NOT NULL DEFAULT 0,
    costC INTEGER NOT NULL DEFAULT 0,
    sExpiry TEXT,
    expiryDate TEXT,
    -- Сколько штук продано сверх того, что было: вторая касса успела продать тот же
    -- товар, пока эта работала без связи. Считается при проигрывании журнала
    oversold INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX products_barcode ON products(barcode);
  CREATE INDEX products_ord ON products(ord);

  CREATE TABLE batches (
    id TEXT PRIMARY KEY,
    productId TEXT NOT NULL,
    units INTEGER NOT NULL DEFAULT 0,
    -- Пусто — партию завели здесь (приход или возврат без связи), сервер о ней не знает
    sUnits INTEGER,
    costC INTEGER NOT NULL DEFAULT 0,
    expiryDate TEXT,
    arrivalId TEXT,
    note TEXT NOT NULL DEFAULT '',
    createdAt TEXT NOT NULL
  );
  CREATE INDEX batches_product ON batches(productId);

  CREATE TABLE categories (
    id TEXT PRIMARY KEY,
    ord INTEGER NOT NULL DEFAULT 0,
    name TEXT NOT NULL,
    noExpiry INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL
  );

  CREATE TABLE customers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    sDebtC INTEGER NOT NULL DEFAULT 0,
    debtC INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL,
    -- 1 — клиент заведён на этой кассе и сервер о нём ещё не знает
    local INTEGER NOT NULL DEFAULT 0
  );

  -- Отложенные штрихкоды. sync: synced — как на сервере; pending — добавлен здесь;
  -- deleted — убран здесь (строка остаётся, пока сервер не узнает, иначе при
  -- следующей сверке штрихкод «воскрес» бы)
  CREATE TABLE deferred (
    id TEXT PRIMARY KEY,
    barcode TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    sync TEXT NOT NULL DEFAULT 'synced'
  );
  CREATE INDEX deferred_barcode ON deferred(barcode);

  -- Журнал движений товара, сделанных на этой кассе. Записан так, чтобы движение
  -- можно было проиграть заново поверх свежего остатка с сервера: не «из какой
  -- партии взяли», а «сколько и по какому правилу» — партию выберет тот же порядок,
  -- что и на сервере (сначала ближайший срок).
  CREATE TABLE stock_moves (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    opId TEXT NOT NULL,
    productId TEXT NOT NULL,
    kind TEXT NOT NULL,
    -- Штук: плюс — пришло, минус — ушло
    units INTEGER NOT NULL,
    -- Продажа берёт только годное, списание — любое
    skipExpired INTEGER NOT NULL DEFAULT 0,
    -- Для пришедшего товара: цена упаковки, срок и приход, которым заведена партия
    costC INTEGER,
    expiryDate TEXT,
    arrivalId TEXT,
    note TEXT NOT NULL DEFAULT '',
    -- Для прихода: сколько упаковок товара пришло и на какую сумму. По ним заново
    -- считается средняя закупочная цена. Сумма — текстом: она точная, без округления
    wPacks INTEGER,
    wValue TEXT,
    createdAt TEXT NOT NULL,
    synced INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX stock_moves_pending ON stock_moves(seq) WHERE synced = 0;
  CREATE INDEX stock_moves_op ON stock_moves(opId);

  -- Журнал изменений долга, в дирамах: плюс — продали в долг, минус — погасил
  -- или вернул товар
  CREATE TABLE debt_moves (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    opId TEXT NOT NULL,
    customerId TEXT NOT NULL,
    deltaC INTEGER NOT NULL,
    kind TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    synced INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX debt_moves_pending ON debt_moves(customerId) WHERE synced = 0;
  CREATE INDEX debt_moves_op ON debt_moves(opId);

  -- Документы. kind: sale | return | arrival | writeoff | payment | shift.
  -- sync: synced — пришёл с сервера или уже принят им; pending — сделан здесь и ждёт
  -- отправки; rejected — сервер не принял (остаётся на виду, пока с ним не разберутся).
  CREATE TABLE docs (
    kind TEXT NOT NULL,
    id TEXT NOT NULL,
    date TEXT NOT NULL,
    shiftId TEXT,
    saleId TEXT,
    clientId TEXT,
    -- На какой кассе открыта смена: у каждой кассы своя
    deviceId TEXT,
    closedAt TEXT,
    body TEXT NOT NULL,
    sync TEXT NOT NULL DEFAULT 'synced',
    PRIMARY KEY (kind, id)
  );
  CREATE INDEX docs_date ON docs(kind, date);
  CREATE INDEX docs_shift ON docs(kind, shiftId);
  CREATE INDEX docs_sale ON docs(kind, saleId);
  CREATE INDEX docs_sync ON docs(sync) WHERE sync <> 'synced';
  -- Ключ повтора: один и тот же чек или возврат второй раз не записывается
  CREATE UNIQUE INDEX docs_client ON docs(kind, clientId) WHERE clientId IS NOT NULL;

  -- Очередь на отправку. Каждая операция — одна строка со своим номером (id), по
  -- которому сервер узнаёт повтор. seq задаёт порядок: возврат не может уйти раньше
  -- чека, по которому он оформлен.
  CREATE TABLE outbox (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    type TEXT NOT NULL,
    -- Кто сделал: учётная запись сотрудника
    accountId TEXT,
    payload TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    nextTryAt TEXT,
    error TEXT
  );
  CREATE INDEX outbox_state ON outbox(state, seq);
  `,
  // 2. Расходы магазина (версия 1.0.1). Сами расходы лежат в docs, как списания
  // (kind = expense); их статьи — отдельным списком.
  //
  // И отметка разделов владельца сбрасывается. Расходы и статьи сервер отдаёт только
  // владельцу и только с этой версии: по прежней отметке «докуда получили» касса не
  // увидела бы ни готовых статей, ни расходов, внесённых до обновления программы.
  // Без отметки владелец при первом же обмене получает всё заново — один раз.
  `
  CREATE TABLE expense_categories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    createdAt TEXT NOT NULL DEFAULT ''
  );
  DELETE FROM meta WHERE key = 'wcursor';
  `,
  // 3. Поставщики и сервисы перевода (версия 1.0.2). Внесения и изъятия наличных и
  // оплаты поставщикам лежат в docs (kind = cashmove, supplierpayment).
  //
  // Отметки обмена сбрасываются обе: поставщиков и сервисы сервер отдаёт всем, но
  // касса прежней версии их не брала, а по отметке «докуда получили» они уже прошли.
  // Без отметок касса при первом обмене получает всё заново — один раз.
  //
  // sDebtC — долг по словам сервера, в дирамах. NULL — сервер его не присылал: запись
  // получал кассир, а ему долги не показывают
  `
  CREATE TABLE suppliers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    openingDebtC INTEGER,
    sDebtC INTEGER,
    createdAt TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE pay_services (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    ord INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL DEFAULT ''
  );
  DELETE FROM meta WHERE key IN ('cursor', 'wcursor');
  `,
  `
  -- Фото товара: сжатый кадр строкой, как прислал сервер (пусто — фото нет)
  ALTER TABLE products ADD COLUMN image TEXT;
  `,
  `
  -- Сводке «Долги поставщикам» нужен счётчик долговых приходов и без связи.
  -- NULL — сервер его не присылал (запись получал кассир, деньги не его)
  ALTER TABLE suppliers ADD COLUMN debtArrivals INTEGER;
  `,
  // Тип товара (медицинский, продукты…) — названием, как категория, и список типов:
  // карточка товара показывает тип и без связи. Отметки обмена сбрасываются: касса
  // прежней версии ни типов, ни списка не брала, а по отметке «докуда получили» они
  // уже прошли. Один раз касса получит всё заново
  `
  ALTER TABLE products ADD COLUMN type TEXT NOT NULL DEFAULT '';
  CREATE TABLE product_types (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    analogs INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL DEFAULT ''
  );
  DELETE FROM meta WHERE key IN ('cursor', 'wcursor');
  `,
  // Доходы вне продаж (версия 1.4.0). Сами доходы лежат в docs (kind = income), как
  // расходы; их статьи — отдельным списком. Отметки обмена сбрасываются: статьи сервер
  // завёл миграцией, и по прежней отметке «докуда получили» касса их уже не увидела бы
  `
  CREATE TABLE income_categories (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    createdAt TEXT NOT NULL DEFAULT ''
  );
  DELETE FROM meta WHERE key IN ('cursor', 'wcursor');
  `,
  // ── Обмен кассами по местной сети (версия 1.4.0) ──
  // Кассы одного магазина передают друг другу сделанное без интернета — по кабелю,
  // через роутер (local/lan.mjs). Журнал lan_log — всё, что эта касса может отдать
  // соседям: свои операции и чужие, пришедшие от других касс, по порядку (seq).
  // Чужая операция ложится в базу поверх данных сервера, как своя неотправленная:
  // документы с пометкой sync = 'peer', движения остатка и долга с её номером. Когда
  // сервер её принял (её касса отправила), пометки снимаются; отверг — всё убирается.
  //
  // lan_docs — какие документы положила чужая операция: по ним видно, что сервер
  // прислал её документ, а значит, принял её.
  // lan_peers — соседние кассы: где они и докуда журналы друг друга уже передали.
  // lan_manual — адреса, вписанные вручную, если кассы не нашли друг друга сами
  `
  CREATE TABLE lan_log (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    -- Номер операции; у отметки о её судьбе — 'fate:' и номер
    id TEXT NOT NULL UNIQUE,
    -- op — операция; fate — что о ней сказал сервер её кассе
    kind TEXT NOT NULL,
    -- Касса, на которой операцию сделали
    origin TEXT NOT NULL,
    -- У отметки о судьбе — о какой операции речь
    opId TEXT,
    type TEXT NOT NULL DEFAULT '',
    accountId TEXT,
    createdAt TEXT NOT NULL,
    -- Что операция сделала (документы, движения) или что сказал сервер — текстом JSON
    body TEXT NOT NULL,
    -- Есть ли в ней данные, которые видит не каждый (расходы, доходы, списания)
    wide INTEGER NOT NULL DEFAULT 0,
    -- Пришла урезанной: без данных, которые этой кассе не положены
    redacted INTEGER NOT NULL DEFAULT 0,
    -- own — своя; applied — чужая, лежит поверх данных сервера; confirmed — сервер её
    -- принял; rejected — отверг; expired — так и не дошла до сервера за срок
    state TEXT NOT NULL DEFAULT 'own',
    -- Своя операция: что сказал о ней сервер (ok | rejected), уже передано соседям
    fate TEXT,
    -- Чужая операция: её касса сообщила «сервер принял» во время обмена с сервером под
    -- этим номером. Поправку снимает следующий обмен — его данные уже с ней
    fateGen INTEGER,
    receivedAt TEXT
  );
  CREATE INDEX lan_log_state ON lan_log(state);
  CREATE INDEX lan_log_op ON lan_log(opId);
  CREATE TABLE lan_docs (
    kind TEXT NOT NULL,
    id TEXT NOT NULL,
    opId TEXT NOT NULL,
    PRIMARY KEY (kind, id)
  );
  CREATE INDEX lan_docs_op ON lan_docs(opId);
  CREATE TABLE lan_peers (
    deviceId TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    port INTEGER NOT NULL DEFAULT 0,
    -- Докуда наш журнал у соседа есть (он подтвердил) и докуда его журнал есть у нас
    sentUpTo INTEGER NOT NULL DEFAULT 0,
    gotUpTo INTEGER NOT NULL DEFAULT 0,
    -- Сосед получает и данные, которые видит не каждый (за ним работает владелец)
    wide INTEGER NOT NULL DEFAULT 0,
    seenAt TEXT,
    okAt TEXT
  );
  CREATE TABLE lan_manual (
    address TEXT PRIMARY KEY,
    createdAt TEXT NOT NULL
  );
  `,
  // Возвраты товара поставщикам (версия 1.4.8) лежат в docs (kind = supplierreturn).
  // Отметки обмена сбрасываются: касса прежней версии их не брала, а по отметке
  // «докуда получили» возвраты, оформленные на сайте до обновления, уже прошли.
  // Один раз касса получит всё заново
  `
  DELETE FROM meta WHERE key IN ('cursor', 'wcursor');
  `,
  // ── Справочники и правки документов без связи (версия 1.4.14) ──
  // Касса заводит и правит без интернета товары, поставщиков, категории, типы, статьи и
  // сервисы перевода, правит и удаляет расходы, доходы, приходы. Сделанное лежит
  // поправкой поверх данных сервера, пока сервер его не принял (local/edits.mjs):
  //   row_edits — строки справочников: «завести/поменять поля» (put), «убрать» (del),
  //     «переименовать во всех товарах» (map), а у документов — новое тело или пометка
  //     «удалён здесь» вместе с прежним телом (чтобы вернуть, если сервер откажет).
  //     После каждого обмена с сервером поправки проигрываются заново по порядку;
  //   adj_moves — поправки сумм, которые сервер ведёт сам: долг поставщику, расходы и
  //     оплаты поставщикам из ящика смены. Сумма = что сказал сервер + свои поправки.
  // synced = 1 — сервер принял, проигрывать больше не нужно (его данные уже с этим)
  `
  CREATE TABLE row_edits (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    opId TEXT NOT NULL,
    tbl TEXT NOT NULL,
    rowId TEXT NOT NULL,
    action TEXT NOT NULL,
    data TEXT NOT NULL DEFAULT '{}',
    createdAt TEXT NOT NULL,
    synced INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX row_edits_pending ON row_edits(tbl, seq) WHERE synced = 0;
  CREATE INDEX row_edits_op ON row_edits(opId);
  CREATE INDEX row_edits_row ON row_edits(tbl, rowId);
  CREATE TABLE adj_moves (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    opId TEXT NOT NULL,
    target TEXT NOT NULL,
    rowId TEXT NOT NULL,
    deltaC INTEGER NOT NULL,
    createdAt TEXT NOT NULL,
    synced INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX adj_moves_pending ON adj_moves(target, rowId) WHERE synced = 0;
  CREATE INDEX adj_moves_op ON adj_moves(opId);
  `,
  // ── Инвентаризация без связи (версия 1.4.15) ──
  // Листы пересчёта лежат в docs (kind = inventory). Сервер начал записывать их изменения
  // в журнал только с этой версии: листы, заведённые раньше, по отметке «докуда получили»
  // не придут. Отметки обмена сбрасываются — один раз касса получит всё заново
  `
  DELETE FROM meta WHERE key IN ('cursor', 'wcursor');
  UPDATE docs SET closedAt = json_extract(body, '$.appliedAt')
    WHERE kind = 'inventory' AND json_extract(body, '$.status') = 'applied';
  `,
  // ── Сотрудники и роли без связи (версия 1.4.16) ──
  // staff — сотрудники магазина для зарплаты (как GET /expenses/staff): оклад в дирамах,
  // бонус в сотых долях процента. team_accounts и team_roles — учётные записи и роли
  // (как GET /users и GET /roles): владелец заводит и правит их без связи. Сделанное здесь
  // лежит поправками поверх данных сервера (edits.mjs). Сотрудников сервер начал отдавать
  // кассам с этой версии — отметки обмена сбрасываются, один раз касса получит всё заново
  `
  CREATE TABLE staff (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    fullName TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'cashier',
    active INTEGER NOT NULL DEFAULT 1,
    salaryC INTEGER NOT NULL DEFAULT 0,
    bonusBp INTEGER NOT NULL DEFAULT 0,
    salaryDay INTEGER NOT NULL DEFAULT 1,
    createdAt TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE team_accounts (
    id TEXT PRIMARY KEY,
    login TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'cashier',
    roleId TEXT,
    roleName TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    userId TEXT,
    createdAt TEXT NOT NULL DEFAULT '',
    ord INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE team_roles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    system TEXT,
    permissions TEXT NOT NULL DEFAULT '[]',
    createdAt TEXT NOT NULL DEFAULT '',
    ord INTEGER NOT NULL DEFAULT 0
  );
  DELETE FROM meta WHERE key IN ('cursor', 'wcursor', 'teamv');
  `,
  // ── Своя цена за 1 шт (версия 1.5.11) ──
  // pieceC — своя цена одной штуки в дирамах; NULL — своей нет, штука стоит цена упаковки /
  // штук в упаковке (local/piece.mjs). Отметки обмена сбрасываются: прежняя касса этого поля
  // не брала, а товары, которым цену штуки уже задали, по отметке «докуда получили» прошли.
  // Один раз касса получит всё заново
  `
  ALTER TABLE products ADD COLUMN pieceC INTEGER;
  DELETE FROM meta WHERE key IN ('cursor', 'wcursor');
  `,
  // ── Весовой товар в упаковке (версия 1.5.12) ──
  // Строки чеков теперь помнят единицу товара (своя цена дробного — за килограмм), строки
  // приходов и возвратов поставщику — упаковку, с которой их записали. Документы, полученные
  // от сервера раньше, этих полей не несут, а по отметке «докуда получили» уже прошли. Один
  // раз касса получит всё заново
  `
  DELETE FROM meta WHERE key IN ('cursor', 'wcursor');
  `,
  // ── Магазин без интернета: кассы по сети (версия 1.7.0) ──
  // solo_seen — операции, которые главный компьютер уже принял (свои и касс). Касса, подключаясь
  // заново, приносит главному всё, что у неё есть; принятое второй раз не ложится — даже когда его
  // запись в журнале обмена уже убрана, а документ после этого удалили (local/solonet.mjs)
  `
  CREATE TABLE solo_seen (
    id TEXT PRIMARY KEY,
    at TEXT NOT NULL
  );
  `,
  // ── Склад магазина (версия 1.8.0) ──
  // Отдельный запас рядом с полкой: партии склада устроены как партии полки (units — с учётом
  // сделанного здесь, sUnits — по словам сервера, NULL — заведена здесь). Движения склада — в
  // журнале stock_moves своими видами (stock.mjs), документы движений — в docs (kind = skladmove),
  // приход на склад — обычный приход с place = 'sklad' в теле. Склад могли завести на сайте до
  // обновления программы — отметки обмена сбрасываются, один раз касса получит всё заново
  `
  CREATE TABLE sklad_batches (
    id TEXT PRIMARY KEY,
    productId TEXT NOT NULL,
    units INTEGER NOT NULL DEFAULT 0,
    sUnits INTEGER,
    costC INTEGER NOT NULL DEFAULT 0,
    expiryDate TEXT,
    arrivalId TEXT,
    createdAt TEXT NOT NULL
  );
  CREATE INDEX sklad_batches_product ON sklad_batches(productId);
  CREATE INDEX sklad_batches_arrival ON sklad_batches(arrivalId);
  DELETE FROM meta WHERE key IN ('cursor', 'wcursor');
  `,
  // ── Единица «шт» по умолчанию (17.11.2026) ──
  // Владелец: товары по умолчанию — в штуках, а не в упаковках. Уже заведённые «уп», у которых
  // в упаковке одна штука, — тоже «шт» (как на сервере, миграция 20261117_sht_po_umolchaniyu):
  // остатки, цены и история не меняются — только подпись. Настоящие упаковки (внутри больше
  // одной штуки) остаются «уп», товары на вес — в своей единице. Шаг одинаковый на главном и на
  // кассах, поэтому их базы сходятся и без обмена
  `
  UPDATE products SET unit = 'шт' WHERE (unit = 'уп' OR trim(unit) = '') AND unitsPerPack <= 1;
  `,
  // ── Состав товара (сырьё), версия 1.8.5 ──
  // recipe — из каких ингредиентов собирается составной товар: units — сколько штук (у дробного
  // ингредиента — тысячных) нужно на 1 штуку составного. При продаже составного списываются
  // ингредиенты (ops/sale.mjs), своего остатка у него нет. forSale = 0 — сырьё: в кассе товара
  // нет, но он участвует в приходе, остатках и в составе. И состав, и forSale приходят с сервера
  // (snapshot.mjs); отметки обмена сбрасываются — один раз касса получит всё заново
  `
  ALTER TABLE products ADD COLUMN forSale INTEGER NOT NULL DEFAULT 1;
  CREATE TABLE recipe (
    productId TEXT NOT NULL,
    ingredientId TEXT NOT NULL,
    units INTEGER NOT NULL,
    ord INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (productId, ingredientId)
  );
  CREATE INDEX recipe_product ON recipe(productId);
  DELETE FROM meta WHERE key IN ('cursor', 'wcursor');
  `,
  // ── История активности (версия 1.8.26) ──
  // Журнал всего, что делали на этой кассе: и документы (продажа, приход, расход, деньги в
  // кассе), и правки справочников (цена товара, сотрудник, категория). Пишется из одной
  // точки — очереди операций (docs.mjs, enqueue), поэтому попадает сюда ВСЁ, что касса
  // вообще делает. Нужен владельцу, чтобы найти ошибочную запись и убрать её.
  //
  // Удалили документ — его строки отсюда снимаются (docId), чтобы следов не осталось:
  // в журнале только то, что есть на самом деле. У правок справочников документа нет.
  `
  CREATE TABLE activity (
    id TEXT PRIMARY KEY,
    at TEXT NOT NULL,
    userId TEXT,
    userName TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL,
    section TEXT NOT NULL DEFAULT '',
    docId TEXT,
    title TEXT NOT NULL DEFAULT '',
    amount TEXT
  );
  CREATE INDEX activity_at ON activity(at);
  CREATE INDEX activity_doc ON activity(docId);
  CREATE INDEX activity_section ON activity(section, at);
  `,
  // ── Выпуск продукции (версия 1.8.33) ──
  // recipeMode — когда у товара с техкаркой списывается сырьё: 'sale' — в момент продажи
  // (как было с 1.8.5, своего остатка нет), 'production' — при выпуске (свой остаток есть,
  // сырьё ушло раньше). Признак приходит с сервера (snapshot.mjs); отметки обмена
  // сбрасываются — один раз касса получит товары заново, уже с ним
  `
  ALTER TABLE products ADD COLUMN recipeMode TEXT NOT NULL DEFAULT 'sale';
  DELETE FROM meta WHERE key IN ('cursor', 'wcursor');
  `,
  // ── Отмена действия из истории активности (версия 1.8.34) ──
  // before — как запись справочника выглядела ДО правки (JSON). По ней владелец возвращает
  // прежние значения или восстанавливает удалённую запись. У документов его нет: они
  // удаляются целиком, своим разделом, с пересчётом остатков и денег.
  // У строк, записанных до 1.8.34, снимка нет — такую строку можно только убрать из журнала
  `
  ALTER TABLE activity ADD COLUMN before TEXT;
  `,
  // ── Доллар в цене товара (версия 1.8.37) ──
  // priceUsdC — розничная цена в центах доллара; NULL — обычный товар, он продаётся за
  // сомони. У долларового priceC (сомони) остаётся снимком по курсу последнего прихода:
  // по нему печатают ценники и считают стоимость остатка, а на кассе цена пересчитывается
  // по курсу чека. Отметки обмена сбрасываются — товары придут заново, уже с ценой в долларах
  `
  ALTER TABLE products ADD COLUMN priceUsdC INTEGER;
  DELETE FROM meta WHERE key IN ('cursor', 'wcursor');
  `,
  // ── Бонус за изготовленную штуку (версия 1.8.42) ──
  // bonusMadeC — сколько дирамов сотруднику за каждую выпущенную штуку. Второй бонус
  // рядом с процентом от продаж (bonusBp), а не вместо него: кондитер может и продавать.
  // Ноль — как было: бонуса за изготовление нет
  `
  ALTER TABLE staff ADD COLUMN bonusMadeC INTEGER NOT NULL DEFAULT 0;
  `,
  // ── Склад сырья: сырьё со склада переезжает в «Сырьё» (версия 1.8.43) ──
  // Приход готового товара (торта) списывает сырьё из РАБОЧЕГО запаса — раздела меню
  // «Сырьё», а не со склада (ops/arrival.mjs, src: 'shop'). Склад сырья стал отдельным
  // разделом-запасом, из него переносят в работу руками. Поэтому сырьё, лежащее сейчас
  // на складе, разом переезжает в работу: иначе после обновления приход торта перестал
  // бы находить сырьё там, где оно лежит.
  //
  // Партия сохраняет свой id — и это главное. Такая же миграция есть на сервере
  // (prisma/migrations/20261219_sklad_syrya): касса без связи переложит партии сама, а
  // когда связь появится, журнал изменений принесёт ровно те же id — партия обновится,
  // а не задвоится. Остаток товара здесь нигде не хранится, он всегда считается по
  // партиям (stock.mjs, unitsOf), так что пересчитывать нечего
  `
  INSERT INTO batches (id, productId, units, sUnits, costC, expiryDate, arrivalId, note, createdAt)
    SELECT b.id, b.productId, b.units, b.sUnits, b.costC, b.expiryDate, b.arrivalId, '', b.createdAt
    FROM sklad_batches b JOIN products p ON p.id = b.productId
    WHERE p.forSale = 0;
  DELETE FROM sklad_batches WHERE productId IN (SELECT id FROM products WHERE forSale = 0);
  `,
  // ── Техкарта всегда «делается заранее» (версия 1.8.45) ──
  // Выбора «собирается при продаже / делается заранее» больше нет (решение владельца
  // 20.12.2026). Товар с техкартой всегда делается заранее: сырьё списывает приход готового,
  // а у самого товара обычный остаток. Такая же миграция есть на сервере
  // (prisma/migrations/20261220_tehkarta_vsegda_zaranee) — здесь она нужна для кассы
  // без связи: без неё она продолжала бы списывать состав в чеке.
  // Оба направления: есть состав — 'production', нет состава — 'sale' (выпускать нечего)
  `
  UPDATE products SET recipeMode = 'production'
   WHERE recipeMode <> 'production' AND EXISTS (SELECT 1 FROM recipe r WHERE r.productId = products.id);
  UPDATE products SET recipeMode = 'sale'
   WHERE recipeMode = 'production' AND NOT EXISTS (SELECT 1 FROM recipe r WHERE r.productId = products.id);
  `,
  // ── Оклад за производство (версия 1.8.47) ──
  // salaryProdC — дирамы постоянной части за работу в цеху. У производства теперь такая
  // же пара, как у торговли: оклад и бонус (bonusMadeC за штуку). Ноль — как было
  `
  ALTER TABLE staff ADD COLUMN salaryProdC INTEGER NOT NULL DEFAULT 0;
  `,
  // ── Новые права в уже заведённых ролях (версия 1.8.48) ──
  // Роль хранит права списком ключей. Новое право появляется в «Ролях и правах», но в
  // заведённых ролях его нет — и то, что вчера работало, перестало бы. Поэтому новое право
  // кладётся туда, где было соответствующее прежнее (та же миграция есть на сервере,
  // prisma/admin/migrations/8_prava_ot_a_do_ya — здесь она для магазина без интернета):
  //   • выгрузка в Excel и печать списков были открыты всем — значит, всем ролям;
  //   • «Сырьё» и «Склад сырья» открывались правом на товары, техкарта — правом их менять;
  //   • объединение дублей требовало сразу правки и удаления;
  //   • отчёт ОПУ открывался общим правом на отчёты;
  //   • отмена действия в истории — правом её смотреть;
  //   • фискальный принтер настраивался там же, где чек.
  // Пин-код, «стереть данные», удаление смены, кадры и роли прежде были только у владельца —
  // их никому не раздаём: владелец решит сам.
  // json_valid — страховка от испорченной записи: такую строку не трогаем
  `
  UPDATE team_roles SET permissions = json_insert(permissions, '$[#]', 'export.data')
   WHERE json_valid(permissions) AND instr(permissions, '"export.data"') = 0;
  UPDATE team_roles SET permissions = json_insert(permissions, '$[#]', 'raw.view')
   WHERE json_valid(permissions) AND instr(permissions, '"products.view"') > 0 AND instr(permissions, '"raw.view"') = 0;
  UPDATE team_roles SET permissions = json_insert(permissions, '$[#]', 'raw.recipe')
   WHERE json_valid(permissions) AND instr(permissions, '"products.edit"') > 0 AND instr(permissions, '"raw.recipe"') = 0;
  UPDATE team_roles SET permissions = json_insert(permissions, '$[#]', 'products.merge')
   WHERE json_valid(permissions) AND instr(permissions, '"products.edit"') > 0 AND instr(permissions, '"products.delete"') > 0
     AND instr(permissions, '"products.merge"') = 0;
  UPDATE team_roles SET permissions = json_insert(permissions, '$[#]', 'reports.opu')
   WHERE json_valid(permissions) AND instr(permissions, '"reports.view"') > 0 AND instr(permissions, '"reports.opu"') = 0;
  UPDATE team_roles SET permissions = json_insert(permissions, '$[#]', 'activity.delete')
   WHERE json_valid(permissions) AND instr(permissions, '"activity.view"') > 0 AND instr(permissions, '"activity.delete"') = 0;
  UPDATE team_roles SET permissions = json_insert(permissions, '$[#]', 'settings.fiskal')
   WHERE json_valid(permissions) AND instr(permissions, '"settings.print"') > 0 AND instr(permissions, '"settings.fiskal"') = 0;
  `,
]

// ── Общая база программы ──
// То, что относится к компьютеру, а не к одному магазину: кто входил на этом компьютере
// (для входа без интернета) и счётчик неудачных попыток.
export const CORE_SCHEMA = [
  `
  CREATE TABLE accounts (
    id TEXT PRIMARY KEY,
    login TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL,
    pharmacyCode TEXT NOT NULL,
    pharmacyName TEXT NOT NULL DEFAULT '',
    -- Необратимый отпечаток пароля: по нему проверяется вход без интернета.
    -- Сам пароль не хранится нигде. Отпечаток дополнительно зашифрован средствами
    -- Windows — унести файл и подбирать пароль на другом компьютере не получится.
    -- Пусто — входить без интернета этой учётной записи нельзя.
    verifier TEXT,
    -- Что сервер последним сказал о подписке магазина
    subStatus TEXT NOT NULL DEFAULT 'active',
    paidUntil TEXT,
    -- Сотрудник в базе магазина: на него ссылаются чеки и смены (не то же, что id)
    tenantUserId TEXT,
    -- Когда сервер последний раз подтвердил этот вход
    seenAt TEXT NOT NULL
  );

  -- Неудачные попытки входа без интернета. Лежат в базе, а не в памяти: иначе
  -- перезапуск программы обнулял бы счёт, и пароль можно было бы подбирать
  -- пятёрками сколько угодно.
  CREATE TABLE login_fails (
    key TEXT PRIMARY KEY,
    fails INTEGER NOT NULL,
    firstFailAt INTEGER NOT NULL,
    lastFailAt INTEGER NOT NULL,
    blockedUntil INTEGER NOT NULL,
    step INTEGER NOT NULL
  );
  `,
  // 2. Срок работы без связи: когда сервер последний раз подтвердил подписку магазина
  // и сколько дней он разрешает работать без проверки (см. local/licence.mjs).
  // Запись зашифрована средствами Windows — в открытом виде её можно было бы поправить
  `
  CREATE TABLE licences (
    pharmacyCode TEXT PRIMARY KEY,
    sealed TEXT NOT NULL
  );
  `,
  `
  -- Права из роли и её имя: по ним программа проверяет действия и без связи.
  -- Кассир прежней версии (пустой список) получает права кассира по умолчанию
  ALTER TABLE accounts ADD COLUMN permissions TEXT NOT NULL DEFAULT '';
  ALTER TABLE accounts ADD COLUMN roleName TEXT NOT NULL DEFAULT '';
  `,
  // ── Сотрудники без связи (версия 1.4.16) ──
  // blocked — владелец заблокировал сотрудника (здесь или на соседней кассе): без интернета
  // под ним не войти. localPw — какой поправкой (номер операции) задан пароль здесь, и
  // prevVerifier — прежний отпечаток: если сервер смену пароля отвергнет, вернётся прежний
  `
  ALTER TABLE accounts ADD COLUMN blocked INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE accounts ADD COLUMN localPw TEXT;
  ALTER TABLE accounts ADD COLUMN prevVerifier TEXT;
  `,
  // ── Встроенная роль (версия 1.5.5) ──
  // 'cashier' — роль «Кассир»: после входа сразу открывается касса, без плиток меню;
  // 'owner' — владелец; пусто — своя роль владельца или сервер прежней версии
  `
  ALTER TABLE accounts ADD COLUMN roleSystem TEXT NOT NULL DEFAULT '';
  `,
  // ── Магазин без интернета (версия 1.6.0) ──
  // activation — код активации, введённый на этом компьютере (одна строка). Хранится как
  // введён: подпись проверяется при каждом ответе заново (local/activation.mjs).
  // reset_used — какие коды сброса пароля владельца уже использованы: второй раз не пройдут
  `
  CREATE TABLE activation (
    id INTEGER PRIMARY KEY,
    code TEXT NOT NULL,
    activatedAt TEXT NOT NULL
  );
  CREATE TABLE reset_used (
    serial INTEGER NOT NULL,
    until INTEGER NOT NULL,
    usedAt TEXT NOT NULL,
    PRIMARY KEY (serial, until)
  );
  `,
  // ── Модули магазина (версия 1.8.1) ──
  // Какие модули владелец сервиса выключил магазину (JSON-список ключей, local/moduli.mjs) —
  // со слова сервера. Пусто — включено всё. У магазина без интернета модули — в коде активации
  `
  ALTER TABLE accounts ADD COLUMN modulesOff TEXT NOT NULL DEFAULT '';
  `,
]
