import { Button } from '@ui-sdk/react/button'
import { Field, FieldError, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { useRef, useState, type FormEvent } from 'react'
import type { BridgeFailure } from '../../api/bridge'
import { INPUT_LIMITS, UUID_PATTERN_SOURCE, type BranchProof, type BranchReference } from '../../api/protocol'
import { nativeSessionBridge } from '../../api/session'
import { useI18n } from '../../i18n'
import type { MessageKey } from '../../i18n/messages/en'
import { useSession } from '../../session'
import { BuildingIcon, LoaderCircleIcon, ShieldCheckIcon } from '../shell/icons'
import { Notice } from '../shell/Notice'
import { Panel } from '../shell/Panel'

const FIELDS = [
  { id: 'tenantId', label: 'branch.tenantId' },
  { id: 'branchId', label: 'branch.branchId' },
] as const

const BRANCH_ERRORS: Partial<Record<BridgeFailure, MessageKey>> = {
  'denied': 'branch.denied',
  'not-found': 'branch.denied',
  'bad-request': 'branch.idInvalid',
  'unsupported-version': 'failure.unsupportedVersion',
}

export function BranchCheck() {
  const { t } = useI18n()
  const { controller } = useSession()
  const [values, setValues] = useState<BranchReference>({ tenantId: '', branchId: '' })
  const [proof, setProof] = useState<BranchProof | null>(null)
  const [error, setError] = useState<MessageKey | null>(null)
  const [pending, setPending] = useState(false)
  const latest = useRef(0)

  function edit(field: keyof BranchReference, value: string) {
    latest.current += 1
    setPending(false)
    setProof(null)
    setError(null)
    setValues((previous) => ({ ...previous, [field]: value.trim() }))
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const isCurrentSession = controller.capture()
    if (pending || !isCurrentSession()) return
    const request = ++latest.current
    setPending(true)
    setProof(null)
    setError(null)
    const result = await nativeSessionBridge.readBranch(values)
    if (!isCurrentSession() || request !== latest.current) return
    setPending(false)
    if (result.ok) {
      setProof(result.value)
    } else if (result.failure === 'session-ended' || result.failure === 'bridge-unavailable') {
      void controller.revalidate()
    } else {
      setError(BRANCH_ERRORS[result.failure] ?? 'branch.failed')
    }
  }

  return (
    <Panel title={t('branch.title')} description={t('branch.description')} icon={<BuildingIcon className="size-6" />}>
      <form className="grid gap-4" autoComplete="off" onSubmit={submit}>
        <div className="branch-fields">
          {FIELDS.map(({ id, label }) => (
            <Field key={id} name={id} className="form-field">
              <FieldLabel>{t(label)}</FieldLabel>
              <Input
                className="text-control text-sm"
                dir="ltr"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={INPUT_LIMITS.branchId}
                pattern={UUID_PATTERN_SOURCE}
                enterKeyHint={id === 'tenantId' ? 'next' : 'go'}
                value={values[id]}
                onValueChange={(value) => edit(id, value)}
                required
              />
              <FieldError match="valueMissing">{t('branch.idInvalid')}</FieldError>
              <FieldError match="patternMismatch">{t('branch.idInvalid')}</FieldError>
            </Field>
          ))}
        </div>
        <Button className="action action-primary justify-self-start" type="submit" disabled={pending}>
          {pending ? <LoaderCircleIcon className="spinner size-5" /> : <ShieldCheckIcon className="size-5" />}
          {t(pending ? 'common.working' : 'branch.submit')}
        </Button>
      </form>
      {error && <Notice tone="error" message={t(error)} />}
      {proof && (
        <div className="branch-proof">
          <Notice tone="success" message={t('branch.verified')} />
          <dl className="grid gap-3 p-4">
            <div>
              <dt className="text-sm text-pm-fg-muted">{t('branch.name')}</dt>
              <dd className="font-semibold"><bdi>{proof.name}</bdi></dd>
            </div>
            <div>
              <dt className="text-sm text-pm-fg-muted">{t('branch.branchId')}</dt>
              <dd className="text-sm"><bdi dir="ltr">{proof.id}</bdi></dd>
            </div>
          </dl>
        </div>
      )}
    </Panel>
  )
}
