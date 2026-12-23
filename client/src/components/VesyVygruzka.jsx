import { useMemo, useRef, useState } from 'react'
import { LuFileSpreadsheet, LuFileText, LuFileUp, LuHash, LuX } from 'react-icons/lu'
import { Modal, useToast } from './ui'
import { api } from '../db/api'
import { useCan } from '../db/auth'
import { money, refresh, useCollection } from '../db/store'
import { skachatXlsx } from '../lib/excel'
import { useT } from '../lib/i18n'
import { dayKey } from '../lib/time'
import { skachatTxt } from '../lib/txt'
import { getVesy } from '../lib/vesy'
import {
  KODIROVKI, PRICHINY, getFormat, prochitatFaylVesov, razdatNomera, razobratTovary, saveFormat, tekstVesov, vBayty, zamenit,
} from '../lib/vesyFayl'

// ── Товары для весов: TXT и Excel (1.8.49) ──
//
// Окно показывает ДО сохранения, что попадёт в файл, что нет и почему. Файл из самих весов
// здесь не обязателен, но с ним спокойнее: по нему видно, под какими номерами в весах уже
// лежат другие товары, и какая у файла кодировка. Раздать номера без него нельзя — новый
// номер мог бы заменить на весах чужой товар.
const nomer4 = (n) => String(n).padStart(4, '0')

