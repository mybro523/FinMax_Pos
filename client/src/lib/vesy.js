// ── Весы с печатью этикеток ──
//
// Магазинные весы печатают этикетку со штрихкодом EAN-13, в котором зашито не
// «что за товар», а конкретное взвешивание: ПП ККККК ВВВВВ К — префикс, код
// товара (как он вбит в весы), вес в граммах и контрольная цифра. Касса узнаёт
// такие коды по префиксу, находит весовой товар по коду и кладёт в чек точный вес.
//
// Настройка живёт на этом устройстве (localStorage): весы общие на точку, и
// задать префикс нужно один раз на каждой кассе — как и принтер.
//
// Расширение в пути указано намеренно: файл загружается и проверками, без сборщика.
import { isKg } from './units.js'

const KEY = 'apteka_vesy'

export const VESY_PUSTO = { on: false, prefix: '22', codeLen: 5 }

const chislo = (v, def) => (Number.isInteger(Number(v)) ? Number(v) : def)

function chistka(v) {
  const r = v && typeof v === 'object' ? v : {}
  const prefix = /^\d{2}$/.test(String(r.prefix)) ? String(r.prefix) : VESY_PUSTO.prefix
  const codeLen = [4, 5, 6].includes(chislo(r.codeLen, 5)) ? chislo(r.codeLen, 5) : 5
  return { on: r.on === true, prefix, codeLen }
}

export function getVesy() {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? chistka(JSON.parse(raw)) : { ...VESY_PUSTO }
  } catch {
    return { ...VESY_PUSTO } // приватный режим или испорченная запись
  }
}

export function saveVesy(v) {
  const clean = chistka(v)
  try {
    localStorage.setItem(KEY, JSON.stringify(clean))
  } catch {
    /* негде хранить — настройка просто не переживёт перезапуск */
  }
  return clean
}

// Разобрать штрихкод с этикетки весов. Не этикетка — null, и касса ищет товар
// как обычно. Контрольную цифру не перепроверяем: её уже проверил сканер.
export function parseVesEtiketku(raw, cfg = getVesy()) {
  if (!cfg?.on) return null
  const s = String(raw || '').trim()
  if (!/^\d{13}$/.test(s) || !s.startsWith(cfg.prefix)) return null
  const code = s.slice(cfg.prefix.length, cfg.prefix.length + cfg.codeLen)
  const grams = parseInt(s.slice(cfg.prefix.length + cfg.codeLen, 12), 10)
  if (!grams || grams <= 0) return null
  return { code, grams }
}

// ── Номер весового товара ──
// Число из поля «Штрихкод», если это короткий код для весов (до 6 цифр). В весы его
// вбивают без ведущих нулей, на этикетке они есть, а в карточку пишут и так и так: «84»,
// «0084», «00084» — один и тот же номер. Не короткий код — null
export function kodVesov(v) {
  const s = String(v ?? '').trim()
  if (!/^\d{1,6}$/.test(s)) return null
  const n = Number(s)
  return n > 0 ? n : null
}

// Весовой товар по коду с этикетки. До 1.8.49 «0084» в карточке касса не находила: она
// знала только «84» и ровно столько нулей, сколько на этикетке. Сначала ищем среди того,
// что продаётся: сырьё с тем же номером покупателю не взвешивают
export function productPoVesKodu(products, code) {
  const n = kodVesov(code)
  if (n === null) return null
  let zapas = null
  for (const p of products || []) {
    if (!isKg(p) || kodVesov(p.barcode) !== n) continue
    if (p.forSale !== false) return p
    zapas = zapas || p
  }
  return zapas
}
