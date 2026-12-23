// ── Основная часть программы ──
//
// Программа состоит из двух половин. Окно — это тот же интерфейс, что и на сайте:
// страница, собранная из client/. Основная часть (этот файл) — всё, чего странице
// доверять нельзя: ключ входа, запросы к серверу, файлы на диске.
//
// Окно работает в «песочнице» и разговаривает с основной частью только через
// короткий список функций (preload.cjs). Ни к диску, ни к сети, ни к системе
// у него доступа нет — даже если в интерфейс попадёт чужой сценарий, дальше окна
// он не уйдёт.
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, net, powerMonitor, protocol, safeStorage, screen, session, shell } from 'electron'
import Database from 'better-sqlite3'
import updaterPackage from 'electron-updater'
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import nodeHttp from 'node:http'
import nodeHttps from 'node:https'
import { readFile } from 'node:fs/promises'
import nodeNet from 'node:net'
import os from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { io } from 'socket.io-client'
import { copyTime, createBackups, hostFolderOf, openOrRestore } from './backup.mjs'
import { chooseDiskFolder, diskDue as diskDueOf, diskLabel, DISK_KEEP, DISK_ROOTS, writeDiskCopy } from './disk-backup.mjs'
import { createBaseChooser } from './apibase.mjs'
import { readBuildConfig, REQUIRE_CODE, resolveApiFallback, resolveApiUrl, resolveAppMode, resolveLicenceKey, resolveUpdateFeed, serverOrigin } from './config.mjs'
import { machineIdOf, readMachineGuid } from './machine.mjs'
import { computerRawOf, formatComputer } from './local/licence-code.mjs'
import { createGateway } from './gateway.mjs'
import { createCustomerScreen } from './customer-window.mjs'
import { safePdfName, safeTxtName, safeXlsxName, txtBytes, xlsxBytes } from './files.mjs'
import { createLan } from './lan.mjs'
import { createClock } from './local/clock.mjs'
import { getMeta, openDb, setMeta } from './local/db.mjs'
import { lastFloor, lastSeen } from './local/licence.mjs'
import { CORE_SCHEMA, PHARMACY_SCHEMA } from './local/schema.mjs'
import { createLog } from './log.mjs'
import { createFetch } from './fetch-compat.mjs'
import { healthProbe } from './net.mjs'
import { LITE_ARG, liteState, sanitizeLite } from './lite.mjs'
import { layoutTicket, renderTicket } from './print/escpos.mjs'
import { cleanLogo, logoTarget, monoToBgra, paperDots, toMono } from './print/logo.mjs'
import { pageRequest, pdfOptions, printerKind, printOptions } from './print/page.mjs'
import { labelPage, labelPrintOptions, labelSize, rotationOf } from './print/labels.mjs'
import { createTabloWriter, PORTS_SCRIPT, portsFrom, sanitizeTablo, tabloBytesIn } from './tablo.mjs'
import { runPowerShell } from './print/powershell.mjs'
import { checkHost, sendNetwork, sendWindows } from './print/transport.mjs'
import { createFiskal } from './local/fiskal/client.mjs'
import { fiscalHuman } from './local/fiskal/messages.mjs'
import { isAppUrl, registerAppProtocol, registerScheme, SCREEN_URL, START_URL } from './protocol.mjs'
import { createRealtime } from './realtime.mjs'
import { createSessionStore } from './session.mjs'
import { createSettings } from './settings.mjs'
import { createUpdater, dropOldUpdaterCache, feedYaml } from './updater.mjs'
import { createWindowState, MIN_SIZE, settleSize, windowKey } from './window-state.mjs'
import { applyRestore, describeCopy, findCopies, requestRestore, RESTORE_FILE, saveCopyTo } from './restore.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
// Магазин без интернета: копия на диск — каждый день, напоминание о флешке — раз в неделю
const SOLO_DISK_EVERY_MS = 86400000
const USB_EVERY_MS = 7 * 86400000

// ── Ссылки компании FinMax ──
// Для страницы «О компании» (client/src/lib/company.js). Окно называет только имя
// ссылки, адрес берётся отсюда: открыть во внешнем браузере произвольный адрес окно
// не может — иначе любой сценарий в окне мог бы отправить человека куда угодно
const COMPANY_LINKS = {
  phone: 'tel:+992871940202',
  whatsapp: 'https://wa.me/992871940202',
  email: 'mailto:finmaxtj@gmail.com',
  site: 'https://finmax.tj/',
  instagram: 'https://www.instagram.com/finmax_tj',
  facebook: 'https://www.facebook.com/finmaxtj',
  youtube: 'https://www.youtube.com/@murod_davlatov_94',
  // Картинки главного меню — Icons8: их бесплатная лицензия требует ссылку
  icons8: 'https://icons8.com',
}
const RENDERER = join(ROOT, 'renderer')
const FONTS = join(ROOT, 'assets', 'fonts')
// Страница экрана покупателя (второй экран моноблока)
const SCREEN = join(ROOT, 'src', 'screen')
const ICON = join(ROOT, 'assets', 'icon.png')

// ── Запуск из исходников ──
// Собранная программа всегда открывает свои файлы и ходит на зашитый адрес сервера.
// Всё, что ниже, действует только при запуске из исходников — для разработки
// и проверок. У магазина этих лазеек нет.
const DEV = !app.isPackaged
// Сборка для Windows 7 и 8: старый движок Electron 22 (новые его версии Windows 7 не поддерживают)
const LEGACY = Number(String(process.versions.electron || '').split('.')[0]) < 23
// Адрес сервера разработки интерфейса (electron:dev). Пусто — открываем сборку
const DEV_URL = DEV ? process.env.APTEKA_DEV_URL || '' : ''
// Отдельная папка данных: проверки не должны трогать настоящий вход и настоящую базу
if (DEV && process.env.APTEKA_USER_DATA) app.setPath('userData', process.env.APTEKA_USER_DATA)

// Свой адрес app:// надо объявить до готовности программы — позже уже поздно
registerScheme(protocol)

// Строка меню «Файл / Правка / Вид» кассе не нужна; копирование и вставка в полях
// работают и без неё
Menu.setApplicationMenu(null)

// Под этим именем Windows знает программу: значок на панели задач, уведомления
app.setAppUserModelId('tj.finmax.pos')

let win = null
let log = { info() {}, warn() {}, error() {} }

const sameOrigin = (url, origin) => {
  try {
    return new URL(url).origin === origin
  } catch {
    return false
  }
}
const DEV_ORIGIN = DEV_URL ? new URL(DEV_URL).origin : ''
// Свои страницы — файлы программы, а при разработке ещё и сервер интерфейса
const isOurs = (url) => isAppUrl(url) || (!!DEV_ORIGIN && sameOrigin(url, DEV_ORIGIN))

// ── Вторую копию не запускаем ──
// Две копии работали бы с одним ключом входа и (дальше) с одной локальной базой,
// каждая со своим представлением о том, что отправлено на сервер. Поэтому повторный
// запуск просто поднимает уже открытое окно.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })
  app.whenReady().then(start).catch((e) => {
    log.error('запуск не удался', e)
    dialog.showErrorBox('FinMax POS', 'Программа не смогла запуститься.\n\n' + (e?.message || e))
    app.quit()
  })
}

app.on('window-all-closed', () => app.quit())

// Страница не должна ни открывать новые окна, ни встраивать чужие
app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  contents.on('will-attach-webview', (event) => event.preventDefault())
  // Уйти со своей страницы на чужой адрес окно не может: перезагрузка — да,
  // переход на сайт в интернете — нет
  contents.on('will-navigate', (event, url) => {
    if (!isOurs(url)) event.preventDefault()
  })
})

