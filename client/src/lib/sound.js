// ── Звук сканера («бип») через Web Audio API (без аудиофайлов) ──
// Браузеры блокируют звук до первого «жеста» пользователя, поэтому
// аудио-контекст нужно разблокировать на первом касании/клике (unlockAudio).
let ctx
let unlocked = false

function sozdat() {
  if (ctx) return ctx
  const AC = window.AudioContext || window.webkitAudioContext
  if (!AC) return null
  ctx = new AC()
  return ctx
}

function ac() {
  const c = sozdat()
  if (!c) return null
  if (c.state === 'suspended') c.resume()
  return c
}

// ── Звуковой движок заводится заранее (1.8.35) ──
// Завести его стоит около трети секунды. Пока это делалось на первом нажатии клавиши,
// ровно на столько подвисала первая же буква, набранная в поиске или на кассе, — и на
// слабом компьютере магазина это было особенно заметно. Теперь движок заводится в
// свободную минуту после загрузки, а на жест человека остаётся только разблокировка:
// она мгновенная. Звук при этом молчит, пока его не попросят, — движок стоит на паузе
export function pregretAudio() {
  try {
    sozdat()
  } catch {
    /* звука не будет — работать это не мешает */
  }
}

// Разблокировка звука — вызывать из обработчика пользовательского жеста
export function unlockAudio() {
  const c = ac()
  if (!c) return
  if (!unlocked) {
    try {
      // короткий «тихий» буфер разблокирует аудио на iOS/Android
      const buf = c.createBuffer(1, 1, 22050)
      const src = c.createBufferSource()
      src.buffer = buf
      src.connect(c.destination)
      src.start(0)
      unlocked = true
    } catch {}
  }
}

function tone(freq, ms, when = 0, volume = 0.08) {
  const c = ac()
  if (!c) return
  const t0 = c.currentTime + when
  const osc = c.createOscillator()
  const gain = c.createGain()
  osc.type = 'square'
  osc.frequency.value = freq
  gain.gain.setValueAtTime(volume, t0)
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + ms / 1000)
  osc.connect(gain)
  gain.connect(c.destination)
  osc.start(t0)
  osc.stop(t0 + ms / 1000)
}

// Короткий высокий «бип» — успешное считывание штрихкода
export function beepOk() {
  try {
    tone(2300, 120)
    if (navigator.vibrate) navigator.vibrate(60)
  } catch {}
}

// Двойной низкий сигнал — ошибка / товар не найден
export function beepError() {
  try {
    tone(440, 130, 0)
    tone(330, 150, 0.14)
    if (navigator.vibrate) navigator.vibrate([60, 40, 60])
  } catch {}
}
