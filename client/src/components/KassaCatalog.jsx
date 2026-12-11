import { memo } from 'react'
import { money } from '../db/store'
import { isVesovoy, kgText, isDivisible, pricePerPiece, sellableUnits, stockUnits, expiredUnits, hasExpired, edinica, pieceLabel, unitsText } from '../lib/units'
import { isSaleComposite, compositeBuildable } from '../lib/recipe'
// Доллар в цене товара (1.8.37): долларовый товар и в каталоге стоит в долларах — кассир
// видит ровно ту цену, по которой товар уйдёт в чек
import { tovarVUsd, dollary } from '../lib/valyuta'
import { useT } from '../lib/i18n'

// ── Каталог кассы ──
//
// Список товаров, который виден всегда, а не только пока что-то набираешь.
// Нужен там, где сканер не помогает: штрихкод стёрся, его нет вовсе, или
// покупатель спрашивает «что у вас есть от кашля». Заодно кассир видит цену
// и остаток ДО того, как товар попал в чек.
//
// Строки — кнопки, а не строки таблицы. На них можно нажать и пальцем, и с
// клавиатуры, а слово «таблица» на кассе остаётся за чеком.
//
// Список режется по LIMIT: в настоящем магазине 3–8 тысяч наименований, и рисовать
// их все на каждое нажатие клавиши значило бы тормозить кассу ради строк,
// до которых никто не долистает. Вместо этого просим уточнить поиск.

export const LIMIT = 100

// Остаток словами: «12 уп», «12 уп + 3 шт», у весового — «12,35 кг» или в мешках «2 уп +
// 10 кг» (1.5.12). С переводом подписей: каталог открыт и на таджикском
const ostatok = (p, t) => unitsText(stockUnits(p), p, t)

function KassaCatalog({ rows, byId, total, hi, showHi, outside, loading, noProducts, onPick, onFoto }) {
  const t = useT()

  if (loading) return <div className="empty">{t('Список товаров загружается…')}</div>
  if (noProducts) return <div className="empty">{t('Товаров пока нет. Заведите их в разделе «Товары».')}</div>
  if (!rows.length) return <div className="empty">{t('Ничего не найдено')}</div>

  return (
    <>
      {outside && (
        <div className="kc-note">{t('В этой категории не найдено — показаны товары из других категорий')}</div>
      )}
      <div className="kc-list" role="listbox" aria-label={t('Каталог')}>
        {rows.map((p, n) => {
          // Составной товар (1.8.5): доступно = сколько можно собрать из ингредиентов.
          // У сделанного заранее выпуском (1.8.33) остаток свой — считаем как у обычного
          const composite = isSaleComposite(p)
          const sell = composite ? compositeBuildable(p, byId) : sellableUnits(p)
          const net = sell <= 0
          return (
            <button
              key={p.id}
              type="button"
              role="option"
              aria-selected={showHi && n === hi}
              className={'kc-row' + (showHi && n === hi ? ' hi' : '') + (net ? ' net' : '')}
              // Не даём кнопке забрать фокус: он должен остаться в поле сканера,
              // иначе следующий скан после нажатия мышью ушёл бы в никуда
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onPick(p)}
            >
              {p.image && (
                /* Клик по фото — просмотр во весь экран, товар в чек не добавляется */
                <img
                  className="kc-foto"
                  src={p.image}
                  alt=""
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.stopPropagation()
                    onFoto && onFoto(p)
                  }}
                />
              )}
              <span className="kc-name">
                <b>{p.name}</b>
                <span className="tag-cat">
                  {p.dosage ? `${p.dosage} · ` : ''}{p.barcode}
                </span>
              </span>
              {/* Цена, цена штуки и остаток — столбиком справа. Колонка каталога
                  узкая, и поставленные в ряд они не оставили бы места названию */}
              <span className="kc-right">
                <b className="kc-price">{tovarVUsd(p) ? dollary(p.priceUsd) : money(p.price)}</b>
                {/* Весовой без мешка — «за 1 кг»; в мешке и делимая упаковка — цена мешка и
                    цена килограмма (штуки) под ней. У долларового товара вместо цены штуки —
                    цена в сомони: по ней печатают ценник, но в чек идёт долларовая */}
                {tovarVUsd(p)
                  ? <span className="tag-cat">{money(p.price)}</span>
                  : isVesovoy(p) && !isDivisible(p)
                  ? <span className="tag-cat">{t('за 1')} {t(edinica(p))}</span>
                  : isDivisible(p) && <span className="tag-cat">{money(pricePerPiece(p))}/{t(pieceLabel(p))}</span>}
                <span className={'badge ' + (net ? 'debt' : composite ? 'ok' : p.stock <= p.minStock ? 'low' : 'ok')}>
                  {composite ? (net ? t('нет') : `${t('собрать')} ${sell}`) : net && stockUnits(p) <= 0 ? t('нет') : ostatok(p, t)}
                </span>
                {hasExpired(p) && (
                  <span className="tag-cat kc-exp">
                    {t('просрочено')} {isVesovoy(p) ? `${kgText(expiredUnits(p))} ${t(edinica(p))}` : `${expiredUnits(p)} ${t('шт')}`}
                  </span>
                )}
              </span>
            </button>
          )
        })}
      </div>
      {total > rows.length && (
        <div className="kc-note">
          {t('Показаны первые')} {rows.length} {t('из')} {total} — {t('уточните поиск или выберите категорию')}
        </div>
      )}
    </>
  )
}

// Чек меняется на каждое нажатие «+» и каждую цифру скидки — каталог от этого
// не зависит и перерисовываться не должен
export default memo(KassaCatalog)