async function start() {
  const userData = app.getPath('userData')
  fs.mkdirSync(userData, { recursive: true })
  log = createLog({ file: join(userData, 'main.log'), fs })
  process.on('uncaughtException', (e) => log.error('необработанная ошибка', e))
  process.on('unhandledRejection', (e) => log.error('необработанный отказ', e))
  log.info(`запуск: версия ${app.getVersion()}, ${DEV ? 'из исходников' : 'собранная программа'}`)

  const built = readBuildConfig(join(ROOT, 'build-config.json'))
  // Офлайн или онлайн — зашито при сборке (config.mjs resolveAppMode). Офлайн: адреса сервера у
  // программы нет вовсе — ни один запрос туда не уйдёт, даже по ошибке в коде (net.mjs без адреса
  // отвечает отказом, не трогая сеть). Онлайн: работа через сервер, как сайт.
  const buildMode = resolveAppMode({ packaged: app.isPackaged, env: process.env, built })
  const offlineOnly = buildMode === 'offline'
  const onlineOnly = buildMode === 'online'
  const apiUrl = offlineOnly ? '' : resolveApiUrl({ packaged: app.isPackaged, env: process.env, built })
  if (!apiUrl && !offlineOnly) log.error('адрес сервера не задан — запросы к серверу работать не будут')
  const apiFallback = apiUrl ? resolveApiFallback({ packaged: app.isPackaged, env: process.env, built, apiUrl }) : ''
  const settings = createSettings({ file: join(userData, 'settings.json'), fs })

  // ── Облегчённый вид (lite.mjs) ──
  // Слабый ли этот компьютер: память, ядра, ускоряет ли видеокарта отрисовку.
  // Про видеокарту Electron узнаёт не сразу: до первого окна он отвечает «ускорения нет»
  // на любом компьютере. Поэтому при запуске берём то, что узнали о ней в прошлый раз
  // (settings.gpuSoft), а настоящий ответ — через несколько секунд после загрузки окна
  // (recheckLite); если вид от этого меняется, окно перекрашивается на ходу
  let gpuKnown = false
  const gpuNow = () => {
    try {
      return app.getGPUFeatureStatus()
    } catch {
      return null
    }
  }
  const machine = () => ({
    totalmem: os.totalmem(),
    cpus: os.cpus().length,
    gpu: gpuKnown ? gpuNow() : settings.get().gpuSoft ? { gpu_compositing: 'disabled_software' } : null,
  })
  const liteNow = () => liteState(settings.get().lite, machine())
  // Какой вид сейчас у окна — чтобы не слать лишнего
  let liteShown = null
  const recheckLite = () => {
    gpuKnown = true
    const g = gpuNow()
    const soft = !!g && !String(g.gpu_compositing || '').startsWith('enabled')
    if (soft !== settings.get().gpuSoft) settings.set({ gpuSoft: soft })
    const st = liteNow()
    if (win && !win.isDestroyed() && st.active !== liteShown) {
      liteShown = st.active
      win.webContents.send('lite:state', st)
    }
  }

  // ── Ключи входа ──
  const store = createSessionStore({
    file: join(userData, 'session.json'),
    fs,
    cipher: {
      available: () => safeStorage.isEncryptionAvailable(),
      encrypt: (text) => safeStorage.encryptString(text),
      decrypt: (buf) => safeStorage.decryptString(buf),
    },
  })
  store.load()

  // ── Локальные базы ──
  // Общая база программы: кто входил на этом компьютере, номер кассы, поправка часов.
  // Базы магазинов лежат рядом, по одной на магазин, и открываются при входе.
  const dataDir = join(userData, 'data')
  fs.mkdirSync(dataDir, { recursive: true })

  // ── Резервные копии ──
  // Раз в сутки — копия обеих баз в папку backups (и во вторую папку, если человек
  // её выбрал). Испорченный файл базы при открытии сам поднимается из копии.
  let clock = null
  // Часы программы поднимаются позже — им нужна общая база. А копия перед обновлением
  // и открытие самой общей базы случаются раньше. Часам компьютера в эту минуту верить
  // нельзя (севшая батарейка — и на них 2015 год), поэтому берём не раньше того
  // момента, который программа уже видела: он записан в общей базе, и прочитать его
  // можно, не открывая базу по-настоящему
  const earlySeen = peekSeen(join(dataDir, 'core.db'))
  const appNow = () => (clock ? clock.now() : Math.max(Date.now(), earlySeen))

  // ── Копия, которую владелец попросил загрузить ──
  // Просьбу записал прошлый запуск (окно «Загрузить копию»). Выполняем её сейчас, пока ни
  // одна база не открыта (см. restore.mjs). Не вышло — базы остаются как были, а окно
  // состояния скажет почему
  const restoreResult = applyRestore({ userData, dataDir, fs, Database, now: appNow, schemaMax: PHARMACY_SCHEMA.length, log })
  const backups = createBackups({ dir: join(userData, 'backups'), fs, Database, now: appNow, log, host: hostFolderOf(os.hostname()) })
  const opening = (name, schema) => (file) =>
    openOrRestore({ file, name, open: (f) => openDb(f, schema), backups, fs, extra: settings.get().backupDir, now: appNow, log })

  // ── Программу обновили ──
  // У новой версии может быть другое устройство баз, и она перестроит их при первом
  // же открытии. Прежде чем это случится, снимаем копию в том виде, в каком базы
  // оставила прежняя версия: если перестройка пойдёт не так, будет к чему вернуться.
  const previous = settings.get().version
  if (previous && previous !== app.getVersion()) {
    const files = fs.readdirSync(dataDir).filter((f) => /^(core|pharmacy-[A-Za-z0-9_-]+)\.db$/.test(f))
    try {
      if (files.length) await backups.run(files.map((name) => ({ name, file: join(dataDir, name) })), { extra: settings.get().backupDir })
      log.info(`программа обновлена: ${previous} → ${app.getVersion()}; копия баз прежней версии снята`)
    } catch (e) {
      log.error('копия баз перед первым запуском новой версии не снята', e)
    }
  }
  if (previous !== app.getVersion()) settings.set({ version: app.getVersion() })

  const coreOpened = opening('core.db', CORE_SCHEMA)(join(dataDir, 'core.db'))
  const core = coreOpened.db

  // ── Часы ──
  // Время чека берётся не с часов компьютера, а отсюда: сверено с сервером и не
  // зависит от перевода часов (см. local/clock.mjs)
  // Сдвиг часов — только для проверок (см. ниже). В обычной работе всегда ноль
  let clockShift = 0
  // Шифрование средствами Windows: им закрыты отпечатки паролей и запись о проверке подписки
  const sealer = {
    seal: (text) => (safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(text).toString('base64') : null),
    open: (stored) => safeStorage.decryptString(Buffer.from(stored, 'base64')),
  }
  clock = createClock({
    mono: () => performance.now() + clockShift,
    load: () => {
      let saved = null
      try {
        saved = JSON.parse(getMeta(core, 'clock') || 'null')
      } catch {
        saved = null
      }
      // Последний увиденный момент записан ещё и в зашифрованной записи о проверке
      // подписки — и для часов, и для срока работы без связи. Строку часов можно
      // стереть, её — нет (см. local/licence.mjs)
      return { ...(saved || {}), seen: Math.max(Number(saved?.seen) || 0, lastFloor(core, sealer)), licSeen: lastSeen(core, sealer) }
    },
    save: (state) => setMeta(core, 'clock', JSON.stringify(state)),
  })
  const clockTimer = setInterval(() => clock.persist(), 30000)

  // ── Чем ходить на сервер ──
  // net.fetch идёт через сетевую часть Chromium: она знает про системный прокси
  // и сертификаты Windows. В магазине, где интернет раздаётся через прокси, обычный
  // запрос Node просто не дошёл бы до сервера.
  // На старом движке (Windows 7 и 8) net.fetch нет — тот же запрос через net.request
  const fetchImpl = createFetch({ net, https: nodeHttps, http: nodeHttp, log })

  // ── Фискальный принтер Fiscat (1.8.21) ──
  // Устройство — в сети магазина, по http на своём порту. Ходим к нему тем же fetchImpl
  // (checkHost пускает только приватные адреса), настройки берём из файла этого компьютера.
  const fiskal = createFiskal({ fetchImpl, checkHost, config: () => settings.get().fiskal, log })

  // ── Основной или запасной адрес сервера (1.6.5) ──
  // Оба адреса спрашиваются сразу при запуске, в фоне: к входу кассира адрес уже выбран.
  // Сервер молчит по обоим — касса узнаёт об этом сразу и работает сама, без 10–15 секунд
  // ожидания на каждом входе (apibase.mjs, net.mjs)
  const chooser = apiFallback ? createBaseChooser({ primary: apiUrl, fallback: apiFallback, probe: healthProbe(fetchImpl) }) : null
  if (chooser) {
    log.info(`адреса сервера: ${apiUrl}, запасной ${apiFallback}`)
    chooser.onChange((base) => {
      log.info(`сервер: работа через ${base === apiUrl ? 'основной' : 'запасной'} адрес ${base}`)
      realtime.originChanged()
    })
    chooser.ready().then(() => {
      if (chooser.reachable() === false) log.warn('сервер не отвечает ни по одному адресу — касса работает без связи')
    })
  }
  const serverBase = () => (chooser ? chooser.current() : apiUrl)

  // ── Постоянное соединение с сервером ──
  // События сервера идут не в окно, а в обмен с сервером: «раздел изменился»
  // означает «забери его в локальную базу», и уже она сообщит окну.
  const realtime = createRealtime({
    io,
    origin: () => serverOrigin(serverBase()),
    session: store,
    send: (type, payload) => gateway.serverEvent(type, payload),
  })

  // ── Магазин без интернета (1.6.0): код этого компьютера и ключ кодов активации ──
  // Код компьютера — из номера Windows (machine.mjs). Подменить номер окружением можно только
  // при запуске из исходников: проверка запускает «два компьютера» на одном
  // Запомненный номер (запасной, если реестр не ответил) хранится зашифрованным средствами
  // Windows: общая база, унесённая на другой компьютер, своего номера туда не принесёт
  const rememberedMachine = () => {
    try {
      const stored = getMeta(core, 'machineId') || ''
      return stored ? sealer.open(stored) : ''
    } catch {
      return ''
    }
  }
  const machineId = machineIdOf({
    read: () => readMachineGuid({ log }),
    remembered: rememberedMachine(),
    remember: (id) => setMeta(core, 'machineId', sealer.seal(id) || ''),
    override: DEV ? process.env.FINMAX_MACHINE_ID || '' : '',
  })
  const computerRaw = machineId ? computerRawOf(machineId) : null
  const licenceKey = resolveLicenceKey({ packaged: app.isPackaged, env: process.env, built })
  // Работает ли этот компьютер магазином без интернета: копия на диск тогда — каждый день, а
  // раз в неделю напоминание сохранить копию на флешку (база больше нигде не лежит). Касса магазина
  // (1.7.0) — не в счёт: база магазина — на главном компьютере, касса держит её копию
  const soloHere = () => {
    try {
      if (getMeta(core, 'soloRole') === 'register') return false
      return getMeta(core, 'appMode') === 'standalone' && !!core.prepare("SELECT 1 FROM accounts WHERE pharmacyCode = 'local' LIMIT 1").get()
    } catch {
      return false
    }
  }

  // ── Кто отвечает окну: локальная база или сервер ──
  // Логотип магазина сменился → экран покупателя (заводится ниже и подставит себя сюда)
  let logoChanged = () => {}
  const gateway = createGateway({
    apiUrl,
    chooser,
    fetchImpl,
    session: store,
    core,
    // Отпечаток пароля для входа без интернета шифруется средствами Windows, как
    // и ключи входа. Шифрования нет — не храним его вовсе: войти без связи будет нельзя
    cipher: sealer,
    clock,
    dataDir,
    appVersion: app.getVersion(),
    log,
    openFile: (file, name) => opening(name, PHARMACY_SCHEMA)(file),
    emit: (type, payload) => toWindow(type, type === 'status' ? fullStatus(payload) : payload),
    // Вход и выход меняют и логотип на экране покупателя (другой магазин, или кассир сменился, а
    // корзина та же и окно кассы ничего нового покупателю не прислало)
    onSession: () => {
      realtime.sessionChanged()
      logoChanged()
    },
    // Логотип магазина сменился — экран покупателя показывает новый сразу (сам экран
    // заводится ниже, поэтому — через переменную)
    onLogo: () => logoChanged(),
    standalone: { publicKey: licenceKey, computerRaw, computerCode: computerRaw ? formatComputer(computerRaw) : '', requireCode: REQUIRE_CODE },
    // Режим зашит при сборке (config.mjs resolveAppMode): офлайн — без сервера, онлайн — через сервер
    offlineOnly,
    onlineOnly,
    // Касса ищет главного компьютера на этом порту (при запуске из исходников проверка задаёт свой)
    lanPorts: { udpPort: (DEV && Number(process.env.FINMAX_LAN_UDP)) || undefined },
    // Фискальный принтер этой кассы: продажу и смену проводим через него, когда включён модуль
    fiskal,
  })
  log.info(`касса ${gateway.deviceId}`)
  if (!licenceKey) log.warn('ключа кодов активации нет — программа без интернета не активируется')
  if (!computerRaw) log.warn('номер компьютера не прочитан — программа без интернета не активируется')

  // ── Обмен кассами по местной сети ──
  // Кассы одного магазина передают друг другу сделанное без интернета (lan.mjs).
  // Порты и адрес, на котором слушать, задаются только при запуске из исходников —
  // проверка запускает две программы на одном компьютере
  const lan = createLan({
    hub: gateway.lanHub,
    log,
    now: () => clock.now(),
    tcpPort: (DEV && Number(process.env.FINMAX_LAN_TCP)) || undefined,
    udpPort: (DEV && Number(process.env.FINMAX_LAN_UDP)) || undefined,
    bindAddress: (DEV && process.env.FINMAX_LAN_BIND) || undefined,
  })
  gateway.attachLan(lan)

  const toWindow = (type, payload) => {
    if (win && !win.isDestroyed()) win.webContents.send('realtime:event', { type, payload })
  }

  // ── Копия баз ──
  // Что копируем: общую базу, базу открытого магазина и базы остальных магазинов этого
  // компьютера (их файлы сейчас не открыты)
  let backupRunning = null
  // skipped — базы, которые в последнюю копию не попали (файл испорчен или занят)
  let backupNote = { error: '', extraOk: null, skipped: [] }
  function backupNow() {
    if (backupRunning) return backupRunning
    const open = gateway.pharmacyFile()
    const sources = [{ name: 'core.db', db: core }]
    if (open) sources.push(open)
    for (const f of fs.readdirSync(dataDir)) {
      if (/^pharmacy-[A-Za-z0-9_-]+\.db$/.test(f) && f !== open?.name) sources.push({ name: f, file: join(dataDir, f) })
    }
    const extra = settings.get().backupDir
    backupRunning = backups
      .run(sources, { extra })
      .then((r) => {
        backupNote = { error: '', extraOk: r.extra ? r.extra.ok : null, skipped: r.skipped.map((s) => s.name) }
        setMeta(core, 'backupLicAt', String(clock.lic()))
        return true
      })
      .catch((e) => {
        log.error('копия баз не снята', e)
        backupNote = { error: String(e?.message || e), extraOk: null, skipped: [] }
        return false
      })
      .finally(() => {
        backupRunning = null
        pushStatus()
      })
    return backupRunning
  }
  // Проверяем раз в час, не пора ли: программа в магазине открыта сутками
  // Пора ли: по времени программы — или по времени срока работы без связи. На компьютере
  // со сбитыми часами первое идёт, только пока программа работает, и «раз в сутки» по нему
  // выходило бы раз в два с половиной дня; второе идёт почти как настоящее
  const backupDue = () => backups.due() || clock.lic() - (Number(getMeta(core, 'backupLicAt')) || 0) >= 24 * 3600 * 1000

  // ── Копия на диск D (1.5.8) ──
  // Раз в 2 дня — копия баз ещё и на диск D (нет D или не записать — C, потом «Документы»),
  // в папку «FinMax POS — копии», 15 последних. Без интернета. Подробно — disk-backup.mjs.
  // Сначала снимается свежая обычная копия (средствами SQLite, с проверкой), её и кладём
  // на диск. Проверка — вместе с обычной копией: при запуске и раз в час
  const diskRoots = DEV && process.env.APTEKA_DISK_ROOTS
    ? process.env.APTEKA_DISK_ROOTS.split(';').filter(Boolean)
    : [...DISK_ROOTS, join(os.homedir(), 'Documents')]
  let diskNote = { dir: getMeta(core, 'diskCopyDir') || '', at: Number(getMeta(core, 'diskCopyAt')) || 0, error: '' }
  let diskRunning = null
  // Чей магазин в имени папки: того, кто сейчас за кассой, иначе того, кто входил последним
  const diskShop = () => {
    const now = gateway.activeShop()
    if (now) return now
    try {
      return String(core.prepare('SELECT pharmacyName FROM accounts ORDER BY seenAt DESC LIMIT 1').get()?.pharmacyName || '')
    } catch {
      return ''
    }
  }
  // Базы магазина на компьютере ещё нет (программу только поставили, никто не входил) —
  // копировать на диск нечего: копия без базы магазина ничего не спасёт. Подождём входа
  const hasShopDb = () => {
    try {
      return fs.readdirSync(dataDir).some((f) => /^pharmacy-[A-Za-z0-9_-]+\.db$/.test(f))
    } catch {
      return false
    }
  }
  function diskCopyNow() {
    if (diskRunning) return diskRunning
    if (!hasShopDb()) return Promise.resolve(false)
    diskRunning = (async () => {
      if (!(await backupNow())) throw new Error(backupNote.error || 'копия баз не снята')
      const last = backups.last()
      if (!last) throw new Error('копия баз не снята')
      const { dir, tried } = chooseDiskFolder({ fs, roots: diskRoots })
      if (!dir) throw new Error('не удалось записать ни на один диск: ' + tried.join('; '))
      const path = writeDiskCopy({
        from: last.folder,
        dir,
        label: diskLabel(diskShop(), localStamp(last.at)),
        at: last.at,
        info: { version: app.getVersion(), computer: os.hostname() },
        fs,
        Database,
        keep: DISK_KEEP,
        log,
      })
      setMeta(core, 'diskCopyAt', String(last.at))
      setMeta(core, 'diskCopyLicAt', String(clock.lic()))
      setMeta(core, 'diskCopyDir', dir)
      diskNote = { dir, at: last.at, error: '' }
      log.info('копия базы на диск: ' + path)
      return true
    })()
      .catch((e) => {
        log.warn('копия базы на диск не записалась', e)
        diskNote = { ...diskNote, error: String(e?.message || e) }
        return false
      })
      .finally(() => {
        diskRunning = null
        pushStatus()
      })
    return diskRunning
  }
  const diskDue = () =>
    diskDueOf({ lastAt: getMeta(core, 'diskCopyAt'), lastLic: getMeta(core, 'diskCopyLicAt'), now: appNow(), lic: clock.lic(), ...(soloHere() ? { every: SOLO_DISK_EVERY_MS } : {}) })
  // Пора копия на диск — она снимает и обычную; иначе — обычная, если пора
  const backupTick = () => (diskDue() && hasShopDb() ? diskCopyNow() : backupDue() && backupNow())
  const backupTimer = setInterval(backupTick, 60 * 60 * 1000)
  // Первая проверка — через минуту после запуска: не мешаем входу (проверка программы может
  // попросить раньше)
  const firstMs = DEV && Number(process.env.APTEKA_BACKUP_FIRST_MS) > 0 ? Number(process.env.APTEKA_BACKUP_FIRST_MS) : 60 * 1000
  const backupFirst = setTimeout(backupTick, firstMs)
  if (coreOpened.restored) log.error('общая база была повреждена — ' + (coreOpened.restored.at ? 'поднята из копии' : 'начата заново'))

  // ── Обновление программы ──
  // Откуда брать — зашито при сборке; при запуске из исходников можно задать
  // переменной окружения (так обновление проверяют)
  const feed = resolveUpdateFeed({ packaged: app.isPackaged, env: process.env, built })
  let autoUpdater = null
  if (feed) {
    try {
      autoUpdater = updaterPackage.autoUpdater
      // Где искать обновления, библиотека читает из файла — пишем его из зашитого
      // при сборке (см. feedYaml)
      const feedFile = join(userData, 'app-update.yml')
      fs.writeFileSync(feedFile, feedYaml(feed), 'utf8')
      autoUpdater.updateConfigPath = feedFile
      if (!app.isPackaged) autoUpdater.forceDevUpdateConfig = true
    } catch (e) {
      log.warn('обновления недоступны: ' + (e?.message || e))
      autoUpdater = null
    }
  }
  const updater = createUpdater({ autoUpdater, feed, log, onState: () => pushStatus(), beforeInstall: () => backupNow() })
  // Прежняя папка скачанных обновлений больше не нужна (см. UPDATER_CACHE_DIR). Через
  // пару минут после запуска: сразу после обновления её установщик может быть ещё занят
  if (app.isPackaged) {
    const dropOld = setTimeout(() => dropOldUpdaterCache({ fs, join, localAppData: process.env.LOCALAPPDATA, log }), 2 * 60 * 1000)
    dropOld.unref?.()
  }
  log.info(feed ? `обновления: ${feed.provider === 'github' ? feed.owner + '/' + feed.repo : feed.url}` : 'обновления выключены: источник не задан при сборке')

  // ── Что показать человеку о состоянии программы ──
  // Связь и очередь — от обмена с сервером; к ним добавляется копия баз и обновление
  function fullStatus(base = gateway.status()) {
    const last = backups.last()
    return {
      ...base,
      // Соседние кассы в местной сети: кто на связи
      lan: gateway.lanStatus(),
      version: app.getVersion(),
      // win7 — сборка для Windows 7 и 8: в окне состояния видно, какая программа стоит
      edition: LEGACY ? 'win7' : '',
      update: updater.state(),
      // Часам компьютера сейчас верить нельзя — время в чеках может быть неверным, и
      // человеку надо об этом сказать. А если время идёт по ним, не сверенное с
      // сервером, — показать, какое оно (см. local/clock.mjs)
      clockDoubt: clock.doubtful(),
      clockUnsure: clock.unverified(),
      backup: {
        at: last ? new Date(last.at).toISOString() : null,
        extraDir: settings.get().backupDir,
        extraOk: backupNote.extraOk,
        error: backupNote.error,
        skipped: backupNote.skipped,
        running: !!backupRunning,
        // Копию попросили загрузить, а при запуске она не загрузилась (или загрузилась,
        // но номер кассы не перенёсся)
        restoreError: restoreResult && !restoreResult.ok ? restoreResult.error : '',
        restoreWarning: restoreResult?.ok ? restoreResult.warning || '' : '',
        // Копия на диск D (раз в 2 дня): куда, когда последняя, что не вышло
        disk: {
          dir: diskNote.dir,
          at: diskNote.at ? new Date(diskNote.at).toISOString() : null,
          error: diskNote.error,
          running: !!diskRunning,
          keep: DISK_KEEP,
        },
        // Магазин без интернета: копия на флешке — когда сохраняли последний раз и пора ли снова
        usb: soloHere() ? usbState() : null,
      },
    }
  }
  function usbState() {
    const at = Number(getMeta(core, 'usbCopyAt')) || 0
    const lic = Number(getMeta(core, 'usbCopyLicAt')) || 0
    // На флешку ещё не сохраняли — неделя считается от заведения магазина: в первую же минуту
    // напоминать не о чем
    const since = at || Number(getMeta(core, 'soloSince')) || 0
    // Пора — по времени программы или по времени срока (часы компьютера могут врать)
    const due = !since || appNow() - since >= USB_EVERY_MS || (lic > 0 && clock.lic() - lic >= USB_EVERY_MS)
    return { at: at ? new Date(at).toISOString() : null, due }
  }
  const pushStatus = () => toWindow('status', fullStatus())

  gateway.resume()
  // Постоянное соединение с сервером — только у магазина с сервером
  if (!offlineOnly) realtime.start()
  updater.start()

  // Раз в минуту: не вышел ли срок работы без связи; заодно окно получает свежий отсчёт
  const tickTimer = setInterval(() => gateway.tick(), 60 * 1000)
  // Соседи по сети: кто на связи, окно узнаёт раз в десять секунд (событий об этом нет)
  const lanTimer = setInterval(() => {
    if (lan.status().running) pushStatus()
  }, 10 * 1000)

  // ── Только для проверок ──
  // Проверке надо «прожить» неделю без связи за секунду. У собранной программы этой
  // лазейки нет: нужен и запуск из исходников, и явная просьба в окружении
  if (DEV && process.env.APTEKA_TEST_HOOKS === '1') {
    globalThis.__aptekaTest = {
      shiftClock(ms) {
        clockShift += Number(ms) || 0
        gateway.tick()
        return clock.now()
      },
    }
  }
  // Компьютер проснулся — за это время могло измениться что угодно, а связь
  // программа считала по состоянию до сна
  powerMonitor.on('resume', () => {
    gateway.tick()
    gateway.syncNow().catch(() => {})
  })

  // Перед выходом: запомнить время и закрыть базы — так на диске не остаётся
  // незавершённой записи
  app.on('before-quit', () => {
    // Закрыли программу — в следующий раз снова нужен пароль. Ключи сотрудников
    // остаются: по ним уходит то, что сделано без связи (см. session.mjs)
    store.deactivate()
    clearInterval(clockTimer)
    clearInterval(tickTimer)
    clearInterval(lanTimer)
    lan.stop()
    clearInterval(backupTimer)
    clearTimeout(backupFirst)
    updater.stop()
    clock.persist()
    chooser?.stop()
    realtime.stop()
    gateway.close()
    try {
      core.close()
    } catch {
      /* база уже закрыта */
    }
  })

  // ── Мост ──
  // Слушаем только своё окно и только его главную страницу. Запрос от чего угодно
  // ещё — от вложенной рамки, от страницы с чужого адреса — не выполняется.
  const trusted = (event) => {
    const frame = event.senderFrame
    return !!frame && !!win && event.sender === win.webContents && frame === event.sender.mainFrame && isOurs(frame.url)
  }
  const denied = { status: 403, date: null, data: { message: 'Запрос отклонён программой' } }

  ipcMain.handle('api:request', (event, req) => (trusted(event) ? gateway.request(req) : denied))
  // ── Магазин без интернета (1.6.0): до входа — способ работы, активация, магазин, сброс ──
  // Код активации и код сброса подписаны поставщиком программы — ввести их может любой, кто за
  // компьютером: без подписи они не пройдут. Магазин заводится один раз
  ipcMain.handle('standalone:info', (event) => (trusted(event) ? gateway.standalone.info() : null))
  ipcMain.handle('standalone:mode', (event, mode) => (trusted(event) ? gateway.standalone.chooseMode(String(mode ?? '')) : null))
  ipcMain.handle('standalone:activate', (event, code) => (trusted(event) ? gateway.standalone.activate(String(code ?? '').slice(0, 200)) : null))
  ipcMain.handle('standalone:setup', async (event, req) => (trusted(event) ? gateway.standalone.setupShop(req && typeof req === 'object' ? req : {}) : null))
  ipcMain.handle('standalone:reset', async (event, req) => (trusted(event) ? gateway.standalone.resetPassword(req && typeof req === 'object' ? req : {}) : null))
  // ── Кассы по сети без интернета (1.7.0) ──
  // Касса подключается к главному компьютеру по коду, который тот показывает 10 минут: до входа
  // (первый запуск) и после (подключиться заново). Код на главном открывает только тот, у кого
  // право на кассы (проверяет шлюз); без кода касса ничего не получит
  ipcMain.handle('standalone:join', async (event, req) => {
    if (!trusted(event)) return null
    const r = req && typeof req === 'object' ? req : {}
    return gateway.standalone.join({ code: String(r.code ?? '').slice(0, 40), address: String(r.address ?? '').slice(0, 100), fresh: r.fresh === true })
  })
  ipcMain.handle('standalone:pairStart', (event) => (trusted(event) ? gateway.standalone.pairStart() : null))
  ipcMain.handle('standalone:pairStop', (event) => (trusted(event) ? gateway.standalone.pairStop() : null))
  ipcMain.handle('standalone:unpair', (event, id) => (trusted(event) ? gateway.standalone.unpair(String(id ?? '').slice(0, 100)) : null))
  ipcMain.handle('standalone:net', (event) => (trusted(event) ? gateway.standalone.net() : null))
  ipcMain.handle('session:clear', (event) => {
    if (!trusted(event)) return false
    gateway.logout()
    return true
  })
  ipcMain.handle('realtime:start', (event) => {
    if (trusted(event)) gateway.listen(true)
    return true
  })
  ipcMain.handle('realtime:stop', (event) => {
    if (trusted(event)) gateway.listen(false)
    return true
  })
  // edition: win7 — сборка для Windows 7 и 8 (старый движок), пусто — обычная
  ipcMain.handle('app:info', (event) => (trusted(event) ? { version: app.getVersion(), packaged: app.isPackaged, edition: LEGACY ? 'win7' : '' } : null))
  // «Закрыть программу» с главного экрана: у кассы не всегда есть мышь с крестиком
  ipcMain.handle('app:quit', (event) => {
    if (!trusted(event)) return false
    app.quit()
    return true
  })
  // «Свернуть»: программа открыта на весь экран, и системной кнопки у неё не видно
  ipcMain.handle('app:minimize', (event) => {
    if (!trusted(event) || !win) return false
    win.minimize()
    return true
  })
  // Ссылка со страницы «О компании» — во внешнем браузере, почте или звонилке.
  // Только из списка COMPANY_LINKS и только по имени
  ipcMain.handle('app:open', async (event, key) => {
    if (!trusted(event) || typeof key !== 'string' || !Object.hasOwn(COMPANY_LINKS, key)) return false
    try {
      await shell.openExternal(COMPANY_LINKS[key])
      return true
    } catch (e) {
      log.warn('ссылка компании не открылась', e)
      return false
    }
  })

  // ── Обмен кассами по местной сети ──
  // Смотреть, кто на связи, может любой вошедший; вписывать и убирать адреса — только с
  // правом на кассы и устройства (проверяет gateway)
  ipcMain.handle('lan:status', (event) => (trusted(event) ? gateway.lanStatus() : null))
  ipcMain.handle('lan:add', async (event, address) => (trusted(event) ? gateway.lanAdd(address) : { ok: false, error: 'rights' }))
  ipcMain.handle('lan:remove', async (event, address) => (trusted(event) ? gateway.lanRemove(address) : false))
  ipcMain.handle('lan:forget', async (event, id) => (trusted(event) ? gateway.lanForget(id) : false))
  ipcMain.handle('lan:now', async (event) => {
    if (!trusted(event)) return null
    await gateway.lanNow().catch(() => {})
    return gateway.lanStatus()
  })

  // ── Состояние программы: связь, очередь, копия, обновление ──
  // Папка копий и печать — по правам из роли, а не по должности
  const allowed = (key) => gateway.activeCan(key)
  // Облегчённый вид: узнать может любой вошедший, поменять — тот, кому доступны «Кассы и устройства»
  ipcMain.handle('lite:get', (event) => (trusted(event) && gateway.activeRole() ? liteNow() : null))
  ipcMain.handle('lite:set', (event, mode) => {
    if (!trusted(event) || !allowed('settings.devices')) return null
    settings.set({ lite: sanitizeLite(mode) })
    const st = liteNow()
    // Окно перекрашивается само по ответу — запоминаем, какой вид у него теперь
    liteShown = st.active
    return st
  })
  ipcMain.handle('sync:status', (event) => (trusted(event) ? fullStatus() : null))
  // «Обменяться сейчас» — и окно само зовёт это, когда система сообщает, что сеть вернулась
  ipcMain.handle('sync:now', async (event) => {
    if (!trusted(event)) return null
    await gateway.syncNow().catch(() => {})
    return fullStatus()
  })
  ipcMain.handle('sync:resync', async (event) => {
    if (!trusted(event)) return null
    await gateway.resync().catch(() => {})
    return fullStatus()
  })
  ipcMain.handle('sync:rejected', (event) => (trusted(event) ? gateway.rejected() : []))
  ipcMain.handle('sync:dismiss', (event, id) => (trusted(event) ? gateway.dismissRejected(id) : false))

  ipcMain.handle('backup:now', async (event) => {
    if (!trusted(event) || !gateway.activeRole()) return null
    await backupNow()
    return fullStatus()
  })
  // Вторая папка для копий. Путь окно передать не может: папку человек выбирает
  // в системном окне, которое открывает основная часть
  ipcMain.handle('backup:folder', async (event) => {
    if (!trusted(event) || !allowed('settings.backup')) return null
    const r = await dialog.showOpenDialog(win, {
      title: 'Вторая папка для копий базы',
      properties: ['openDirectory', 'createDirectory'],
    })
    if (r.canceled || !r.filePaths?.[0]) return fullStatus()
    settings.set({ backupDir: r.filePaths[0] })
    log.info('вторая папка для копий: ' + r.filePaths[0])
    await backupNow()
    return fullStatus()
  })
  ipcMain.handle('backup:folderClear', (event) => {
    if (!trusted(event) || !allowed('settings.backup')) return null
    settings.set({ backupDir: '' })
    backupNote = { ...backupNote, extraOk: null }
    return fullStatus()
  })
  // Копия на диск D — сейчас же, не дожидаясь двух суток
  ipcMain.handle('backup:diskNow', async (event) => {
    if (!trusted(event) || !allowed('settings.backup')) return null
    await diskCopyNow()
    return fullStatus()
  })
  // Открыть папку копий на диске в проводнике. Копий ещё не было — папку, куда они лягут
  ipcMain.handle('backup:diskOpen', async (event) => {
    if (!trusted(event) || !allowed('settings.backup')) return false
    const dir = diskNote.dir && fs.existsSync(diskNote.dir) ? diskNote.dir : chooseDiskFolder({ fs, roots: diskRoots }).dir
    if (!dir) return false
    return (await shell.openPath(dir)) === ''
  })
  ipcMain.handle('backup:open', async (event) => {
    if (!trusted(event) || !allowed('settings.backup')) return false
    fs.mkdirSync(backups.dir, { recursive: true })
    return (await shell.openPath(backups.dir)) === ''
  })

  // ── Сохранить копию в выбранную папку ──
  // Флешка, другой диск — одним нажатием, без настройки второй папки. Снимается свежая
  // копия, и она же кладётся туда отдельной папкой с понятным именем
  ipcMain.handle('backup:saveTo', async (event) => {
    if (!trusted(event) || !allowed('settings.backup')) return { ok: false, error: 'rights' }
    const r = await dialog.showOpenDialog(win, { title: 'Куда сохранить копию базы', properties: ['openDirectory', 'createDirectory'] })
    if (r.canceled || !r.filePaths?.[0]) return { ok: false, canceled: true }
    if (!(await backupNow())) return { ok: false, error: 'backup', detail: backupNote.error }
    const last = backups.last()
    try {
      const path = saveCopyTo({
        from: last.folder,
        dest: r.filePaths[0],
        label: 'FinMax POS — копия ' + localStamp(last.at),
        at: last.at,
        info: { version: app.getVersion(), computer: os.hostname() },
        fs,
        Database,
      })
      log.info('копия базы сохранена: ' + path)
      // Магазин без интернета: напоминание «сохраните копию на флешку» снимается на неделю
      setMeta(core, 'usbCopyAt', String(appNow()))
      setMeta(core, 'usbCopyLicAt', String(clock.lic()))
      shell.showItemInFolder(path)
      return { ok: true, path }
    } catch (e) {
      log.warn('копия базы в выбранную папку не сохранилась', e)
      return { ok: false, error: 'save', detail: String(e?.message || e) }
    }
  })

  // ── Загрузить копию ──
  // Окно видит копии под номерами и называет номер: путей к файлам оно не знает и
  // передать не может (как и вторую папку). Номера живут, пока открыт список
  const copyChoices = new Map()
  let choiceSeq = 0
  function copyView(c, where) {
    const d = describeCopy({ folder: c.folder, files: c.files, shopFile: gateway.pharmacyFile()?.name || '', deviceId: gateway.deviceId, schemaMax: PHARMACY_SCHEMA.length, fs, Database, thorough: false })
    const id = 'c' + ++choiceSeq
    copyChoices.set(id, { folder: c.folder, where })
    // Подпись копии из выбранной папки — имя её папки («FinMax POS — копия 2026-10-18 12-40»).
    // У обычной копии имя — служебная отметка времени: дата и так видна, подписи не нужно
    const name = c.folder.split(/[\\/]/).filter(Boolean).pop() || ''
    const place = (where === 'picked' || where === 'disk') && !Number.isFinite(copyTime(name)) ? name : ''
    return { id, where, place, at: Number.isFinite(d.at) ? new Date(d.at).toISOString() : null, computer: d.computer, pending: d.pending, foreign: d.foreign, problem: d.problem }
  }
  const newestFirst = (a, b) => String(b.at || '').localeCompare(String(a.at || ''))
  ipcMain.handle('backup:copies', (event) => {
    if (!trusted(event) || !allowed('settings.backup')) return null
    copyChoices.clear()
    if (!gateway.pharmacyFile()) return { copies: [] }
    const st = gateway.status()
    const copies = backups.listAll({ extra: settings.get().backupDir }).map((c) => copyView(c, c.where))
    // Копии на диске D (C) — в папке «FinMax POS — копии», по папке на копию
    const diskDir = diskNote.dir && fs.existsSync(diskNote.dir) ? diskNote.dir : ''
    if (diskDir) for (const c of findCopies(diskDir, { fs, depth: 1 })) if (c.folder !== diskDir) copies.push(copyView(c, 'disk'))
    return { pending: st.pending, online: st.online, copies: copies.sort(newestFirst) }
  })
  ipcMain.handle('backup:pick', async (event) => {
    if (!trusted(event) || !allowed('settings.backup') || !gateway.pharmacyFile()) return null
    const r = await dialog.showOpenDialog(win, { title: 'Папка с копией базы', properties: ['openDirectory'] })
    if (r.canceled || !r.filePaths?.[0]) return { canceled: true }
    return { copies: findCopies(r.filePaths[0], { fs }).map((c) => copyView(c, 'picked')).sort(newestFirst) }
  })
  ipcMain.handle('backup:restore', async (event, req) => {
    if (!trusted(event) || !allowed('settings.backup')) return { ok: false, error: 'rights' }
    // Касса магазина без интернета получает базу от главного компьютера — копию загружают там
    if (gateway.standalone.isRegister()) return { ok: false, error: 'register' }
    const shop = gateway.pharmacyFile()
    const chosen = copyChoices.get(String(req?.id || ''))
    if (!shop || !chosen) return { ok: false, error: 'gone' }
    // Заново: копию могли унести или испортить, пока окно было открыто
    const found = findCopies(chosen.folder, { fs, depth: 0 })[0]
    if (!found) return { ok: false, error: 'gone' }
    const d = describeCopy({ folder: found.folder, files: found.files, shopFile: shop.name, deviceId: gateway.deviceId, schemaMax: PHARMACY_SCHEMA.length, fs, Database })
    if (d.problem) return { ok: false, error: d.problem }
    if (d.foreign && req?.acceptForeign !== true) return { ok: false, error: 'foreign' }
    if (gateway.status().pending > 0 && req?.acceptLoss !== true) return { ok: false, error: 'loss' }
    try {
      requestRestore({ userData, fs, Database, folder: d.folder, shopFile: shop.name, foreign: d.foreign, at: d.at, now: () => clock.now() })
    } catch (e) {
      log.warn('копию не удалось подготовить к загрузке', e)
      return { ok: false, error: 'stage', detail: String(e?.message || e) }
    }
    // Перед загрузкой — копия нынешнего состояния: передумали — загрузите её обратно
    if (!(await backupNow())) {
      fs.rmSync(join(userData, RESTORE_FILE), { force: true })
      return { ok: false, error: 'safety', detail: backupNote.error }
    }
    log.info(`загрузка копии ${d.folder} (${shop.name}${d.foreign ? ', с другого компьютера' : ''}): программа перезапускается`)
    // Ответ окну уходит раньше, чем программа закроется
    setTimeout(() => {
      // При проверке перезапуск делает сама проверка (иначе новая программа ушла бы из-под неё)
      if (!(DEV && process.env.APTEKA_NO_RELAUNCH === '1')) app.relaunch()
      app.quit()
    }, 600)
    return { ok: true }
  })

  // ── Печать на чековом принтере ──
  // Окно присылает готовые строки чека; здесь они превращаются в команды принтера
  // и уходят по сети или в очередь печати Windows. Принтер не настроен — отвечаем
  // «system», и окно печатает как на сайте, через окно печати.
  let printSeq = 0

  // ── Логотип магазина на ленте (1.6.4) ──
  // Картинку хранит шлюз (gateway.shopLogo — и без интернета); здесь она раскрывается,
  // вписывается в ширину ленты и становится чёрными точками (print/logo.mjs). Готовое
  // помним: чек печатается после каждой продажи, а логотип меняется раз в год.
  // preview — та же полоса картинкой PNG для экрана печати
  let tapeLogoMemo = { key: '', logo: null }
  function tapeLogo(width) {
    const url = cleanLogo(gateway.shopLogo())
    if (!url) return null
    const dots = paperDots(width)
    const key = dots + ':' + createHash('sha1').update(url).digest('hex')
    if (tapeLogoMemo.key === key) return tapeLogoMemo.logo
    let logo = null
    try {
      const img = nativeImage.createFromDataURL(url)
      if (img.isEmpty()) log.warn('логотип для ленты не раскрылся — чек печатается без него')
      else {
        const src = img.getSize()
        const size = logoTarget(src.width, src.height, dots)
        const small = img.resize({ width: size.width, height: size.height, quality: 'best' })
        const real = small.getSize()
        // toBitmap отдаёт BGRA с цветом, уже умноженным на прозрачность
        const mono = toMono(small.toBitmap(), real.width, real.height, dots, { order: 'bgra', premultiplied: true })
        const preview = nativeImage.createFromBitmap(monoToBgra(mono), { width: mono.width, height: mono.height }).toDataURL()
        logo = { mono, preview }
      }
    } catch (e) {
      log.warn('логотип для ленты не подготовлен: ' + (e?.message || e))
    }
    tapeLogoMemo = { key, logo }
    return logo
  }

  async function printTicket(ticket) {
    const cfg = settings.get().print
    if (cfg.mode === 'system') return { ok: true, mode: 'system' }
    try {
      const bytes = renderTicket(ticket, { ...cfg, logo: tapeLogo(cfg.width)?.mono })
      if (cfg.mode === 'network') await sendNetwork({ net: nodeNet, host: cfg.host, port: cfg.port, bytes })
      else {
        // Принтер не выбран — печатаем на принтер Windows «по умолчанию» (на кассе это чековый)
        await sendWindows({
          run: (script, env) => runPowerShell({ spawn, script, env }),
          fs,
          tmpFile: join(userData, `print-${process.pid}-${++printSeq}.bin`),
          printer: cfg.name || (await defaultPrinterName()),
          bytes,
        })
      }
      return { ok: true, mode: cfg.mode }
    } catch (e) {
      log.warn(`чек не напечатан (${cfg.mode}): ${e?.message || e}`)
      return { ok: false, mode: cfg.mode, error: String(e?.message || e) }
    }
  }
  // Принтеры, заведённые в Windows, — для выбора в настройках
  const printerNames = async () => {
    try {
      return (await win.webContents.getPrintersAsync()).map((p) => p.name).filter(Boolean)
    } catch {
      return []
    }
  }
  // Принтер Windows «по умолчанию» — когда чековый принтер не выбран явно (по умолчанию печать
  // чековая, 1.8.23). На кассе «по умолчанию» обычно и есть чековый. Виртуальные (PDF/XPS/Факс)
  // пропускаем: слать на них «сырой» ESC/POS бессмысленно — тогда пусто, и окно попросит выбрать.
  const VIRTUAL_PRINTER = /pdf|xps|onenote|fax|document writer|print to/i
  const defaultPrinterName = async () => {
    try {
      const def = (await win.webContents.getPrintersAsync()).find((p) => p.isDefault && p.name && !VIRTUAL_PRINTER.test(p.name))
      return def?.name || ''
    } catch {
      return ''
    }
  }
  ipcMain.handle('print:config', async (event) => (trusted(event) && gateway.activeRole() ? { ...settings.get().print, printers: await printerNames() } : null))
  ipcMain.handle('print:setConfig', (event, cfg) => {
    if (!trusted(event) || !allowed('settings.print')) return null
    // Адрес не из сети магазина не запоминаем вовсе — и прежнюю настройку не трогаем:
    // окно скажет человеку, что не так, а печать продолжит работать как работала
    if (cfg?.mode === 'network' && String(cfg.host ?? '').trim() && !checkHost(cfg.host)) return { refused: 'host' }
    return settings.set({ print: cfg }).print
  })
  // ── Фискальный принтер Fiscat (1.8.21) ──
  // Настройки устройства — тому же, кому доступны настройки печати (он ставит и чековый, и
  // фискальный принтер). Адрес не из сети магазина не запоминаем — окно скажет, что не так.
  ipcMain.handle('fiskal:config', (event) => (trusted(event) && gateway.activeRole() ? settings.get().fiskal : null))
  ipcMain.handle('fiskal:setConfig', (event, cfg) => {
    if (!trusted(event) || !allowed('settings.print')) return null
    if (String(cfg?.host ?? '').trim() && !checkHost(cfg.host)) return { refused: 'host' }
    return settings.set({ fiskal: cfg }).fiskal
  })
  // Проверка связи из настроек: состояние устройства (без печати). Возвращает понятный текст
  ipcMain.handle('fiskal:test', async (event) => {
    if (!trusted(event) || !allowed('settings.print')) return null
    const r = await fiskal.status()
    return { ok: !!r.ok, data: r.ok ? r.data : null, message: fiscalHuman(r) }
  })
  // Промежуточный отчёт (X): печать текущих итогов смены на устройстве, смену не закрывает.
  // Право (видеть смену) и состояние модуля проверяет шлюз (gateway.fiskalXReport)
  ipcMain.handle('fiskal:xReport', (event) => (trusted(event) && gateway.activeRole() ? gateway.fiskalXReport() : null))
  ipcMain.handle('print:ticket', (event, ticket) => (trusted(event) && gateway.activeRole() ? printTicket(ticket) : { ok: false, mode: 'system' }))
  // Пробный чек — как настоящий: название магазина на полосе и жирным внизу
  ipcMain.handle('print:test', (event) => {
    if (!trusted(event) || !allowed('settings.print')) return { ok: false, mode: 'system' }
    const shop = gateway.activeShop()
    return printTicket({
      head: [shop || 'Магазин', 'Пробная печать'],
      docAt: 1,
      rows: [{ name: 'Проверка русских букв: АБВГД абвгд ЁЖЗ', sub: '1 шт × 1', value: '1 сомони' }],
      totals: [{ label: 'Итого', value: '1 сомони', big: true }],
      tail: ['Если этот текст читается — принтер настроен верно', ...(shop ? [shop] : []), 'www.finmaxpos.tj'],
      signAt: shop ? 1 : -1,
      siteAt: shop ? 2 : 1,
    })
  })

  // ── Свой экран печати ──
  // Окно печати Windows для этой программы предпросмотр не показывает, поэтому экран
  // печати у программы свой (client/src/components/PrintPreview.jsx). Сюда он просит:
  //   • preview — PDF печатного слоя окна: экран рисует из него страницы;
  //   • tape — строки чека для ленты, как их разложит принтер (предпросмотр ленты);
  //   • raw — чек строками ESC/POS на выбранный чековый принтер;
  //   • page — те же страницы, что в предпросмотре, на выбранный принтер, без окна Windows;
  //   • pdf — те же страницы в файл: отправить в мессенджер или подшить.
  // preview, page и pdf собираются из одних значений (print/page.mjs) — что видно на
  // экране, то и выходит из принтера.
  const LENTA_WIDTHS = [32, 42, 48]
  const lentaWidth = (v, cfg) => (LENTA_WIDTHS.includes(Number(v)) ? Number(v) : cfg.width)
  ipcMain.handle('print:preview', async (event, req) => {
    if (!trusted(event) || !gateway.activeRole()) return { ok: false, error: 'Требуется вход в систему' }
    try {
      const pdf = await win.webContents.printToPDF(pdfOptions(pageRequest(req)))
      return { ok: true, pdf }
    } catch (e) {
      log.warn('предпросмотр не собран: ' + (e?.message || e))
      return { ok: false, error: 'Не получилось подготовить страницы. Повторите.' }
    }
  })
  ipcMain.handle('print:tape', (event, req) => {
    if (!trusted(event) || !gateway.activeRole()) return { ok: false, error: 'Требуется вход в систему' }
    const cfg = settings.get().print
    const width = lentaWidth(req?.width, cfg)
    const logo = tapeLogo(width)
    return { ok: true, lines: [...(logo ? [{ image: logo.preview }] : []), ...layoutTicket(req?.ticket, { width })] }
  })
  ipcMain.handle('print:raw', async (event, req) => {
    if (!trusted(event) || !gateway.activeRole()) return { ok: false, error: 'Требуется вход в систему' }
    const { printer, copies } = pageRequest(req)
    if (!printer) return { ok: false, error: 'Не удалось отправить задание на принтер.' }
    const cfg = settings.get().print
    try {
      const width = lentaWidth(req?.width, cfg)
      const bytes = renderTicket(req?.ticket, { width, codepage: cfg.codepage, cut: cfg.cut, drawer: false, logo: tapeLogo(width)?.mono })
      // Копии — отдельными чеками: каждый со своим отрезом
      for (let n = 0; n < copies; n++) {
        await sendWindows({
          run: (script, env) => runPowerShell({ spawn, script, env }),
          fs,
          tmpFile: join(userData, `print-${process.pid}-${++printSeq}.bin`),
          printer,
          bytes,
        })
      }
      return { ok: true, mode: 'windows' }
    } catch (e) {
      log.warn(`чек не напечатан (лента, ${printer}): ${e?.message || e}`)
      return { ok: false, error: String(e?.message || e) }
    }
  })
  ipcMain.handle('print:page', async (event, req) => {
    if (!trusted(event) || !gateway.activeRole()) return { ok: false, error: 'Требуется вход в систему' }
    const ask = pageRequest(req)
    // Старый движок (Windows 7 и 8): на принтере, который сохраняет файл («Microsoft Print
    // to PDF», «XPS Document Writer»), печать без окна печати зависает или роняет окно.
    // Такой принтер в Windows 7 часто стоит по умолчанию — говорим словами, что делать
    if (LEGACY) {
      const kind = printerKind(await win.webContents.getPrintersAsync().catch(() => null), ask.printer)
      if (kind === 'file') return { ok: false, error: 'Этот принтер не печатает на бумаге, а сохраняет файл. Чтобы сохранить файлом, нажмите «Сохранить в PDF».' }
      if (kind === 'none') return { ok: false, error: 'В Windows не установлен ни один принтер.' }
    }
    return await new Promise((resolve) => {
      win.webContents.print(printOptions(ask), (done, reason) => {
        if (!done) log.warn(`не напечатано (лист${ask.printer ? ', ' + ask.printer : ''}): ${reason || ''}`)
        resolve(done ? { ok: true } : { ok: false, error: 'Не удалось отправить задание на принтер.' })
      })
    })
  })
  ipcMain.handle('print:pdf', async (event, req) => {
    if (!trusted(event) || !gateway.activeRole()) return { ok: false, error: 'Требуется вход в систему' }
    try {
      const pdf = await win.webContents.printToPDF(pdfOptions(pageRequest(req)))
      const stamp = new Date().toISOString().slice(0, 10)
      const r = await dialog.showSaveDialog(win, {
        title: 'Сохранить в PDF',
        defaultPath: join(app.getPath('documents'), safePdfName(typeof req?.name === 'string' && req.name ? req.name : `FinMax ${stamp}`)),
        filters: [{ name: 'PDF', extensions: ['pdf'] }],
      })
      if (r.canceled || !r.filePath) return { ok: false, canceled: true }
      const path = /\.pdf$/i.test(r.filePath) ? r.filePath : r.filePath + '.pdf'
      fs.writeFileSync(path, pdf)
      // Показать файл в Проводнике: человек сразу видит, куда лёг файл
      shell.showItemInFolder(path)
      return { ok: true, path }
    } catch (e) {
      log.warn('PDF не сохранён: ' + (e?.message || e))
      return { ok: false, error: 'Не получилось. Повторите.' }
    }
  })

  // ── Принтер этикеток ──
  // Наклейки со штрихкодом: окно рисует их страницами ровно размера наклейки, здесь они
  // уходят на принтер этикеток, выбранный в настройках, — сразу, без экрана печати.
  // Размер страницы передаётся явно (print/labels.mjs): иначе новый движок печати
  // отдал бы принтеру лист A4. Принтер не выбран — окно печатает через экран печати
  ipcMain.handle('labels:config', async (event) => (trusted(event) && gateway.activeRole() ? { ...settings.get().labels, printers: await printerNames() } : null))
  ipcMain.handle('labels:setConfig', (event, cfg) => {
    if (!trusted(event) || !allowed('settings.print')) return null
    return settings.set({ labels: cfg }).labels
  })
  ipcMain.handle('labels:print', async (event, req) => {
    if (!trusted(event) || !gateway.activeRole()) return { ok: false, error: 'Требуется вход в систему' }
    // Печатает тот, кому можно печатать этикетки; пробную наклейку — и тот, кто настраивает печать
    if (!allowed('products.labels') && !allowed('settings.print')) return { ok: false, error: 'Нет права печатать этикетки.' }
    const cfg = settings.get().labels
    if (!cfg.printer) return { ok: false, error: 'Не выбран принтер этикеток.' }
    const list = await win.webContents.getPrintersAsync().catch(() => null)
    if (Array.isArray(list) && !list.some((p) => p?.name === cfg.printer)) return { ok: false, error: 'Принтер с таким именем в Windows не найден.' }
    // Старый движок (Windows 7 и 8): на принтере, который сохраняет файл, печать без окна зависает
    if (LEGACY && printerKind(list, cfg.printer) === 'file') return { ok: false, error: 'Этот принтер не печатает на бумаге, а сохраняет файл. Выберите принтер этикеток.' }
    // Страница — наклейка, при повороте на 90° и 270° — «стоя»: поворот присылает окно (он же
    // в настройке; окно рисовало по ней), нет его — из настройки
    const rot = req && req.rot !== undefined ? rotationOf(req.rot) : rotationOf(cfg.rot, cfg.flip)
    const size = labelPage(labelSize(req, cfg), rot)
    return await new Promise((resolve) => {
      win.webContents.print(labelPrintOptions({ printer: cfg.printer, ...size }), (done, reason) => {
        if (!done) log.warn(`наклейки не напечатаны (${cfg.printer}, ${size.w}×${size.h} мм): ${reason || ''}`)
        resolve(done ? { ok: true } : { ok: false, error: 'Принтер не принял задание. Проверьте, что он включён и подключён.' })
      })
    })
  })

  // ── Табло покупателя на COM-порту (1.7.6) ──
  // Байты собирает окно (client/src/lib/tablo.js) из того же, что идёт на экран покупателя;
  // здесь — настройка этого компьютера и запись в порт (tablo.mjs)
  const tabloWrite = createTabloWriter({
    runMode: (port, args) =>
      new Promise((resolve) => {
        execFile('mode.com', args, { windowsHide: true, timeout: 5000 }, () => resolve())
      }),
    openPort: async (path, buf) => {
      const fh = await fs.promises.open(path, 'w')
      try {
        await Promise.race([fh.write(buf), new Promise((_, no) => setTimeout(() => no(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), 3000))])
      } finally {
        await fh.close().catch(() => {})
      }
    },
  })
  ipcMain.handle('tablo:config', (event) => (trusted(event) && gateway.activeRole() ? settings.get().tablo : null))
  ipcMain.handle('tablo:setConfig', (event, cfg) => {
    if (!trusted(event) || !allowed('settings.devices')) return null
    return settings.set({ tablo: sanitizeTablo(cfg) }).tablo
  })
  ipcMain.handle('tablo:ports', async (event) => {
    if (!trusted(event) || !gateway.activeRole()) return []
    const r = await runPowerShell({ spawn, script: PORTS_SCRIPT, timeoutMs: 10000 })
    return portsFrom(r.stdout)
  })
  ipcMain.handle('tablo:write', async (event, raw) => {
    if (!trusted(event) || !gateway.activeRole()) return { ok: false, error: 'Требуется вход в систему' }
    const buf = tabloBytesIn(raw)
    if (!buf) return { ok: false, error: 'Неверные данные для табло.' }
    const r = await tabloWrite(settings.get().tablo, buf)
    if (!r.ok) log.warn('табло: ' + r.error)
    return r
  })

  // ── Выгрузка в Excel ──
  // Файл собирает страница, сохраняет основная часть: в программе страница живёт по
  // адресу app://, и обычное скачивание с неё обрывается, не записав ни байта. Путь
  // выбирает человек в окне «Сохранить как»; от страницы — только имя и сам файл
  ipcMain.handle('file:save-xlsx', async (event, req) => {
    if (!trusted(event) || !gateway.activeRole()) return { ok: false, error: 'Требуется вход в систему' }
    const bytes = xlsxBytes(req?.bytes)
    if (!bytes) return { ok: false, error: 'Файл не получился. Повторите.' }
    try {
      const r = await dialog.showSaveDialog(win, {
        title: 'Сохранить таблицу Excel',
        defaultPath: join(app.getPath('documents'), safeXlsxName(req?.name)),
        filters: [{ name: 'Excel', extensions: ['xlsx'] }],
      })
      if (r.canceled || !r.filePath) return { ok: false, canceled: true }
      const path = /\.xlsx$/i.test(r.filePath) ? r.filePath : r.filePath + '.xlsx'
      fs.writeFileSync(path, bytes)
      // Показать файл в Проводнике: человек сразу видит, куда лёг файл
      shell.showItemInFolder(path)
      return { ok: true, path }
    } catch (e) {
      log.warn('Excel не сохранён: ' + (e?.message || e))
      return { ok: false, error: 'Не получилось сохранить файл. Повторите.' }
    }
  })

  // ── Товары для весов: TXT (1.8.49) ──
  // Тем же путём, что и Excel: страница собрала файл, путь выбирает человек
  ipcMain.handle('file:save-txt', async (event, req) => {
    if (!trusted(event) || !gateway.activeRole()) return { ok: false, error: 'Требуется вход в систему' }
    const bytes = txtBytes(req?.bytes)
    if (!bytes) return { ok: false, error: 'Файл не получился. Повторите.' }
    try {
      const r = await dialog.showSaveDialog(win, {
        title: 'Сохранить файл TXT',
        defaultPath: join(app.getPath('documents'), safeTxtName(req?.name)),
        filters: [{ name: 'Текст', extensions: ['txt'] }],
      })
      if (r.canceled || !r.filePath) return { ok: false, canceled: true }
      const path = /\.txt$/i.test(r.filePath) ? r.filePath : r.filePath + '.txt'
      fs.writeFileSync(path, bytes)
      shell.showItemInFolder(path)
      return { ok: true, path }
    } catch (e) {
      log.warn('TXT не сохранён: ' + (e?.message || e))
      return { ok: false, error: 'Не получилось сохранить файл. Повторите.' }
    }
  })

  ipcMain.handle('update:check', async (event) => {
    if (!trusted(event)) return null
    await updater.check()
    return fullStatus()
  })
  ipcMain.handle('update:install', (event) => (trusted(event) && gateway.activeRole() ? updater.install() : false))

  // ── Окно живёт в своём отделении ──
  // У окна отдельное хранилище и отдельные сетевые правила. Запросы основной части
  // идут мимо них, поэтому окну можно закрыть сеть целиком, не мешая самой программе.
  const ses = session.fromPartition('persist:apteka')

  registerAppProtocol({ protocol: ses.protocol, readFile, root: RENDERER, fonts: FONTS, screen: SCREEN })

  // Окну в интернет незачем: все запросы делает основная часть. Закрываем сеть
  // и здесь, а не только правилами страницы, — двумя замками, а не одним.
  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (details, done) => {
    done({ cancel: !(DEV_ORIGIN && isDevServer(details.url)) })
  })

  // Из разрешений нужна только камера — ею читают штрихкод, когда нет сканера.
  // Микрофон, геолокация, уведомления и прочее программе не нужны и не выдаются.
  ses.setPermissionRequestHandler((contents, permission, done, details) => {
    const ok =
      permission === 'media' &&
      isOurs(details?.requestingUrl || contents?.getURL() || '') &&
      (details?.mediaTypes || []).every((t) => t === 'video')
    done(ok)
  })
  ses.setPermissionCheckHandler((_contents, permission, origin) => permission === 'media' && isOurs(origin || ''))

  if (!DEV_URL && !fs.existsSync(join(RENDERER, 'index.html'))) {
    throw new Error('Интерфейс программы не собран. Выполните «npm run electron:build» в папке desktop.')
  }

  liteShown = liteNow().active
  createWindow(ses, userData, { lite: liteShown })
  // Настоящий ответ о видеокарте — когда окно загрузилось и Electron её опросил. И после
  // каждой перезагрузки окна (после сбоя) — заново: из командной строки окно прочитает
  // вид на момент запуска, а он мог с тех пор измениться
  win.webContents.on('did-finish-load', () => {
    setTimeout(() => {
      liteShown = null
      recheckLite()
    }, gpuKnown ? 300 : 3000)
  })
  // Видеокарта отказала посреди работы — Electron перешёл на отрисовку без неё
  app.on('child-process-gone', (_e, d) => {
    if (d?.type === 'GPU') setTimeout(recheckLite, 1000)
  })

  // ── Экран покупателя ──
  // Второй экран моноблока: корзина и итог. Открывается сам, если второй экран есть
  // (customer-window.mjs); закрывается вместе с окном кассы
  const customer = createCustomerScreen({
    BrowserWindow,
    screen,
    ipcMain,
    ses,
    settings,
    mainWindow: () => win,
    trusted,
    allowed,
    activeRole: () => gateway.activeRole(),
    preload: join(ROOT, 'src', 'customer-preload.cjs'),
    url: SCREEN_URL,
    isOurs,
    dev: DEV,
    log,
    // Логотип магазина (1.6.4): на приветствии, над названием магазина
    logo: () => gateway.shopLogo(),
  })
  logoChanged = () => customer.refresh()
  win.once('ready-to-show', () => {
    setTimeout(() => {
      try {
        customer.place()
      } catch (e) {
        log.warn('экран покупателя не открылся', e)
      }
    }, 400)
  })
  // Кассу перенесли на другой экран — покупатель уступает ей место
  win.on('move', () => customer.mainMoved())
  win.on('closed', () => customer.close())
}

