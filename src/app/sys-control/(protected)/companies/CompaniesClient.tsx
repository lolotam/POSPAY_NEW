'use client'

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
const DATE_FORMAT: Intl.DateTimeFormatOptions = { day: '2-digit', month: 'short', year: 'numeric' }

function formatDate(dateIso: string): string {
  return new Date(dateIso).toLocaleDateString('en-GB', DATE_FORMAT)
}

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
      {formatDate(dateIso)}
      {overdue && <span className="sr-only"> (overdue)</span>}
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
        setError('Enter a non-negative number in GB, or leave blank for plan default')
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
        setError(data.error || 'Failed to update file storage cap')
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
      setError('Failed to update file storage cap')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-[20px]">
      <div>
        <h1 className="text-pp-2xl font-semibold text-pp-fg">Companies</h1>
        <p className="mt-[4px] text-pp-sm text-pp-fg-muted">
          Every company on the platform with its subscription and file storage cap.
        </p>
      </div>

      <p className="text-pp-sm text-pp-fg-muted">
        {companies.length} {companies.length === 1 ? 'company' : 'companies'}
      </p>

      <Card className="overflow-hidden p-0">
        {companies.length === 0 ? (
          <p className="px-[16px] py-[24px] text-center text-pp-sm text-pp-fg-muted">
            No companies yet.
          </p>
        ) : (
          <div role="region" aria-label="Companies" tabIndex={0} className="relative overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-pp-accent">
            <table className="w-full">
              <thead>
                <tr>
                  <th scope="col" className="bg-pp-surface-2 px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                    Company
                  </th>
                  <th scope="col" className="bg-pp-surface-2 px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                    Company status
                  </th>
                  <th scope="col" className="bg-pp-surface-2 px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                    Subscription status
                  </th>
                  <th scope="col" className="bg-pp-surface-2 px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                    Trial ends
                  </th>
                  <th scope="col" className="bg-pp-surface-2 px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                    Current period ends
                  </th>
                  <th scope="col" className="bg-pp-surface-2 px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                    Plan expires (company)
                  </th>
                  <th scope="col" className="bg-pp-surface-2 px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                    Effective file cap
                  </th>
                  <th scope="col" className="bg-pp-surface-2 px-[16px] py-[8px] text-end text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                    Actions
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
                        <Badge tone={tenantStatusTone(company.tenantStatus)}>{company.tenantStatus}</Badge>
                      </td>
                      <td className="px-[16px] py-[8px]">
                        {company.subscriptionStatus === null ? (
                          <Badge tone="neutral">No subscription</Badge>
                        ) : (
                          <Badge tone={subscriptionStatusTone(company.subscriptionStatus)}>
                            {company.subscriptionStatus}
                          </Badge>
                        )}
                      </td>
                      <td className="px-[16px] py-[8px]">
                        <DateCell dateIso={company.trialEndsAt} emptyLabel="No trial date" deadline now={renderedAtMs} />
                      </td>
                      <td className="px-[16px] py-[8px]">
                        <DateCell dateIso={company.currentPeriodEnd} emptyLabel="No period end" deadline now={renderedAtMs} />
                      </td>
                      <td className="px-[16px] py-[8px]">
                        <DateCell dateIso={company.planExpiresAt} emptyLabel="Not set" deadline={false} now={renderedAtMs} />
                      </td>
                      <td className="px-[16px] py-[8px] whitespace-nowrap">
                        {effectiveBytes !== null ? (
                          <div className="flex items-center gap-1.5">
                            <span className="text-pp-xs font-medium tabular-nums text-pp-fg md:text-pp-sm">
                              {bytesToGbString(effectiveBytes)} GB
                            </span>
                            <Badge tone={isOverride ? 'info' : 'neutral'}>
                              {isOverride ? 'Override' : 'Default'}
                            </Badge>
                          </div>
                        ) : (
                          <span className="text-pp-xs text-pp-fg-muted">Unavailable</span>
                        )}
                      </td>
                      <td className="px-[16px] py-[8px] text-end">
                        <Button
                          data-variant="secondary"
                          data-size="sm"
                          className="min-h-[44px] xl:min-h-0"
                          onClick={() => openFileCapDialog(company)}
                        >
                          <HardDrive className="size-[14px]" aria-hidden="true" />
                          File cap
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
        title={editingCompany ? `File Cap — ${editingCompany.name}` : 'File Cap'}
        size="sm"
        footer={(
          <ModalFooter>
            <Button
              type="button"
              data-variant="secondary"
              disabled={saving}
              onClick={closeFileCapDialog}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="company-file-cap-form"
              data-variant="primary"
              disabled={saving}
            >
              {saving && <Loader2 className="size-[16px] animate-spin" aria-hidden="true" />}
              Save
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
                File Storage Cap (GB)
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
                    ? `Plan default (${bytesToGbString(defaultFileCapBytes)} GB)`
                    : 'Plan default'
                }
              />
              <p className="mt-1.5 text-pp-xs text-pp-fg-muted">
                Leave blank to use the plan default
                {defaultFileCapBytes !== null ? ` (${bytesToGbString(defaultFileCapBytes)} GB)` : ''}.
              </p>
            </div>
          </ModalBody>
        </form>
      </Modal>
    </div>
  )
}