export default function VesyVygruzka({ onClose }) {
  const t = useT()
  const toast = useToast()
  const can = useCan()
  const products = useCollection('products')
  const input = useRef(null)
  const [cfg] = useState(() => getVesy())
  const [format, setFormat] = useState(() => getFormat())
  const [fayl, setFayl] = useState(null) // { fileName, kod, eol, stroki, neponyatno }
  const [novye, setNovye] = useState(false) // весы новые, товаров в них ещё нет
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState('') // что делаем: txt, xlsx, kody
  const [razdacha, setRazdacha] = useState(false) // открыт список «какой товар какой номер получит»
  const [snyaty, setSnyaty] = useState(() => new Set()) // у кого галочку сняли
  const [zapisano, setZapisano] = useState(0) // сколько номеров уже записано — видно, что идёт

  const { goda, net } = useMemo(() => razobratTovary(products), [products])
  const chuzhie = useMemo(() => zamenit(goda, fayl), [goda, fayl])
  const kandidaty = useMemo(() => net.filter((x) => x.mozhno), [net])
  const plan = useMemo(() => (razdacha ? razdatNomera(net, products, fayl) : []), [razdacha, net, products, fayl])
  const vybrano = plan.filter((x) => x.stanet !== null && !snyaty.has(x.id))
  const mozhnoRazdat = !!fayl || novye

  const setKod = (kod) => {
    const v = { ...format, kod }
    setFormat(v)
    saveFormat(v)
  }

  async function vybratFayl(f) {
    if (!f) return
    setErr('')
    try {
      const r = prochitatFaylVesov(new Uint8Array(await f.arrayBuffer()))
      setFayl({ fileName: f.name, ...r })
      setNovye(false)
      // Кодировка и перевод строки — как в самом файле весов: его весы точно читают
      const v = { kod: r.kod || format.kod, eol: r.eol || format.eol }
      setFormat(v)
      saveFormat(v)
    } catch (e) {
      setFayl(null)
      setRazdacha(false)
      setErr(t(e.message))
    } finally {
      if (input.current) input.current.value = ''
    }
  }

  // Имя файла — латиницей: программы весов бывают старые и русские имена не открывают
  const imyaFayla = () => `vesy-${dayKey()}`

  async function sohranit(vid) {
    setBusy(vid)
    setErr('')
    try {
      if (vid === 'txt') {
        const ok = await skachatTxt(imyaFayla(), vBayty(tekstVesov(goda, { prefix: cfg.prefix, eol: format.eol }), format.kod))
        if (ok) toast(`${t('Файл для весов готов, товаров')}: ${goda.length}`)
      } else {
        await skachatXlsx({
          fayl: imyaFayla(),
          list: t('Для весов'),
          prostoy: true,
          cols: [
            { header: t('Номер в весах'), key: 'nomer', width: 15 },
            { header: t('Код товара'), key: 'kod', width: 13 },
            { header: t('Наименование'), key: 'name', width: 52 },
            { header: t('Цена за 1 кг'), key: 'cena', width: 14, money: true },
          ],
          rows: goda.map((x) => ({ nomer: nomer4(x.nomer), kod: `${cfg.prefix}${String(x.nomer).padStart(5, '0')}`, name: x.name, cena: x.cena })),
        })
      }
    } catch (e) {
      setErr(t(e.message || 'Не получилось сохранить файл'))
    } finally {
      setBusy('')
    }
  }

  // Номера пишутся по одному, обычной правкой карточки: так они уходят и в журнал, и на
  // другие кассы, а отказ по одному товару не губит остальные
  async function zapisat() {
    if (!vybrano.length || busy) return
    setBusy('kody')
    setErr('')
    setZapisano(0)
    const otkaz = []
    let n = 0
    for (const x of vybrano) {
      try {
        await api.patch(`/products/${x.id}`, { barcode: String(x.stanet) })
        setZapisano(++n)
      } catch (e) {
        otkaz.push(`${x.product.name} — ${t(e.message)}`)
      }
    }
    await refresh('products')
    setBusy('')
    setRazdacha(false)
    setSnyaty(new Set())
    if (n) toast(`${t('Номера записаны, товаров')}: ${n}`)
    if (otkaz.length) setErr(`${t('Не записались')}: ${otkaz.slice(0, 5).join('; ')}${otkaz.length > 5 ? ` … ${t('и ещё')} ${otkaz.length - 5}` : ''}`)
  }

  const vkl = (id) =>
    setSnyaty((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  const zakryt = () => busy !== 'kody' && onClose()

  return (
    <Modal wide className="vesy-okno" title={t('Товары для весов')} onClose={zakryt}>
      <div className="mini-cards" style={{ marginBottom: 12 }}>
        <div className="mini-card">
          <div className="m-label">{t('Попадут в файл')}</div>
          <div className="m-value" data-testid="vesy-goda">{goda.length}</div>
        </div>
        <div className="mini-card">
          <div className="m-label">{t('Не попадут')}</div>
          <div className="m-value" style={{ color: net.length ? 'var(--warn)' : undefined }} data-testid="vesy-net">{net.length}</div>
        </div>
      </div>

      {goda.length + net.length === 0 && (
        <div className="note info" style={{ marginBottom: 12 }}>
          {t('Весовых товаров пока нет. В файл идут товары, которые продаются на килограммы.')}
        </div>
      )}

      {/* ── Файл из весов ── */}
      <div className="vesy-blok">
        <input ref={input} type="file" accept=".txt,.txp,.csv,text/plain" hidden onChange={(e) => vybratFayl(e.target.files?.[0])} data-testid="vesy-fayl" />
        {fayl ? (
          <div className="note info vesy-fayl" data-testid="vesy-fayl-itog">
            <div>
              <b>{fayl.fileName}</b>
              <div>{t('Товаров в весах')}: <b>{fayl.stroki.length}</b> · {t('Кодировка')}: {KODIROVKI[format.kod]}</div>
              {fayl.neponyatno > 0 && (
                <div style={{ color: 'var(--danger)' }}>{t('Не разобрано строк')}: {fayl.neponyatno}. {t('Номера из них программа не знает.')}</div>
              )}
            </div>
            <button type="button" className="btn ghost sm" onClick={() => { setFayl(null); setRazdacha(false) }} disabled={!!busy} title={t('Убрать')} aria-label={t('Убрать')}>
              <LuX size={15} />
            </button>
          </div>
        ) : (
          <>
            <button type="button" className="btn ghost" onClick={() => input.current?.click()} disabled={!!busy} data-testid="vesy-vybrat">
              <span className="ic"><LuFileUp size={16} /></span> {t('Показать файл из весов')}
            </button>
            <div className="tag-cat" style={{ marginTop: 6 }}>
              {t('Необязательно, но надёжнее: сохраните в программе весов то, что в них сейчас, и выберите этот TXT. Программа увидит занятые номера и возьмёт такую же кодировку.')}
            </div>
          </>
        )}
      </div>

      {chuzhie.length > 0 && (
        <div className="note warn" style={{ marginBottom: 12 }} data-testid="vesy-chuzhie">
          <b>{t('Под этими номерами в весах сейчас другие товары — файл их заменит')}: {chuzhie.length}</b>
          <ul className="vesy-spisok">
            {chuzhie.slice(0, 100).map((x) => (
              <li key={x.id}>{nomer4(x.nomer)}: {t('в весах')} «{x.vVesah}», {t('в программе')} «{x.name}»</li>
            ))}
            {chuzhie.length > 100 && <li>…{t('и ещё')} {chuzhie.length - 100}</li>}
          </ul>
        </div>
      )}

      {/* ── Кто не попал и почему ── */}
      {net.length > 0 && !razdacha && (
        <div className="vesy-blok" data-testid="vesy-ne-popali">
          <b>{t('Не попадут в файл')}</b>
          <ul className="vesy-spisok">
            {net.slice(0, 200).map((x) => (
              <li key={x.product.id}>{x.product.name} <span className="tag-cat">— {t(PRICHINY[x.why])}{x.why !== 'net' && x.why !== 'cena' && x.why !== 'dorogo' ? ` (${x.product.barcode})` : ''}</span></li>
            ))}
            {net.length > 200 && <li>…{t('и ещё')} {net.length - 200}</li>}
          </ul>
          {kandidaty.length > 0 && can('products.edit') && (
            <>
              <div className="vesy-razdat">
                <button type="button" className="btn ghost" disabled={!mozhnoRazdat || !!busy} onClick={() => setRazdacha(true)} data-testid="vesy-dat-kody">
                  <span className="ic"><LuHash size={16} /></span> {t('Дать номера')} ({kandidaty.length})
                </button>
                {!fayl && (
                  <label className="vesy-galka">
                    <input type="checkbox" checked={novye} onChange={(e) => setNovye(e.target.checked)} data-testid="vesy-novye" />
                    {t('Весы новые, товаров в них ещё нет')}
                  </label>
                )}
              </div>
              <div className="tag-cat">
                {mozhnoRazdat
                  ? t('Сначала увидите, какой товар какой номер получит. Заводские штрихкоды не изменятся.')
                  : t('Сначала покажите файл из весов: иначе новый номер может заменить в них чужой товар.')}
              </div>
            </>
          )}
        </div>
      )}

      {/* ── Кому какой номер ── */}
      {razdacha && (
        <div className="vesy-blok" data-testid="vesy-plan">
          <b>{t('Какой товар какой номер получит')}</b>
          <div className="note warn" style={{ margin: '8px 0' }}>
            {t('Номер встанет вместо прежнего штрихкода. Если на товаре уже наклеены этикетки со старым кодом, касса их больше не узнает — снимите с такого товара галочку.')}
          </div>
          <div className="vesy-tablica">
            <table>
              <thead>
                <tr><th></th><th>{t('Наименование')}</th><th>{t('Было')}</th><th className="num">{t('Станет')}</th></tr>
              </thead>
              <tbody>
                {plan.map((x) => (
                  <tr key={x.id}>
                    <td><input type="checkbox" checked={x.stanet !== null && !snyaty.has(x.id)} disabled={x.stanet === null || !!busy} onChange={() => vkl(x.id)} aria-label={x.product.name} /></td>
                    <td>{x.product.name}{x.izVesov && <div className="tag-cat">{t('уже есть в весах под этим номером')}</div>}</td>
                    <td className="tag-cat vesy-byl">{x.byl || '—'}</td>
                    <td className="num"><b>{x.stanet ?? t('номера кончились')}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="modal-actions">
            <button type="button" className="btn ghost" onClick={() => setRazdacha(false)} disabled={!!busy}>{t('Назад')}</button>
            <button type="button" className="btn" onClick={zapisat} disabled={!vybrano.length || !!busy} data-testid="vesy-zapisat">
              {busy === 'kody' ? `${t('Записываю…')} ${zapisano} / ${vybrano.length}` : `${t('Записать номера')} (${vybrano.length})`}
            </button>
          </div>
        </div>
      )}

      {/* ── Что попадёт ── */}
      {goda.length > 0 && !razdacha && (
        <div className="vesy-blok">
          <b>{t('Попадут в файл')}</b>
          <div className="vesy-tablica">
            <table data-testid="vesy-tablica">
              <thead>
                <tr><th>{t('Номер в весах')}</th><th>{t('Наименование')}</th><th className="num">{t('Цена за 1 кг')}</th></tr>
              </thead>
              <tbody>
                {goda.slice(0, 300).map((x) => (
                  <tr key={x.id}><td>{nomer4(x.nomer)}</td><td>{x.name}</td><td className="num">{money(x.cena)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          {goda.length > 300 && <div className="tag-cat">…{t('и ещё')} {goda.length - 300}</div>}
        </div>
      )}

      {/* Этикетки касса узнаёт по настройке ЭТОГО устройства — и она выключена с завода */}
      {!razdacha && !(cfg.on && cfg.codeLen === 5) && (
        <div className="note info" style={{ marginBottom: 12 }} data-testid="vesy-nastroyka">
          {t('Чтобы касса узнавала этикетки этих весов, включите на ней «Настройки → Кассы и устройства → Весы с этикетками» и выберите 5 цифр в коде товара.')}
        </div>
      )}

      {err && <div className="note err" role="alert" style={{ marginBottom: 12 }} data-testid="vesy-err">{err}</div>}

      {!razdacha && (
        <>
          <div className="field" style={{ maxWidth: 260 }}>
            <label htmlFor="vesy-kod">{t('Кодировка TXT')}</label>
            <select id="vesy-kod" value={format.kod} onChange={(e) => setKod(e.target.value)} disabled={!!busy} data-testid="vesy-kod">
              {Object.entries(KODIROVKI).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <div className="tag-cat">{t('Если на весах вместо названий непонятные знаки, выберите другую.')}</div>
          </div>
          <div className="modal-actions">
            <button type="button" className="btn ghost" onClick={zakryt}>{t('Закрыть')}</button>
            <button type="button" className="btn ghost" onClick={() => sohranit('xlsx')} disabled={!goda.length || !!busy} data-testid="vesy-xlsx">
              <span className="ic"><LuFileSpreadsheet size={16} /></span> {busy === 'xlsx' ? t('Готовим…') : t('Сохранить Excel')}
            </button>
            <button type="button" className="btn" onClick={() => sohranit('txt')} disabled={!goda.length || !!busy} data-testid="vesy-txt">
              <span className="ic"><LuFileText size={16} /></span> {busy === 'txt' ? t('Готовим…') : t('Сохранить TXT')}
            </button>
          </div>
        </>
      )}
    </Modal>
  )
}
