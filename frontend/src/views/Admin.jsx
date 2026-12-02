// Administrator (me.admin, kontrakt 2.0.0): konta – kod resetu hasła (pokazywany raz), wyłącz / włącz, usuń –
// oraz kody zaproszeń. Administrator nie widzi niczyjego dziennika; lista to tylko nazwy i stan kont.
import { useEffect, useState } from 'react'
import Icon from '../components/Icon.jsx'
import { Button, PageHeader, Section, Row, Notice, Confirm, SkeletonRows, EmptyState, ActionSheet, Dialog } from '../components/ui.jsx'
import { useStore } from '../store.js'
import { api } from '../lib/api.js'
import { authError } from './Login.jsx'
import { count } from '../lib/format.js'
import { dateShort } from '../lib/dates.js'
import { back } from '../lib/router.js'
import { t } from '../i18n/index.js'

const KONTO = 'admin.n.account'
const day = iso => (iso ? dateShort(iso) : t('common.never'))

// Kod (reset albo zaproszenie) pokazany raz: duży, do skopiowania, z jednym zdaniem „co dalej”.
function CodeDialog({ title, code, text, onClose }) {
  const toast = useStore(s => s.showToast)
  const copy = async () => { try { await navigator.clipboard.writeText(code); toast(t('admin.code.copied')) } catch { toast(t('admin.code.copyFailed')) } }
  return <Dialog title={title} text={text} onClose={onClose}>
    <div className="onecode" aria-label={t('admin.code.aria', { code: code.split('').join(' ') })}>{code}</div>
    <Button variant="primary" icon="copy" onClick={copy}>{t('admin.code.copy')}</Button>
    <Button variant="ghost" className="dim" onClick={onClose}>{t('common.done')}</Button>
  </Dialog>
}

