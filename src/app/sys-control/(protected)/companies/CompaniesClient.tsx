'use client'
import { adminError, adminLabel } from '@/app/sys-control/translations'
import { useFormatting } from '@/hooks/useFormatting'

import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { HardDrive, Loader2 } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Badge, type BadgeTone } from '@/components/pospay/Badge'
import { Card } from '@/components/pospay/Card'
import { Modal, ModalBody, ModalFooter } from '@/components/ui/modal'
import { cn } from '@/lib/utils'

export interface CompanyListItem {
  id: string
  name: string
  slug: string
  tenantStatus: string
  plan: string
  planExpiresAt: string | null
  createdAt: string
  subscriptionStatus: string | null
  trialEndsAt: string | null
  currentPeriodEnd: string | null
  fileStorageCapOverrideBytes: number | null
}

const BYTES_PER_GB = 1024 ** 3

function bytesToGbString(bytes: number): string {
  const gb = bytes / BYTES_PER_GB
  return Number.isInteger(gb) ? String(gb) : gb.toFixed(6).replace(/\.?0+$/, '')
}

/** The company record's own status. */
function tenantStatusTone(status: string): BadgeTone {
  if (status === 'active') return 'success'
  if (status === 'suspended' || status === 'locked') return 'danger'
  return 'neutral'
}

/** The subscription's status. Null means the company has no subscription. */
function subscriptionStatusTone(status: string | null): BadgeTone {
  switch (status) {
    case 'active':
      return 'success'
    case 'trial':
      return 'info'
    case 'past_due':
      return 'warning'
    case 'locked':
    case 'cancelled':
      return 'danger'
    default:
      return 'neutral'
  }
}

function DateCell({
  dateIso,
  emptyLabel,
  deadline,
  now,
}: {
  dateIso: string | null
  emptyLabel: string
  deadline: boolean
  now: number
}) {
  const t = useTranslations('sysControl')
  const formatting = useFormatting()
  if (!dateIso) {
    return <span className="text-pp-xs text-pp-fg-muted md:text-pp-sm">{emptyLabel}</span>
  }

  const date = new Date(dateIso)
  const overdue = deadline && date.getTime() < now

  return (
    <time
      dateTime={dateIso}
      className={cn('text-pp-xs whitespace-nowrap md:text-pp-sm', overdue ? 'text-pp-danger' : 'text-pp-fg')}
    >
      {formatting.formatCivilDate(dateIso, { style: 'long' })}
      {overdue && <span className="sr-only"> {t('overdue')}</span>}
    </time>
  )
}

