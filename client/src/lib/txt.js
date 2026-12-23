// ── Сохранить текстовый файл ──
//
// Байты собирает страница: кодировка у файла для весов своя (lib/vesyFayl.js). Дальше —
// как с Excel (lib/excel.js): в программе для Windows файл записывает её основная часть
// через окно «Сохранить как», на сайте — обычное скачивание.
// true — сохранён, false — человек закрыл окно «Сохранить как»
import { bridge } from './desktop.js'

export async function skachatTxt(fayl, bytes) {
  if (bridge) {
    // Программа старше 1.8.49 текст сохранять не умеет, а скачивание со страницы в ней
    // обрывается, не записав ни байта: лучше сказать прямо
    if (!bridge.file?.saveTxt) throw new Error('Обновите программу: эта версия сохраняет только Excel')
    const r = await bridge.file.saveTxt(fayl + '.txt', bytes)
    if (r?.canceled) return false
    if (!r?.ok) throw new Error(r?.error || 'Не получилось сохранить файл')
    return true
  }
  const url = URL.createObjectURL(new Blob([bytes], { type: 'text/plain' }))
  const a = document.createElement('a')
  a.href = url
  a.download = fayl + '.txt'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 0)
  return true
}