// Сервер разработки интерфейса: сама страница и её горячая подмена кода
// Последний момент, который программа уже видела, — из общей базы, не открывая её
// по-настоящему: без перестройки под новую версию и без записи. Не вышло — ноль
function peekSeen(file) {
  let db = null
  try {
    db = new Database(file, { readonly: true, fileMustExist: true })
    const row = db.prepare("SELECT value FROM meta WHERE key = 'clock'").get()
    const seen = Number(JSON.parse(row?.value || 'null')?.seen)
    return Number.isFinite(seen) && seen > 0 ? seen : 0
  } catch {
    return 0
  } finally {
    try {
      db?.close()
    } catch {
      /* не открылась — закрывать нечего */
    }
  }
}

// Местное время для имени папки сохранённой копии: «2026-10-18 12-40» (двоеточие в
// именах папок Windows запрещено)
function localStamp(ms) {
  const d = new Date(ms)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}`
}

function isDevServer(url) {
  try {
    const u = new URL(url)
    const d = new URL(DEV_URL)
    return u.hostname === d.hostname && u.port === d.port
  } catch {
    return false
  }
}

function createWindow(ses, userData, { lite = false } = {}) {
  const state = createWindowState({ file: join(userData, 'window.json'), fs })
  const saved = state.load()

  win = new BrowserWindow({
    width: saved.width,
    height: saved.height,
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    show: false, // показываем готовым: пустой белый прямоугольник при запуске ни к чему
    backgroundColor: '#f3f5fa',
    title: 'FinMax POS',
    icon: fs.existsSync(ICON) ? ICON : undefined,
    webPreferences: {
      session: ses,
      preload: join(ROOT, 'src', 'preload.cjs'),
      // Три замка окна: своя среда исполнения, песочница, никакого Node на странице
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
      // Инструменты разработчика — только при запуске из исходников
      devTools: DEV,
      // Облегчённый вид — с первого кадра (окно читает его из своей командной строки)
      additionalArguments: lite ? [LITE_ARG] : [],
    },
  })

  // ── На весь экран при каждом запуске ──
  // Касса — главное окно на компьютере магазина: ни заголовка окна, ни панели задач
  // Windows. Свернуть и закрыть программу можно её собственными кнопками (полоса внизу,
  // экран входа), F11 выходит в обычное окно — то, каким его закрыли в прошлый раз.
  win.once('ready-to-show', () => {
    win.setFullScreen(true)
    win.show()
  })
  // Окно, в которое программа выходит по F11: при запуске — каким его закрыли в прошлый
  // раз, дальше — каким оно было перед возвратом на весь экран
  let windowed = { maximized: saved.maximized, width: saved.width, height: saved.height }
  const keepMaximized = () => {
    if (win && !win.isDestroyed() && !win.isFullScreen() && !win.isMinimized() && !win.isMaximized()) win.maximize()
  }
  const toggleFullScreen = () => {
    // Свёрнутое окно сначала разворачивают — переключать его вслепую незачем
    if (win.isMinimized()) return
    if (!win.isFullScreen()) {
      windowed = { maximized: win.isMaximized(), ...win.getNormalBounds() }
      win.setFullScreen(true)
      return
    }
    // Выход из полного экрана Windows делает сам и возвращает окно, каким оно было до
    // него. Окно своего размера — точно, до точки: оно и создано этого размера. А
    // развёрнутым окно перед полным экраном могло и не быть (при запуске оно скрытое,
    // после сворачивания Windows возвращает его неразвёрнутым) — разворачиваем сами.
    // И через мгновение проверяем ещё дважды: если Windows закончит возврат позже, он
    // перебил бы наше «развернуть»
    win.setFullScreen(false)
    if (!windowed.maximized) return
    keepMaximized()
    setTimeout(keepMaximized, 150)
    setTimeout(keepMaximized, 600)
  }
  win.on('close', () => {
    // Закрыли на весь экран — запоминаем окно, в которое вышли бы по F11
    const max = win.isMaximized()
    const now = win.isFullScreen() ? windowed : { maximized: max, ...(max ? win.getNormalBounds() : win.getBounds()) }
    state.save(settleSize({ width: now.width, height: now.height, maximized: now.maximized }, saved))
  })
  win.on('closed', () => {
    win = null
  })
  win.webContents.on('render-process-gone', (_event, details) => {
    log.error('окно аварийно закрылось', details?.reason || '')
    // Касса не должна оставаться с мёртвым окном: открываем заново
    if (win && !win.isDestroyed() && details?.reason !== 'clean-exit') win.reload()
  })

  // F11 — весь экран / обычное окно; F12 — инструменты разработчика (только из исходников)
  win.webContents.on('before-input-event', (event, input) => {
    const action = windowKey(input, { dev: DEV })
    if (action === 'fullscreen') {
      event.preventDefault()
      toggleFullScreen()
    } else if (action === 'devtools') {
      win.webContents.toggleDevTools()
    }
  })

  win.loadURL(DEV_URL || START_URL).catch((e) => log.error('страница не открылась', e))
}
