import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LuLock, LuPlus, LuPencil, LuTrash2, LuShieldCheck, LuCheck } from 'react-icons/lu'
import Layout from '../components/Layout'
import { useToast, useDialog } from '../components/ui'
import { api } from '../db/api'
import { onChanged, useConnection } from '../db/store'
import { useT } from '../lib/i18n'
import { PERMISSION_GROUPS, OWNER_ROLE_ID } from '../lib/permissions'
import { offPerms } from '../lib/moduli'
import ExportPechat, { PrintSheet } from '../components/ExportPechat'
import { skachatXlsx } from '../lib/excel'
import { getUser, useAuth, useCan } from '../db/auth'

// ── Роли и права ──
// Слева роли, справа права выбранной роли по группам. Владелец — особая роль:
// у него всегда всё, и менять это нельзя, иначе он мог бы запереть сам себя.
// Системную роль кассира нельзя удалить и переименовать, но права в ней
// владелец меняет как хочет. Свои роли — целиком его.
//
// С 1.8.48 раздел открывается правами: «Роли и права: просмотр» — только смотреть,
// «…менять права» — распоряжаться. Не владелец трогает лишь те права, которые есть у
// него самого: иначе он выдал бы себе через чужую роль всё, чего ему не дали. Такие
// галочки неактивны с подписью почему — сервер отвергает их тем же правилом

const sameSet = (a, b) => a.length === b.length && a.every((k) => b.includes(k))

