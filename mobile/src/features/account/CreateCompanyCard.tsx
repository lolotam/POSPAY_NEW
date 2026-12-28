import { useEffect, useState, type FormEvent } from 'react'
import { accountBridge, BUSINESS_TYPES, type BusinessType, type Eligibility } from '../../api/account'
import { useI18n } from '../../i18n'
import type { MessageKey } from '../../i18n/messages/en'
import { useSession } from '../../session'
import { BuildingIcon } from '../shell/icons'
import { Notice } from '../shell/Notice'
import { Panel } from '../shell/Panel'
import { ChoiceField, CountryField, SubmitAction, TextField, readText } from './AccountFields'
import { useAccountTask } from './useAccountTask'

export function CreateCompanyCard({ onCreated }: { onCreated: (message: MessageKey) => void }) {
  const { t } = useI18n()
  const { controller } = useSession()
  const { run, pending, error } = useAccountTask()
  const [eligibility, setEligibility] = useState<Eligibility | null>(null)
  const [country, setCountry] = useState<string | null>('KW')
  const [businessType, setBusinessType] = useState<BusinessType>('retail')
  const [pendingCompany, setPendingCompany] = useState(false)
  const eligible = eligibility?.canCreateCompany &&
    (eligibility.nextCompanyFlow === 'trial' || eligibility.nextCompanyFlow === 'credit')

  useEffect(() => {
    let current = true
    const capture = controller.capture()
    void accountBridge.run({ action: 'eligibility', input: {} }).then((result) => {
      if (!current || !capture()) return
      if (result.ok) setEligibility(result.value)
      else if (result.failure === 'session-ended') void controller.revalidate()
    })
    return () => { current = false }
  }, [controller])

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!eligible || !country || pendingCompany) return
    const form = new FormData(event.currentTarget)
    void run(() => accountBridge.run({ action: 'create-company', input: {
      name: readText(form, 'companyName'), slug: readText(form, 'companySlug'), businessType, country,
      dateFormat: 'DD/MM/YYYY', timeFormat: '24h',
    } }), ({ pending }) => {
      if (pending) setPendingCompany(true)
      else onCreated('workspace.companyCreated')
    })
  }

  if (!eligibility) return null
  if (!eligible) return <Notice tone="info" message={t('workspace.companyIneligible')} />
  return (
    <Panel title={t('workspace.newCompany')} description={t('workspace.newCompanyNote')} icon={<BuildingIcon className="size-6" />}>
      {pendingCompany ? <Notice tone="success" message={t('workspace.companyPending')} /> : (
        <form className="grid min-w-0 gap-4" autoComplete="off" onSubmit={create}>
          {error && <Notice tone="error" message={t(error)} />}
          <TextField name="companyName" label={t('workspace.companyName')} maxLength={255} dir="auto" required disabled={pending} />
          <TextField name="companySlug" label={t('workspace.companySlug')} hint={t('workspace.companySlugHint')}
            dir="ltr" autoCapitalize="none" spellCheck={false} pattern="[a-z0-9][a-z0-9\-]{1,23}[a-z0-9]" required disabled={pending} />
          <CountryField value={country} onChange={setCountry} disabled={pending} />
          <ChoiceField label={t('workspace.businessType')} placeholder={t('workspace.businessType')}
            value={businessType} items={BUSINESS_TYPES.map((type) => ({ value: type, label: t(`business.${type}`) }))}
            onChange={(value) => {
              const type = BUSINESS_TYPES.find((entry) => entry === value)
              if (type) setBusinessType(type)
            }} disabled={pending} />
          <SubmitAction pending={pending} disabled={!country} confirm={t('workspace.newCompany')}>{t('workspace.newCompany')}</SubmitAction>
        </form>
      )}
    </Panel>
  )
}
