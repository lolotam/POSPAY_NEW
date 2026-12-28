import { Button } from '@ui-sdk/react/button'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { accountBridge, type Branch, type Company, type RolePreview, type Team } from '../../api/account'
import type { BridgeResult } from '../../api/bridge'
import { useI18n } from '../../i18n'
import { useSession } from '../../session'
import { Notice } from '../shell/Notice'
import { ChoiceField, EmailField, SubmitAction, TextField, readText } from './AccountFields'
import { StaffContacts } from './StaffContacts'
import { accountError, useAccountTask, useNativeBack } from './useAccountTask'

function roleKey(role: RolePreview) { return role.customRoleId ?? role.role }

export function TeamInvitations({ company, branch, onBack }: {
  company: Company
  branch: Branch
  onBack: () => void
}) {
  const { t } = useI18n()
  const { controller } = useSession()
  const [team, setTeam] = useState<BridgeResult<Team> | null>(null)
  const [roleId, setRoleId] = useState<string | null>(null)
  const [inviteUrl, setInviteUrl] = useState<string | null>(null)
  const [copyState, setCopyState] = useState<'copied' | 'manual' | null>(null)
  const [contactsBusy, setContactsBusy] = useState(false)
  const copyField = useRef<HTMLInputElement>(null)
  const { run, pending, error } = useAccountTask()
  const role = team?.ok ? team.value.roles.find((entry) => roleKey(entry) === roleId) : undefined
  // Backing out must not unmount a contact save before its result arrives.
  useNativeBack(true, () => { if (!pending && !contactsBusy) onBack() })

  function updateStaff(userId: string, phone: string | null) {
    setTeam((current) => current?.ok
      ? { ok: true, value: { ...current.value, staff: current.value.staff.map((member) =>
        member.id === userId ? { ...member, phone } : member) } }
      : current)
  }

  useEffect(() => {
    let current = true
    const capture = controller.capture()
    void accountBridge.run({ action: 'roles', input: { tenantId: company.id } }).then((result) => {
      if (!current || !capture()) return
      if (!result.ok && result.failure === 'session-ended') void controller.revalidate()
      else setTeam(result)
    })
    return () => { current = false }
  }, [company.id, controller])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!role || pending || contactsBusy) return
    const email = readText(new FormData(event.currentTarget), 'email')
    setInviteUrl(null)
    setCopyState(null)
    void run(() => accountBridge.run({ action: 'invite', input: {
      tenantId: company.id, email, role: role.role, branchIds: [branch.id],
      ...(role.customRoleId ? { customRoleId: role.customRoleId } : {}),
    } }), ({ inviteUrl }) => setInviteUrl(inviteUrl))
  }

  async function copyInvitation() {
    if (!inviteUrl) return
    try {
      await navigator.clipboard.writeText(inviteUrl)
      setCopyState('copied')
    } catch {
      copyField.current?.focus()
      copyField.current?.select()
      setCopyState('manual')
    }
  }

  return (
    <section className="card account-panel">
      <h1 className="screen-title">{t('workspace.team')}</h1>
      <p className="text-pm-fg-soft">{t('workspace.teamNote')}</p>
      <p className="font-semibold"><bdi>{company.name}</bdi> · <bdi>{branch.name}</bdi></p>
      {!team ? <Notice tone="info" message={t('workspace.checking')} />
        : !team.ok ? <Notice tone="error" message={t(accountError(team.failure))} />
          : team.value.roles.length === 0 ? <Notice tone="info" message={t('workspace.noRoles')} />
            : inviteUrl ? (
              <div className="grid gap-3">
                <Notice tone="success" message={t('workspace.invited')} />
                <p className="text-pm-fg-soft">{t('workspace.shareNote')}</p>
                <TextField ref={copyField} name="inviteUrl" label={t('workspace.inviteLink')} value={inviteUrl}
                  dir="ltr" readOnly data-agent-secret="" onFocus={(event) => event.currentTarget.select()} />
                <Button className="action action-primary" onClick={() => void copyInvitation()}>{t('workspace.copyInvite')}</Button>
                {copyState && <Notice tone={copyState === 'copied' ? 'success' : 'info'}
                  message={t(copyState === 'copied' ? 'workspace.inviteCopied' : 'workspace.manualCopy')} />}
                <Button className="action action-secondary" onClick={() => {
                  setRoleId(null)
                  setCopyState(null)
                  setInviteUrl(null)
                }}>{t('workspace.anotherInvite')}</Button>
              </div>
            ) : (
              <form className="grid min-w-0 gap-4" autoComplete="off" onSubmit={submit}>
                {error && <Notice tone="error" message={t(error)} />}
                <EmailField disabled={pending || contactsBusy} label={t('workspace.inviteEmail')} />
                <ChoiceField label={t('workspace.inviteRole')} placeholder={t('workspace.chooseRole')} value={roleId}
                  onChange={setRoleId} disabled={pending || contactsBusy} items={team.value.roles.map((entry) => ({
                    value: roleKey(entry),
                    label: entry.customRoleId ? `${t(`role.${entry.role}`)} · ${t('workspace.customRole')} (${entry.customRoleId.slice(0, 8)})` : t(`role.${entry.role}`),
                  }))} />
                {role && role.permissions.length > 0 && (
                  <div className="account-permissions">
                    <h2 className="text-sm font-semibold">{t('workspace.rolePermissions')}</h2>
                    <ul>{role.permissions.map((permission) => <li key={permission}><bdi dir="ltr">{permission}</bdi></li>)}</ul>
                  </div>
                )}
                <SubmitAction pending={pending} disabled={contactsBusy || !role} confirm={t('workspace.invite')}>{t('workspace.invite')}</SubmitAction>
              </form>
            )}
      {team?.ok && <StaffContacts tenantId={company.id} staff={team.value.staff} disabled={pending}
        onBusy={setContactsBusy} onUpdated={updateStaff} />}
      <Button className="action action-secondary justify-self-start" disabled={pending || contactsBusy} onClick={onBack}>{t('account.back')}</Button>
    </section>
  )
}
