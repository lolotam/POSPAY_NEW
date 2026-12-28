import { Button } from '@ui-sdk/react/button'
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { accountBridge, type StaffMember } from '../../api/account'
import { useI18n } from '../../i18n'
import type { MessageKey } from '../../i18n/messages/en'
import { Notice } from '../shell/Notice'
import { SubmitAction, TextField, readText } from './AccountFields'
import { useAccountTask } from './useAccountTask'

// Mirrors the native contact validator: digits plus a few separators, with a
// 7–15 digit total, so the form cannot submit what the bridge would refuse.
const PHONE_PATTERN = /^[+0-9(). -]+$/

export function StaffContacts({ tenantId, staff, disabled = false, onBusy, onUpdated }: {
  tenantId: string
  staff: StaffMember[]
  disabled?: boolean
  onBusy?: (busy: boolean) => void
  onUpdated: (userId: string, phone: string | null) => void
}) {
  const { t } = useI18n()
  const [editing, setEditing] = useState<StaffMember | null>(null)
  const [notice, setNotice] = useState<MessageKey | null>(null)
  const { run, pending, error, setError } = useAccountTask()
  const phoneInput = useRef<HTMLInputElement>(null)
  const working = pending || disabled

  // The parent keeps its invite actions idle while a contact save is in flight.
  useEffect(() => { onBusy?.(pending) }, [onBusy, pending])

  // Focus the open editor even when its row sits far down the list.
  useLayoutEffect(() => {
    if (editing) phoneInput.current?.focus()
  }, [editing])

  function open(member: StaffMember) {
    setEditing(member)
    setNotice(null)
    setError(null)
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editing || working) return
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
          {staff.map((member) => {
            const editor = editing !== null && editing.id === member.id ? editing : null
            return (
              <li className={editor ? 'staff-row is-editing' : 'staff-row'} key={member.id}>
                <span className="staff-name"><bdi>{member.fullName}</bdi></span>
                <span className="staff-phone" dir={member.phone ? 'ltr' : undefined}>{member.phone ?? t('workspace.noContact')}</span>
                {editor ? (
                  <form className="staff-editor" autoComplete="off" onSubmit={submit}>
                    <TextField ref={phoneInput} name="phone" label={t('workspace.staffPhone')} hint={t('workspace.contactHint')}
                      maxLength={20} dir="ltr" inputMode="tel" defaultValue={editor.phone ?? ''} disabled={working} />
                    <div className="account-secondary-actions">
                      <SubmitAction pending={pending} disabled={disabled}>{t('workspace.saveContact')}</SubmitAction>
                      <Button type="button" className="action action-secondary" disabled={working} onClick={() => setEditing(null)}>
                        {t('common.cancel')}
                      </Button>
                    </div>
                  </form>
                ) : (
                  <Button className="action action-secondary" disabled={working} onClick={() => open(member)}>
                    {t('workspace.editContact')}
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
