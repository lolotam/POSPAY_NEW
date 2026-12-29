import { Button } from '@ui-sdk/react/button'
import { useEffect, useState } from 'react'
import { accountBridge, type AccountContext, type Selection } from '../../api/account'
import type { BridgeResult } from '../../api/bridge'
import { useI18n } from '../../i18n'
import type { MessageKey } from '../../i18n/messages/en'
import { useSession } from '../../session'
import { BootScreen } from '../shell/BootScreen'
import { BuildingIcon, LockIcon, LogOutIcon, ShieldCheckIcon } from '../shell/icons'
import { Notice } from '../shell/Notice'
import { Panel } from '../shell/Panel'
import { ChoiceField } from './AccountFields'
import { CreateCompanyCard } from './CreateCompanyCard'
import { TeamInvitations } from './TeamInvitations'
import { accountError } from './useAccountTask'
import { RestaurantGate } from '../restaurant/RestaurantGate'
import { ServicesGate } from '../services/ServicesGate'
import { ManagementGate } from '../team/Management'
import { DraftReview } from '../pos/DraftReview'

export function AccountHome({ preferencePending }: { preferencePending: boolean }) {
  const { t, setLocale } = useI18n()
  const { controller } = useSession()
  const [request, setRequest] = useState<{ selection?: Selection }>({})
  const [context, setContext] = useState<BridgeResult<AccountContext> | null>(null)
  const [showTeam, setShowTeam] = useState(false)
  const [showReview, setShowReview] = useState(false)
  const [success, setSuccess] = useState<MessageKey | null>(null)

  function load(selection?: Selection) {
    if (selection) controller.resetRestaurant()
    setShowTeam(false)
    setContext(null)
    setRequest({ selection })
  }

  useEffect(() => {
    let current = true
    const capture = controller.capture()
    const result = request.selection ? accountBridge.selectContext(request.selection) : accountBridge.context()
    void result.then((response) => {
      if (!current || !capture()) return
      if (!response.ok && response.failure === 'session-ended') void controller.revalidate()
      else setContext(response)
    })
    return () => { current = false }
  }, [controller, request])

  const accountLanguage = context?.ok ? context.value.language : null
  useEffect(() => {
    if (accountLanguage) setLocale(accountLanguage)
  }, [accountLanguage, setLocale])

  const signOut = (
    <Button className="action action-ink" onClick={() => void controller.signOut()}>
      <LogOutIcon className="size-5 rtl:-scale-x-100" />{t('session.signOut')}
    </Button>
  )

  if (!context) return <BootScreen message="workspace.checking" />
  if (!context.ok) return (
    <div className="card account-panel">
      <h1 className="screen-title">{t('workspace.title.account')}</h1>
      <Notice tone="error" message={t(accountError(context.failure))} />
      <div className="account-secondary-actions">
        <Button className="action action-primary" onClick={() => load()}>{t('common.checkAgain')}</Button>
        {signOut}
      </div>
    </div>
  )

  const { companies, tenantId, branchId, landing, canManageUsers } = context.value
  const company = companies.find((item) => item.id === tenantId)
  const branch = company?.branches.find((item) => item.id === branchId)
  if (showReview) return <DraftReview onBack={() => setShowReview(false)} />
  if (showTeam && canManageUsers && company && branch) {
    return <TeamInvitations company={company} branch={branch} onBack={() => { setShowTeam(false); load() }} />
  }

  return (
    <div className="account-home">
      <section className="verification-hero" aria-labelledby="workspace-title">
        <div className="grid min-w-0 max-w-2xl gap-3">
          <span className="session-badge justify-self-start"><ShieldCheckIcon className="size-5" />{t('verification.badge')}</span>
          <h1 id="workspace-title" className="screen-title">{t(`workspace.title.${landing}`)}</h1>
          <p className="text-pm-ink-muted">{t(`workspace.note.${landing}`)}</p>
          {company && (
            <dl className="workspace-scope">
              <div><dt>{t('workspace.company')}</dt><dd><bdi>{company.name}</bdi></dd></div>
              {branch && <div><dt>{t('workspace.branch')}</dt><dd><bdi>{branch.name}</bdi></dd></div>}
              <div><dt>{t('workspace.role')}</dt><dd>{t(`role.${company.role}`)}</dd></div>
            </dl>
          )}
        </div>
        {signOut}
      </section>
      {success && <Notice tone="success" message={t(success)} />}
      {branch && <RestaurantGate allowRegister={landing === 'pos'} />}
      {branch && <ServicesGate key={branch.id} />}
      {branch && <ManagementGate key={branch.id} />}
      <div className="workspace-panels">
        {(companies.length !== 1 || !branch || (company && company.branches.length > 1)) && (
          <Panel title={t('workspace.scope')} description={t('workspace.scopeNote')} icon={<BuildingIcon className="size-6" />}>
            {companies.length === 0 ? <p>{t('workspace.noCompany')}</p> : (
              <div className="scope-fields">
                {companies.length > 1 && <ChoiceField label={t('workspace.company')} placeholder={t('workspace.chooseCompany')}
                  items={companies.map((item) => ({ value: item.id, label: item.name }))} value={tenantId}
                  onChange={(next) => { if (next !== tenantId) load({ tenantId: next }) }} disabled={preferencePending} />}
                {company && (company.branches.length === 0 ? <p>{t('workspace.noBranch')}</p>
                  : company.branches.length > 1 || !branch ? (
                    <ChoiceField label={t('workspace.branch')} placeholder={t('workspace.chooseBranch')}
                      items={company.branches.map((item) => ({ value: item.id, label: item.name }))} value={branchId}
                      onChange={(next) => { if (next !== branchId) load({ tenantId: company.id, branchId: next }) }} disabled={preferencePending} />
                  ) : null)}
              </div>
            )}
          </Panel>
        )}
        {canManageUsers && branch && (
          <Panel title={t('workspace.team')} description={t('workspace.teamNote')} icon={<ShieldCheckIcon className="size-6" />}>
            <Button className="action action-primary self-start" onClick={() => setShowTeam(true)} disabled={preferencePending}>
              {t('workspace.openTeam')}
            </Button>
          </Panel>
        )}
        <Panel title={t('review.title')} description={t('review.entryNote')} icon={<LockIcon className="size-6" />} tone="orange">
          <Button className="action action-primary self-start" onClick={() => setShowReview(true)} disabled={preferencePending}>
            {t('review.open')}
          </Button>
        </Panel>
        {companies.length === 0 && <CreateCompanyCard onCreated={(message) => { setSuccess(message); load() }} />}
      </div>
    </div>
  )
}
