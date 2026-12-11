// ── Товары приходят изменениями, а не всем списком (1.8.35) ──
//
// В магазине с 11 000 товаров список весит около четырёх мегабайт. Сайт забирал его
// целиком при каждом опросе — каждые восемь секунд, а при живом соединении ещё и на
// каждую продажу: у проданного товара меняется остаток, и сервер говорил «раздел
// устарел». Страница на это замирала, а связь в магазине не резиновая.
//
// Теперь сервер досылает только то, что изменилось (server: GET /products?since=…),
// а здесь изменения вкладываются в уже имеющийся список. Порядок у списка один —
// по названию, как его отдаёт сервер: правка остаётся на своём месте, новый товар
// встаёт куда положено двоичным поиском, а переименованный переезжает.
//
// Расширение в путях указано намеренно: файл загружается и проверками, без сборщика.

// Один сравниватель на всю программу: Intl.Collator с указанием языка, заведённый
// заново на каждое сравнение, — самое дорогое, что бывает в сортировке списков
const COLL = typeof Intl !== 'undefined' && Intl.Collator ? new Intl.Collator('ru') : null
export const sravnitImena = (a, b) => (COLL ? COLL.compare(String(a ?? ''), String(b ?? '')) : String(a ?? '') < String(b ?? '') ? -1 : String(a ?? '') > String(b ?? '') ? 1 : 0)

// Весь список по названию — тем же сравнителем, каким потом ищется место новому
// товару. Иначе порядок сервера и порядок вставки понемногу расходились бы
export const poImeni = (rows) => [...(Array.isArray(rows) ? rows : [])].sort((a, b) => sravnitImena(a?.name, b?.name))

// Куда встать товару с таким названием, чтобы список остался по алфавиту
export function mesto(list, name) {
  let lo = 0
  let hi = list.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (sravnitImena(list[mid]?.name, name) <= 0) lo = mid + 1
    else hi = mid
  }
  return lo
}

// Вложить присланные изменения в список. upsert — заведённые и изменённые карточки,
// remove — номера удалённых. Возвращает НОВЫЙ список (старый не трогаем: на него
// смотрят экраны)
export function slitTovary(prev, upsert, remove) {
  const bylo = Array.isArray(prev) ? prev : []
  const pravki = new Map((Array.isArray(upsert) ? upsert : []).filter((p) => p && p.id).map((p) => [p.id, p]))
  const ubrat = new Set(Array.isArray(remove) ? remove : [])
  if (!pravki.size && !ubrat.size) return bylo

  const spisok = []
  const pereehali = [] // переименованные: на прежнем месте им уже не стоять
  for (const p of bylo) {
    if (ubrat.has(p.id)) continue
    const nov = pravki.get(p.id)
    if (!nov) {
      spisok.push(p)
      continue
    }
    pravki.delete(p.id)
    if (String(nov.name ?? '') === String(p.name ?? '')) spisok.push(nov)
    else pereehali.push(nov)
  }
  // Остальное из pravki — новые товары
  for (const p of pravki.values()) pereehali.push(p)
  // Вставляем по алфавиту. Сначала сортируем сами вставки: так каждая следующая
  // ищется в уже готовом списке и порядок не зависит от того, в каком они пришли
  pereehali.sort((a, b) => sravnitImena(a.name, b.name))
  for (const p of pereehali) spisok.splice(mesto(spisok, p.name), 0, p)
  return spisok
}
