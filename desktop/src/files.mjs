// ── Файлы, которые собирает страница ──
//
// Выгрузку в Excel собирает окно, а сохраняет основная часть: в программе страница
// живёт по своему адресу (app://), и обычное скачивание с неё обрывается, не записав
// ни байта. Окно передаёт готовый файл и имя, основная часть спрашивает человека,
// куда сохранить, — путь выбирает он, а не страница.
//
// Поэтому здесь только то, что можно проверить без Electron: имя файла и сам файл.

// Excel больше 25 МБ из кассы не бывает — это уже ошибка, а не таблица
export const MAX_XLSX_BYTES = 25 * 1024 * 1024

// Знаки, которые Windows не пускает в имя файла (обратная черта — по коду: так её не
// спутать с началом особого знака в строке)
const ZAPRET = '<>:"/|?*' + String.fromCharCode(92)

// Имя для окна «Сохранить как»: без путей, этих знаков и невидимых управляющих, не
// длиннее 120 знаков и всегда с нужным расширением
function safeName(raw, ext) {
  const base = String(raw ?? '')
    .replace(new RegExp('[.]' + ext + '$', 'i'), '')
    .split('')
    .map((ch) => (ch.charCodeAt(0) < 32 || ZAPRET.includes(ch) ? ' ' : ch))
    .join('')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+|[\s.]+$/g, '')
    .slice(0, 120)
    .trim()
  return (base || 'FinMax') + '.' + ext
}

export const safeXlsxName = (raw) => safeName(raw, 'xlsx')
// Файл товаров для весов (1.8.49)
export const safeTxtName = (raw) => safeName(raw, 'txt')
// PDF из экрана печати: «Товары 2026-10-18.pdf», «Чек продажи 2026-10-18.pdf»
export const safePdfName = (raw) => safeName(raw, 'pdf')

// Похоже ли на текст: байты, разумный размер и ни одного нулевого байта — в тексте его не
// бывает, а в программах и картинках он есть всегда. Кодировку не разбираем: для весов
// она своя, её выбирает человек. Возвращает Buffer для записи или null
export const MAX_TXT_BYTES = 5 * 1024 * 1024
export function txtBytes(raw) {
  if (!raw || !ArrayBuffer.isView(raw)) return null
  const buf = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength)
  if (!buf.length || buf.length > MAX_TXT_BYTES || buf.includes(0)) return null
  return buf
}

// Похоже ли на настоящий .xlsx: байты, разумный размер и подпись zip («PK») в начале.
// Возвращает Buffer для записи или null
export function xlsxBytes(raw) {
  if (!raw || !ArrayBuffer.isView(raw)) return null
  const buf = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength)
  if (buf.length < 4 || buf.length > MAX_XLSX_BYTES) return null
  if (buf[0] !== 0x50 || buf[1] !== 0x4b) return null
  return buf
}