export default function Roles() {
  const t = useT()
  const toast = useToast()
  const dialog = useDialog()
  const [roles, setRoles] = useState([])
  const [loading, setLoading] = useState(true)
  const [selId, setSelId] = useState(OWNER_ROLE_ID)
  const [draft, setDraft] = useState([]) // права выбранной роли, пока не сохранены
  const [saving, setSaving] = useState(false)
  // Права выключенных модулей магазина (lib/moduli.js) не показываются: раздела нет, и
  // давать на него право незачем. В роли они остаются как были — вернётся модуль, вернутся и они
  const me = useAuth()
  const can = useCan()
  // Можно ли вообще менять права и роли, и своё ли это право (не владельцу чужого нельзя)
  const mozhnoPravit = can('roles.edit') && !getUser()?.register
  const svoyo = (key) => can(key)
  const offKey = (me?.modulesOff || []).join(',')
  const groups = useMemo(() => {
    const off = offPerms(me)
    return PERMISSION_GROUPS.map((g) => ({ ...g, items: g.items.filter(([k]) => !off.has(k)) })).filter((g) => g.items.length)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offKey])
  const visibleKeys = useMemo(() => groups.flatMap((g) => g.items.map(([k]) => k)), [groups])

  // Список ни разу не загрузился (нет связи) — вместо «Ролей пока нет» строка об этом и
  // «Обновить»: иначе владелец решил бы, что роли пропали
  const [loadErr, setLoadErr] = useState(null)
  const loadedRef = useRef(false)
  const load = useCallback(async () => {
    try {
      const list = await api.get('/roles')
      setRoles(list)
      loadedRef.current = true
      setLoadErr(null)
    } catch (e) {
      // Список уже на экране (перечитывали) — он остаётся, о сбое говорит сообщение
      if (loadedRef.current) toast(e.message, 'err')
      else setLoadErr(e)
    } finally {
      setLoading(false)
    }
  }, [toast])
  useEffect(() => {
    load()
  }, [load])
  useEffect(() => onChanged((keys) => keys.includes('roles') && load()), [load])
  // Связь вернулась — перечитываем сами
  const conn = useConnection()
  const connWas = useRef(conn)
  useEffect(() => {
    if (connWas.current === 'error' && conn === 'ok') load()
    connWas.current = conn
  }, [conn, load])
  const retry = () => {
    setLoading(true)
    load()
  }

  const sel = roles.find((r) => r.id === selId) || roles[0] || null
  // Черновик берётся из роли, когда выбрали другую. Список ролей перечитывается и сам (роль
  // завели на другом устройстве) — несохранённые галочки при этом остаются: раньше они молча
  // сбрасывались, и «Сохранить права» пропадала. base — сохранённые права, с которых начат
  // черновик: по ним видно, трогали ли галочки и изменились ли права роли где-то ещё
  const baseRef = useRef({ id: null, perms: [] })
  useEffect(() => {
    const b = baseRef.current
    const id = sel ? sel.id : null
    const perms = sel ? sel.permissions : []
    if (b.id === id && sameSet(b.perms, perms)) return
    baseRef.current = { id, perms }
    if (b.id !== id || sameSet(draft, b.perms)) setDraft(perms)
    // Права этой роли сохранили в другом месте, а здесь галочки ещё не сохранены — черновик
    // остаётся, человек узнаёт об этом и решает сам
    else if (!sameSet(draft, perms)) toast(t('Права этой роли только что изменили в другом месте — ваши галочки ещё не сохранены'), 'err')
  }, [sel?.id, sel?.permissions]) // eslint-disable-line react-hooks/exhaustive-deps

  const owner = sel?.id === OWNER_ROLE_ID
  // Замок: права этой роли не трогаются — роль владельца или нет права менять
  const zamok = owner || !mozhnoPravit
  const dirty = !!sel && !zamok && !sameSet(draft, sel.permissions)
  const has = (key) => (owner ? true : draft.includes(key))
  const toggle = (key) => {
    if (zamok || !svoyo(key)) return
    setDraft((d) => (d.includes(key) ? d.filter((k) => k !== key) : [...d, key]))
  }
  const toggleGroup = (g) => {
    if (zamok) return
    // «Выбрать все» — только своими правами: чужие в роли остаются как были
    const keys = g.items.map(([k]) => k).filter(svoyo)
    if (!keys.length) return
    const all = keys.every((k) => draft.includes(k))
    setDraft((d) => (all ? d.filter((k) => !keys.includes(k)) : [...new Set([...d, ...keys])]))
  }

  async function save() {
    if (!sel || !dirty || saving || zamok) return
    setSaving(true)
    try {
      const r = await api.patch(`/roles/${sel.id}`, { permissions: draft })
      setRoles((ls) => ls.map((x) => (x.id === r.id ? r : x)))
      toast(t('Права сохранены'))
    } catch (e) {
      toast(e.message, 'err')
    } finally {
      setSaving(false)
    }
  }

  async function create() {
    const r = await dialog.prompt({
      title: t('Новая роль'),
      fields: [
        { name: 'name', label: t('Название роли'), placeholder: t('Напр. Старший кассир') },
        { name: 'description', label: t('Описание (необязательно)') },
      ],
      confirmText: t('Создать'),
    })
    if (!r || !r.name.trim()) return
    try {
      const role = await api.post('/roles', { name: r.name.trim(), description: (r.description || '').trim(), permissions: [] })
      setRoles((ls) => [...ls, role])
      setSelId(role.id)
      toast(t('Роль создана. Отметьте права и нажмите «Сохранить права»'))
    } catch (e) {
      toast(e.message, 'err')
    }
  }

  async function rename() {
    if (!sel || zamok) return
    const r = await dialog.prompt({
      title: t('Переименовать роль'),
      fields: [
        ...(sel.system ? [] : [{ name: 'name', label: t('Название роли'), defaultValue: sel.name }]),
        { name: 'description', label: t('Описание (необязательно)'), defaultValue: sel.description || '' },
      ],
      confirmText: t('Сохранить'),
    })
    if (!r) return
    const body = { description: (r.description || '').trim() }
    if (!sel.system && r.name && r.name.trim()) body.name = r.name.trim()
    try {
      const role = await api.patch(`/roles/${sel.id}`, body)
      setRoles((ls) => ls.map((x) => (x.id === role.id ? role : x)))
      toast(t('Роль изменена'))
    } catch (e) {
      toast(e.message, 'err')
    }
  }

  async function remove() {
    if (!sel || zamok || sel.system) return
    const ok = await dialog.confirm({
      title: `${t('Удалить роль')} «${sel.name}»?`,
      message: sel.people > 0
        ? `${t('На этой роли')} ${sel.people} ${t('чел.')} ${t('Сначала переведите их на другую роль в разделе «Сотрудники».')}`
        : t('Роль исчезнет из списка. Сотрудников на ней нет.'),
      danger: true,
      confirmText: t('Удалить'),
    })
    if (!ok) return
    try {
      await api.del(`/roles/${sel.id}`)
      setRoles((ls) => ls.filter((x) => x.id !== sel.id))
      setSelId(OWNER_ROLE_ID)
      toast(t('Роль удалена'))
    } catch (e) {
      toast(e.message, 'err')
    }
  }

  const total = visibleKeys.length

  // ── Выгрузка и печать: кому что можно — права строками, роли колонками ──
  // Сохранённые права ролей (несохранённая правка в выгрузку не попадает)
  const hasRole = (r, key) => r.id === OWNER_ROLE_ID || (r.permissions || []).includes(key)
  const exCols = [
    { header: t('Раздел'), key: 'group', width: 18 },
    { header: t('Право'), key: 'label', width: 44, wrap: true },
    ...roles.map((r) => ({ header: r.name, key: 'r_' + r.id, width: 14 })),
  ]
  const exRows = groups.flatMap((g) =>
    g.items.map(([key, label]) => ({
      group: t(g.title),
      label: t(label),
      ...Object.fromEntries(roles.map((r) => ['r_' + r.id, hasRole(r, key) ? '✓' : ''])),
    })),
  )
  const exItogi = {
    group: t('Прав включено'),
    ...Object.fromEntries(roles.map((r) => ['r_' + r.id, String(visibleKeys.filter((k) => hasRole(r, k)).length)])),
  }
  const exPodzag = `${t('Ролей')}: ${roles.length} · ${t('Всего прав')}: ${total} · ${t('Владельцу можно всё')}`
  const exportExcel = () =>
    skachatXlsx({ fayl: t('Роли и права'), zagolovok: `${getUser()?.pharmacy?.name || ''} — ${t('Роли и права')}`, podzag: exPodzag, cols: exCols, rows: exRows, itogi: exItogi })

  return (
    <Layout
      title={t('Роли и права')}
      subtitle={t('Кому что можно в магазине')}
      actions={
        <>
          <ExportPechat onExcel={exportExcel} />
          {mozhnoPravit && (
            <button className="btn" data-tour="roles.new" onClick={create}>
              <span className="ic"><LuPlus size={16} /></span> {t('Новая роль')}
            </button>
          )}
        </>
      }
    >
      <PrintSheet zagolovok={t('Роли и права')} podzag={exPodzag} cols={exCols} rows={exRows} itogi={exItogi} />
      {getUser()?.register && <div className="note info" style={{ marginBottom: 12 }}>{t('Сотрудников, их пароли и роли заводят и меняют на главном компьютере магазина.')}</div>}
      {!getUser()?.register && !mozhnoPravit && (
        <div className="note info" style={{ marginBottom: 12 }} data-testid="roles-tolko-smotret">{t('Вам открыт только просмотр: менять права ролей может тот, кому дано это право.')}</div>
      )}
      {loadErr && (
        <div className="note err" role="alert" style={{ marginBottom: 12, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ flex: '1 1 200px' }}>
            {loadErr.status === 0 ? t('Нет связи — список не загружен') : `${t('Список не загрузился')}: ${t(loadErr.message)}`}
          </span>
          <button type="button" className="btn ghost sm" onClick={retry} disabled={loading}>{t('Обновить')}</button>
        </div>
      )}
      <div className="roles">
        <aside className="panel roles-list" data-tour="roles.list">
          <h2><span className="h2-title"><span className="ic"><LuShieldCheck size={17} /></span>{t('Роли')}</span></h2>
          {roles.map((r) => (
            <button
              key={r.id}
              type="button"
              className={'role-item' + (sel?.id === r.id ? ' active' : '')}
              onClick={() => setSelId(r.id)}
            >
              <span className="role-item-main">
                <b>{r.name}</b>
                {/* role-item-n: на телефоне подпись переносится по точке, а не посреди «10 из 59» */}
                <span className="tag-cat">
                  <span className="role-item-n">{r.people} {t('чел.')}</span> ·{' '}
                  <span className="role-item-n">{r.id === OWNER_ROLE_ID ? t('все права') : `${r.permissions.filter((k) => visibleKeys.includes(k)).length} ${t('из')} ${total}`}</span>
                </span>
              </span>
              {r.system && <span className="role-lock" title={t('системная')}><LuLock size={14} /></span>}
            </button>
          ))}
          {!loading && !loadErr && roles.length === 0 && <div className="empty">{t('Ролей пока нет')}</div>}
        </aside>

        {/* dirty — есть несохранённые галочки: на телефоне «Сохранить права» тогда стоит внизу
            экрана (m-lyudi.css), а не только над списком из шести десятков прав. owner — у
            владельца на телефоне неактивной «Сохранить права» нет вовсе */}
        {sel && (
          <section className={'panel roles-editor' + (dirty ? ' dirty' : '') + (zamok ? ' owner' : '')} data-tour="roles.rights">
            <div className="roles-editor-head">
              <div className="roles-editor-title">
                <h2>
                  <span className="h2-title">{sel.name}</span>
                </h2>
                {sel.description && <div className="tag-cat">{sel.description}</div>}
              </div>
              <div className="roles-editor-actions">
                {sel.system && <span className="badge transfer">{t('системная')}</span>}
                {mozhnoPravit && <>
                {!owner && (
                  <button className="btn ghost sm" onClick={rename} title={t('Переименовать')} aria-label={t('Переименовать')}>
                    <LuPencil size={14} /> {t('Изменить')}
                  </button>
                )}
                {!owner && !sel.system && (
                  <button className="btn ghost sm" data-tour="roles.delete" onClick={remove} style={{ color: 'var(--danger)' }}>
                    <LuTrash2 size={14} /> {t('Удалить')}
                  </button>
                )}
                <button className="btn roles-save" data-tour="roles.save" onClick={save} disabled={!dirty || saving}>
                  <span className="ic"><LuCheck size={16} /></span> {saving ? t('Сохранение…') : t('Сохранить права')}
                </button>
                </>}
              </div>
            </div>

            {owner && <div className="note info" style={{ marginBottom: 14 }}>{t('У владельца всегда все права, изменить их нельзя.')}</div>}

            {groups.map((g) => {
              const keys = g.items.map(([k]) => k)
              const n = keys.filter((k) => has(k)).length
              return (
                <div key={g.key} className="perm-group">
                  <div className="perm-group-head">
                    <h3>{t(g.title)}</h3>
                    {!zamok && (
                      <button type="button" className="linklike" onClick={() => toggleGroup(g)}>
                        {n === keys.length ? t('снять все') : t('выбрать все')} {n}/{keys.length}
                      </button>
                    )}
                  </div>
                  <div className="perm-grid">
                    {g.items.map(([key, label]) => {
                      // Чужое право: его видно, но тронуть нельзя — так же решает сервер
                      const chuzhoe = !zamok && !svoyo(key)
                      return (
                        <label
                          key={key}
                          className={'perm' + (has(key) ? ' on' : '') + (zamok || chuzhoe ? ' locked' : '')}
                          title={chuzhoe ? t('Этого права нет у вас самих — распоряжаться им нельзя') : undefined}
                        >
                          <input type="checkbox" checked={has(key)} disabled={zamok || chuzhoe} onChange={() => toggle(key)} />
                          <span>{t(label)}</span>
                        </label>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </section>
        )}
      </div>
    </Layout>
  )
}