export default function CompaniesClient({
  initialCompanies,
  defaultFileCapBytes,
  renderedAtMs,
}: {
  initialCompanies: CompanyListItem[]
  defaultFileCapBytes: number | null
  renderedAtMs: number
}) {
  const t = useTranslations('sysControl')
  const formatting = useFormatting()
  const router = useRouter()
  const [companies, setCompanies] = useState<CompanyListItem[]>(initialCompanies)
  const [editingCompany, setEditingCompany] = useState<CompanyListItem | null>(null)
  const [capGbInput, setCapGbInput] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const openFileCapDialog = (company: CompanyListItem) => {
    setEditingCompany(company)
    setCapGbInput(
      company.fileStorageCapOverrideBytes !== null
        ? bytesToGbString(company.fileStorageCapOverrideBytes)
        : ''
    )
    setError(null)
  }

  const closeFileCapDialog = () => {
    if (saving) return
    setEditingCompany(null)
    setCapGbInput('')
    setError(null)
  }

  const handleSaveFileCap = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingCompany) return

    setError(null)
    const trimmed = capGbInput.trim()
    let fileStorageCapGb: number | null = null

    if (trimmed !== '') {
      const parsed = Number(trimmed)
      if (!Number.isFinite(parsed) || parsed < 0) {
        setError(t('enterANonNegativeNumberInGbOrLeave'))
        return
      }
      fileStorageCapGb = parsed
    }

    setSaving(true)
    try {
      const res = await fetch(`/api/sys-control/companies/${editingCompany.id}/storage-cap`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileStorageCapGb }),
      })

      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(adminError(t, data, 'failedToUpdateFileStorageCap'))
        return
      }

      const nextOverride = (data as { fileStorageCapOverrideBytes: number | null }).fileStorageCapOverrideBytes
      setCompanies((prev) =>
        prev.map((row) =>
          row.id === editingCompany.id
            ? { ...row, fileStorageCapOverrideBytes: nextOverride }
            : row
        )
      )
      setEditingCompany(null)
      setCapGbInput('')
      router.refresh()
    } catch {
      setError(t('failedToUpdateFileStorageCap'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-[20px]">
      <div>
        <h1 className="text-pp-2xl font-semibold text-pp-fg">{t('companies')}</h1>
        <p className="mt-[4px] text-pp-sm text-pp-fg-muted">
          {t('everyCompanyOnThePlatformWithItsSubscriptionAnd')}
        </p>
      </div>

      <p className="text-pp-sm text-pp-fg-muted">
        {t('companyCount', { count: companies.length, number: formatting.formatCount(companies.length) })}
      </p>

      <Card className="overflow-hidden p-0">
        {companies.length === 0 ? (
          <p className="px-[16px] py-[24px] text-center text-pp-sm text-pp-fg-muted">
            {t('noCompaniesYet')}
          </p>
        ) : (
          <div role="region" aria-label={t('companies')} tabIndex={0} className="relative overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-pp-accent">
            <table className="w-full">
              <thead>
                <tr>
                  <th scope="col" className="bg-pp-surface-2 px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                    {t('company')}
                  </th>
                  <th scope="col" className="bg-pp-surface-2 px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                    {t('companyStatus')}
                  </th>
                  <th scope="col" className="bg-pp-surface-2 px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                    {t('subscriptionStatus')}
                  </th>
                  <th scope="col" className="bg-pp-surface-2 px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                    {t('trialEnds')}
                  </th>
                  <th scope="col" className="bg-pp-surface-2 px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                    {t('currentPeriodEnds')}
                  </th>
                  <th scope="col" className="bg-pp-surface-2 px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                    {t('planExpiresCompany')}
                  </th>
                  <th scope="col" className="bg-pp-surface-2 px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                    {t('effectiveFileCap')}
                  </th>
                  <th scope="col" className="bg-pp-surface-2 px-[16px] py-[8px] text-end text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                    {t('actions')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {companies.map((company) => {
                  const isOverride = company.fileStorageCapOverrideBytes !== null
                  const effectiveBytes = isOverride ? company.fileStorageCapOverrideBytes : defaultFileCapBytes

                  return (
                    <tr key={company.id} className="h-[40px] border-b border-pp-border transition-colors last:border-b-0 hover:bg-pp-surface-2">
                      <td className="px-[16px] py-[8px]">
                        <span className="block text-pp-xs font-medium text-pp-fg md:text-pp-sm">{company.name}</span>
                        <span className="block text-pp-xs text-pp-fg-muted">
                          <bdi dir="ltr">{company.slug}</bdi>
                        </span>
                      </td>
                      <td className="px-[16px] py-[8px]">
                        <Badge tone={tenantStatusTone(company.tenantStatus)}>{adminLabel(t, company.tenantStatus)}</Badge>
                      </td>
                      <td className="px-[16px] py-[8px]">
                        {company.subscriptionStatus === null ? (
                          <Badge tone="neutral">{t('noSubscription')}</Badge>
                        ) : (
                          <Badge tone={subscriptionStatusTone(company.subscriptionStatus)}>
                            {adminLabel(t, company.subscriptionStatus)}
                          </Badge>
                        )}
                      </td>
                      <td className="px-[16px] py-[8px]">
                        <DateCell dateIso={company.trialEndsAt} emptyLabel={t('noTrialDate')} deadline now={renderedAtMs} />
                      </td>
                      <td className="px-[16px] py-[8px]">
                        <DateCell dateIso={company.currentPeriodEnd} emptyLabel={t('noPeriodEnd')} deadline now={renderedAtMs} />
                      </td>
                      <td className="px-[16px] py-[8px]">
                        <DateCell dateIso={company.planExpiresAt} emptyLabel={t('notSet')} deadline={false} now={renderedAtMs} />
                      </td>
                      <td className="px-[16px] py-[8px] whitespace-nowrap">
                        {effectiveBytes !== null ? (
                          <div className="flex items-center gap-1.5">
                            <span className="text-pp-xs font-medium tabular-nums text-pp-fg md:text-pp-sm">
                              {t('storageInGb', { number: formatting.formatQuantity(effectiveBytes / BYTES_PER_GB, { maximumFractionDigits: 6 }) })}
                            </span>
                            <Badge tone={isOverride ? 'info' : 'neutral'}>
                              {isOverride ? t('override') : t('default')}
                            </Badge>
                          </div>
                        ) : (
                          <span className="text-pp-xs text-pp-fg-muted">{t('unavailable')}</span>
                        )}
                      </td>
                      <td className="px-[16px] py-[8px] text-end">
                        <Button
                          data-variant="secondary"
                          data-size="sm"
                          className="min-h-[44px]"
                          onClick={() => openFileCapDialog(company)}
                        >
                          <HardDrive className="size-[14px]" aria-hidden="true" />
                          {t('fileCap')}
                        </Button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        isOpen={!!editingCompany}
        onClose={closeFileCapDialog}
        title={editingCompany ? t('storageCapFor', { name: editingCompany.name }) : t('fileCapLabel')}
        size="sm"
        footer={(
          <ModalFooter>
            <Button
              type="button"
              data-variant="secondary"
              disabled={saving}
              onClick={closeFileCapDialog}
            >
              {t('cancel')}
            </Button>
            <Button
              type="submit"
              form="company-file-cap-form"
              data-variant="primary"
              disabled={saving}
            >
              {saving && <Loader2 className="size-[16px] animate-spin" aria-hidden="true" />}
              {t('save')}
            </Button>
          </ModalFooter>
        )}
      >
        <form id="company-file-cap-form" onSubmit={(e) => { void handleSaveFileCap(e) }}>
          <ModalBody>
            {error && (
              <p role="alert" className="rounded-pp-md border border-pp-danger/30 bg-pp-danger-soft px-3 py-2 text-pp-xs text-pp-danger">
                {error}
              </p>
            )}
            <div>
              <label htmlFor="company-file-cap-gb" className="mb-1 block text-pp-sm font-medium text-pp-fg-soft">
                {t('fileStorageCapGb')}
              </label>
              <Input
                id="company-file-cap-gb"
                name="fileStorageCapGb"
                type="number"
                step="any"
                min="0"
                autoFocus
                value={capGbInput}
                onChange={(e) => setCapGbInput(e.target.value)}
                placeholder={
                  defaultFileCapBytes !== null
                    ? t('planDefaultWithCap', { cap: t('storageInGb', { number: formatting.formatQuantity(defaultFileCapBytes / BYTES_PER_GB, { maximumFractionDigits: 6 }) }) })
                    : t('planDefault')
                }
              />
              <p className="mt-1.5 text-pp-xs text-pp-fg-muted">
                {t('leaveBlankToUseThePlanDefault')}
                {defaultFileCapBytes !== null ? ' (' + t('storageInGb', { number: formatting.formatQuantity(defaultFileCapBytes / BYTES_PER_GB, { maximumFractionDigits: 6 }) }) + ')' : ''}.
              </p>
            </div>
          </ModalBody>
        </form>
      </Modal>
    </div>
  )
}
