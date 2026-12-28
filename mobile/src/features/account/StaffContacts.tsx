import { Button } from '@ui-sdk/react/button'
import { useState, type FormEvent } from 'react'
import { accountBridge, type StaffMember } from '../../api/account'
import { useI18n } from '../../i18n'
import type { MessageKey } from '../../i18n/messages/en'
import { Notice } from '../shell/Notice'
import { SubmitAction, TextField, readText } from './AccountFields'
import { useAccountTask } from './useAccountTask'

// Mirrors the native contact validator: digits plus a few separators, with a
// 7–15 digit total, so the form cannot submit what the bridge would refuse.
const PHONE_PATTERN = /^[+0-9(). -]+$/

export function StaffContacts({ tenantId, staff, onUpdated }: {
  tenantId: string
  staff: StaffMember[]
  onUpdated: (userId: string, phone: string | null) => void
}) {
  const { t } = useI18n()
  const [editing, setEditing] = useState<StaffMember | null>(null)
  const [notice, setNotice] = useState<MessageKey | null>(null)
  const { run, pending, error, setError } = useAccountTask()

  function open(member: StaffMember) {
    setEditing(member)
    setNotice(null)
    setError(null)
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editing || pending) return
    const phone = readText(new FormData(event.currentTarget), 'phone')
    const digits = phone.replaceAll(/\D/g, '').length
    if (phone !== '' && (!PHONE_PATTERN.test(phone) || digits < 7 || digits > 15)) {
      setError('workspace.contactInvalid')
      return
    }
    const phoneToSave = phone === '' ? null : phone
    void run(() => accountBridge.run({ action: 'contact', input: { tenantId, userId: editing.id, phone: phoneToSave } }), () => {
      onUpdated(editing.id, phoneToSave)
      setEditing(null)
      setNotice(phoneToSave === null ? 'workspace.contactCleared' : 'workspace.contactSaved')
    })
  }

  return (
    <div className="account-staff">
      <h2 className="text-sm font-semibold">{t('workspace.staff')}</h2>
      {notice && <Notice tone="success" message={t(notice)} />}
      {error && <Notice tone="error" message={t(error)} />}
      {staff.length === 0 ? <Notice tone="info" message={t('workspace.noStaff')} /> : (
        <ul className="staff-list">
          {staff.map((member) => (
            <li className="staff-row" key={member.id}>
              <span className="staff-name"><bdi>{member.fullName}</bdi></span>
              <span className="staff-phone" dir="ltr">{member.phone ?? t('workspace.noContact')}</span>
              <Button className="action action-secondary" disabled={pending} onClick={() => open(member)}>
                {t('workspace.editContact')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <form className="grid min-w-0 gap-3" autoComplete="off" key={editing.id} onSubmit={submit}>
          <TextField name="phone" label={t('workspace.staffPhone')} hint={t('workspace.contactHint')}
            maxLength={20} dir="ltr" inputMode="tel" defaultValue={editing.phone ?? ''} disabled={pending} />
          <div className="account-secondary-actions">
            <SubmitAction pending={pending}>{t('workspace.saveContact')}</SubmitAction>
            <Button className="action action-secondary" disabled={pending} onClick={() => setEditing(null)}>
              {t('common.cancel')}
            </Button>
          </div>
        </form>
      )}
    </div>
  )
}
