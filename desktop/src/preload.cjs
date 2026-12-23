// ── Мост между окном и основной частью программы ──
//
// Окно — это веб-страница, и работает она в «песочнице»: ни к диску, ни к системе,
// ни к сети у неё доступа нет. Всё, что ей разрешено, перечислено в этом файле.
// Список намеренно короткий: каждая функция здесь — дверь, и лишних быть не должно.
//
// Файл написан в старом стиле (require), а не как остальная программа: в песочнице
// по-другому нельзя.
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('apteka', {
  // По этому признаку интерфейс понимает, что он в программе, а не на сайте
  desktop: true,

  // Запрос за данными. Адрес целиком окно указать не может — только путь внутри
  // нашего API. Откуда придёт ответ — из локальной базы или с сервера — решает
  // основная часть; ключ входа подставляет тоже она
  request: (req) => ipcRenderer.invoke('api:request', req),

  // Магазин без интернета (1.6.0): до входа — способ работы, код активации, заведение
  // магазина и сброс пароля владельца кодом от поставщика программы
  standalone: {
    info: () => ipcRenderer.invoke('standalone:info'),
    mode: (mode) => ipcRenderer.invoke('standalone:mode', mode),
    activate: (code) => ipcRenderer.invoke('standalone:activate', code),
    setup: (req) => ipcRenderer.invoke('standalone:setup', req),
    reset: (req) => ipcRenderer.invoke('standalone:reset', req),
    // Кассы по сети (1.7.0): подключить эту кассу к главному по коду; на главном — открыть и
    // закрыть код подключения, отключить кассу; что с кассами сейчас
    join: (req) => ipcRenderer.invoke('standalone:join', req),
    pairStart: () => ipcRenderer.invoke('standalone:pairStart'),
    pairStop: () => ipcRenderer.invoke('standalone:pairStop'),
    unpair: (id) => ipcRenderer.invoke('standalone:unpair', id),
    net: () => ipcRenderer.invoke('standalone:net'),
  },

  app: {
    // «Закрыть программу» и «Свернуть»: программа открыта на весь экран, системных
    // кнопок окна не видно — эти стоят в полосе внизу и на экране входа
    quit: () => ipcRenderer.invoke('app:quit'),
    minimize: () => ipcRenderer.invoke('app:minimize'),
    // Ссылка со страницы «О компании». Окно называет только имя ссылки (site, phone…),
    // адрес знает основная часть: произвольный адрес отсюда не открыть
    open: (key) => ipcRenderer.invoke('app:open', key),
  },

  // ── Обмен кассами по местной сети ──
  // Кто из соседних касс на связи; адрес соседа вручную, если кассы не нашли друг друга
  lan: {
    status: () => ipcRenderer.invoke('lan:status'),
    add: (address) => ipcRenderer.invoke('lan:add', address),
    remove: (address) => ipcRenderer.invoke('lan:remove', address),
    forget: (id) => ipcRenderer.invoke('lan:forget', id),
    now: () => ipcRenderer.invoke('lan:now'),
  },

  session: {
    // Выход: за кассой больше никого. Без нового входа основная часть не выполнит
    // ни одного запроса окна
    clear: () => ipcRenderer.invoke('session:clear'),
  },

  realtime: {
    start: () => ipcRenderer.invoke('realtime:start'),
    stop: () => ipcRenderer.invoke('realtime:stop'),
    // Подписка на события: «раздел изменился», «подписку продлили». Возвращает
    // функцию отписки
    on: (fn) => {
      const handler = (_event, msg) => fn(msg)
      ipcRenderer.on('realtime:event', handler)
      return () => ipcRenderer.removeListener('realtime:event', handler)
    },
  },

  // Версия программы — для экрана настроек и обращений в поддержку
  info: () => ipcRenderer.invoke('app:info'),

  // ── Состояние программы ──
  // Есть ли связь, сколько чеков ждёт отправки, сколько осталось работать без связи.
  // Изменения приходят событием «status» (см. realtime.on), здесь — спросить сразу
  sync: {
    status: () => ipcRenderer.invoke('sync:status'),
    // Обменяться с сервером прямо сейчас
    now: () => ipcRenderer.invoke('sync:now'),
    // Загрузить весь магазин с сервера заново
    resync: () => ipcRenderer.invoke('sync:resync'),
    // Что сервер не принял (видит только владелец) и «разобрался»
    rejected: () => ipcRenderer.invoke('sync:rejected'),
    dismiss: (id) => ipcRenderer.invoke('sync:dismiss', id),
  },

  // Резервная копия локальной базы
  backup: {
    now: () => ipcRenderer.invoke('backup:now'),
    // Выбрать вторую папку (другой диск, флешка). Саму папку человек указывает
    // в системном окне — путь из окна программы сюда не передаётся
    chooseFolder: () => ipcRenderer.invoke('backup:folder'),
    clearFolder: () => ipcRenderer.invoke('backup:folderClear'),
    // Открыть папку с копиями в Проводнике
    open: () => ipcRenderer.invoke('backup:open'),
    // Копия на диск D (1.5.8): сейчас же и открыть её папку
    diskNow: () => ipcRenderer.invoke('backup:diskNow'),
    diskOpen: () => ipcRenderer.invoke('backup:diskOpen'),
    // Снять свежую копию и положить её в папку, которую человек выберет в системном окне
    saveTo: () => ipcRenderer.invoke('backup:saveTo'),
    // Загрузить копию: список копий (под номерами — путей окно не видит), копии из папки,
    // выбранной в системном окне, и сама загрузка: программа перезапустится
    copies: () => ipcRenderer.invoke('backup:copies'),
    pick: () => ipcRenderer.invoke('backup:pick'),
    restore: (id, confirm) => ipcRenderer.invoke('backup:restore', { id, acceptForeign: confirm?.acceptForeign === true, acceptLoss: confirm?.acceptLoss === true }),
  },

  // Печать на чековом принтере (ESC/POS). Не настроен — программа отвечает «system»,
  // и окно печатает как на сайте, через окно печати Windows
  print: {
    config: () => ipcRenderer.invoke('print:config'),
    setConfig: (cfg) => ipcRenderer.invoke('print:setConfig', cfg),
    // Чек или Z-отчёт готовыми строками (client/src/lib/ticket.js)
    ticket: (ticket) => ipcRenderer.invoke('print:ticket', ticket),
    test: () => ipcRenderer.invoke('print:test'),
    // Свой экран печати: страницы для предпросмотра (PDF), лента строками, печать
    // ленты на чековый принтер, печать страниц на выбранный принтер, PDF в файл
    preview: (req) => ipcRenderer.invoke('print:preview', req),
    tape: (req) => ipcRenderer.invoke('print:tape', req),
    raw: (req) => ipcRenderer.invoke('print:raw', req),
    page: (req) => ipcRenderer.invoke('print:page', req),
    pdf: (req) => ipcRenderer.invoke('print:pdf', req),
  },
  // Фискальный принтер Fiscat (1.8.21): настройки устройства этого компьютера и проверка связи.
  // Сама фискализация продажи и смены идёт в основной части программы, окну её видеть не нужно
  fiskal: {
    config: () => ipcRenderer.invoke('fiskal:config'),
    setConfig: (cfg) => ipcRenderer.invoke('fiskal:setConfig', cfg),
    test: () => ipcRenderer.invoke('fiskal:test'),
    // Промежуточный отчёт (X) — печать текущих итогов смены на устройстве
    xReport: () => ipcRenderer.invoke('fiskal:xReport'),
  },
  // Принтер этикеток: настройка этого компьютера (принтер, размер наклейки, сдвиг) и печать
  // наклеек из печатного слоя окна страницами размера наклейки — сразу, без экрана печати
  labels: {
    config: () => ipcRenderer.invoke('labels:config'),
    setConfig: (cfg) => ipcRenderer.invoke('labels:setConfig', cfg),
    print: (req) => ipcRenderer.invoke('labels:print', req),
  },
  // Экран покупателя (второй экран моноблока): корзина и итог готовыми строками, настройка
  // «где показывать» и проба из «Настроек» (desktop/src/customer-window.mjs)
  // Маленькое табло покупателя на COM-порту (1.7.6): настройка, список портов, байты
  tablo: {
    config: () => ipcRenderer.invoke('tablo:config'),
    setConfig: (cfg) => ipcRenderer.invoke('tablo:setConfig', cfg),
    ports: () => ipcRenderer.invoke('tablo:ports'),
    write: (bytes) => ipcRenderer.invoke('tablo:write', Array.isArray(bytes) ? bytes : Array.from(bytes || [])),
  },
  customer: {
    update: (state) => ipcRenderer.invoke('customer:update', state),
    config: () => ipcRenderer.invoke('customer:config'),
    setConfig: (cfg) => ipcRenderer.invoke('customer:setConfig', cfg),
    test: (sample) => ipcRenderer.invoke('customer:test', sample),
  },

  // Облегчённый вид для слабого компьютера: без теней, анимаций и плавных переходов.
  // atStart — включён ли он при запуске (основная часть пишет это в командную строку
  // окна, поэтому вид действует с первого кадра); get / set — узнать и поменять
  lite: {
    atStart: process.argv.includes('--finmax-lite'),
    get: () => ipcRenderer.invoke('lite:get'),
    set: (mode) => ipcRenderer.invoke('lite:set', mode),
    // Вид поменялся сам (основная часть узнала, что видеокарта не ускоряет отрисовку).
    // Возвращает функцию отписки
    onChange: (fn) => {
      const handler = (_event, state) => fn(state)
      ipcRenderer.on('lite:state', handler)
      return () => ipcRenderer.removeListener('lite:state', handler)
    },
  },

  // Выгрузка в Excel: страница собирает файл, основная часть спрашивает, куда его
  // сохранить, и записывает. Скачать файл обычным способом окно в программе не может
  file: {
    saveXlsx: (name, bytes) => ipcRenderer.invoke('file:save-xlsx', { name, bytes }),
    // Файл товаров для весов (1.8.49)
    saveTxt: (name, bytes) => ipcRenderer.invoke('file:save-txt', { name, bytes }),
  },

  // Обновление программы
  update: {
    check: () => ipcRenderer.invoke('update:check'),
    // Перезапустить и поставить уже скачанное обновление
    install: () => ipcRenderer.invoke('update:install'),
  },
})