export default function Admin() {
  const st = useStore()
  const [users, setUsers] = useState(null)
  const [inv, setInv] = useState(null)
  const [msg, setMsg] = useState(null)
  const [sheet, setSheet] = useState(null)
  const [note, setNote] = useState('')
  const fail = e => setMsg({ kind: e.offline ? 'off' : 'bad', text: e.status === 403 ? t('admin.notAdmin') : authError(e) })
  const load = () => {
    api.adminUsers().then(r => setUsers(r.items || r.users || [])).catch(e => { setUsers([]); fail(e) })
    api.adminInvites().then(setInv).catch(() => setInv({ inviteOnly: false, items: [] }))
  }
  useEffect(() => { load() }, [])
  const act = async (fn, done) => { try { const r = await fn(); setMsg(null); done?.(r) } catch (e) { fail(e) } load() }
  const menu = u => [
    !u.admin && u.hasPassword !== undefined && { name: t('admin.menu.reset'), icon: 'key', hint: t('admin.menu.reset.hint'), run: () => setSheet({ confirmReset: u }) },
    !u.admin && { name: u.disabled ? t('admin.menu.enable') : t('admin.menu.disable'), icon: u.disabled ? 'check' : 'lock', hint: u.disabled ? null : t('admin.menu.disable.hint'), run: () => act(() => api.adminDisable(u.id, !u.disabled), () => st.showToast(u.disabled ? t('admin.enabled') : t('admin.disabled'))) },
    !u.admin && { name: t('admin.menu.delete'), icon: 'trash', danger: true, run: () => setSheet({ del: u }) }
  ]
  const invites = (inv && inv.items) || []
  return <div className="page narrow admin">
    <PageHeader title={t('admin.title')} onBack={() => back('/wiecej')} />
    {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
    <h2 className="sect-t">{t('admin.accounts')}{users && users.length ? ` · ${count(users.length, KONTO)}` : ''}</h2>
    {users === null ? <SkeletonRows n={3} /> : users.length ? <div className="sect-b">
      {users.map(u => { const self = u.id === st.me?.id
        return <div key={u.id} className={'lrow' + (u.disabled ? ' is-off' : '')}>
          <span className="lrow-i" style={{ '--tint': u.disabled ? 'var(--grey)' : u.admin ? 'var(--indigo)' : 'var(--blue)' }}><Icon name={u.admin ? 'shield' : 'person'} /></span>
          <span className="lrow-m">
            <span className="lrow-t">{u.name}{self && <span className="tag">{t('admin.tag.you')}</span>}{u.owner ? <span className="tag acc">{t('admin.tag.owner')}</span> : u.admin && <span className="tag acc">{t('admin.tag.admin')}</span>}{u.disabled && <span className="tag warn">{t('admin.tag.disabled')}</span>}</span>
            <span className="lrow-s">{u.email ? u.email + ' · ' : ''}{t('admin.user.since', { date: day(u.created) })}{u.lastSeen !== undefined ? t('admin.user.lastSeen', { date: day(u.lastSeen) }) : ''}</span>
            <span className="lrow-s">{t('admin.user.auth', { password: u.hasPassword ? t('admin.user.password') : t('admin.user.noPassword'), passkeys: u.passkeys })}</span>
          </span>
          {!u.admin && <button type="button" className="iconbtn quiet" aria-label={t('admin.user.actionsAria', { name: u.name })} onClick={() => setSheet({ menu: u })}><Icon name="more" /></button>}
        </div> })}
    </div> : <EmptyState compact icon="person" title={t('admin.empty')} />}
    <p className="sect-f">{t('admin.footer')}</p>

    <h2 className="sect-t" style={{ marginTop: 24 }}>{t('admin.invites')}</h2>
    {inv && !inv.inviteOnly && <Notice kind="info">{t('admin.invites.open')}</Notice>}
    <form className="card invite-new" onSubmit={e => { e.preventDefault(); act(() => api.adminInviteNew(note.trim()), r => { setNote(''); setSheet({ invite: r.code }) }) }}>
      <label className="numf-l" htmlFor="inv-note">{t('admin.invites.note')}</label>
      <div className="scan-row"><input id="inv-note" className="field inrow" maxLength={60} placeholder={t('admin.invites.notePlaceholder')} value={note} onChange={e => setNote(e.target.value)} />
        <Button variant="primary" size="sm" icon="plus" type="submit">{t('admin.invites.new')}</Button></div>
    </form>
    {inv === null ? <SkeletonRows n={1} /> : invites.length ? <div className="sect-b">
      {invites.map(i => <div key={i.code} className={'lrow' + (i.usedAt ? ' is-off' : '')}>
        <span className="lrow-m"><span className="lrow-t mono">{i.code}</span>
          <span className="lrow-s">{i.note ? i.note + ' · ' : ''}{i.usedAt ? (i.usedByName ? t('admin.invites.usedBy', { date: day(i.usedAt), name: i.usedByName }) : t('admin.invites.used', { date: day(i.usedAt) })) : t('admin.invites.waiting', { date: day(i.created) })}</span></span>
        {!i.usedAt && <Button variant="danger" size="sm" onClick={() => act(() => api.adminInviteDelete(i.code), () => st.showToast(t('admin.invites.revoked')))}>{t('admin.invites.revoke')}</Button>}
      </div>)}
    </div> : <EmptyState compact icon="envelope" title={t('admin.invites.empty')} text={t('admin.invites.empty.text')} />}

    {sheet?.menu && <ActionSheet title={sheet.menu.name} actions={menu(sheet.menu)} onClose={() => setSheet(s => (s && s.menu ? null : s))} />}
    {sheet?.confirmReset && <Confirm title={t('admin.reset.confirmTitle', { name: sheet.confirmReset.name })} confirm={t('admin.reset.create')} danger={false}
      text={t('admin.reset.confirmText')}
      onConfirm={() => { const u = sheet.confirmReset; act(() => api.adminResetCode(u.id), r => setSheet({ reset: { code: r.code, name: r.name || u.name } })) }} onClose={() => setSheet(s => (s && s.confirmReset ? null : s))} />}
    {sheet?.reset && <CodeDialog title={t('admin.reset.title', { name: sheet.reset.name })} code={sheet.reset.code} onClose={() => setSheet(null)}
      text={t('admin.reset.text')} />}
    {sheet?.invite && <CodeDialog title={t('admin.invites.codeTitle')} code={sheet.invite} onClose={() => setSheet(null)} text={t('admin.invites.codeText')} />}
    {sheet?.del && <Confirm title={t('admin.delete.title', { name: sheet.del.name })} confirm={t('admin.menu.delete')} text={t('admin.delete.text')}
      onConfirm={() => { const u = sheet.del; act(() => api.adminDelete(u.id), () => st.showToast(t('admin.deleted', { name: u.name }))) }} onClose={() => setSheet(s => (s && s.del ? null : s))} />}
  </div>
}
