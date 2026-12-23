'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui-sdk/react/dialog'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { X } from 'lucide-react'
import { button, primary, touchTarget } from '@/components/attendance/presentation'
import { submission, type Submission } from '@/components/attendance/submission'
import { useStaffMonths } from '@/app/c/[slug]/hr/_shared/staff-i18n'
import {
  parseSalonSlipCreateReceipt,
  salonPayrollErrorKey,
  type SalonSlipCreateReceipt,
} from './salon-payroll-types'

export interface SalonCreateSlipDialogProps {
  open: boolean
  onClose: () => void
  onCreated: (receipt: SalonSlipCreateReceipt) => Promise<void> | void
}

interface SlipProfileOption {
  id: string
  fullName: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseMonthlyActiveProfiles(raw: unknown): SlipProfileOption[] {
  if (!Array.isArray(raw)) return []
  const profiles: SlipProfileOption[] = []
  for (const row of raw) {
    if (!isRecord(row)) continue
    if (typeof row.id !== 'string' || !row.id || typeof row.fullName !== 'string') continue
    if (row.employmentStatus !== 'active') continue
    if (
      row.salaryFrequency !== undefined &&
      row.salaryFrequency !== null &&
      row.salaryFrequency !== 'monthly'
    ) {
      continue
    }
    profiles.push({ id: row.id, fullName: row.fullName })
  }
  return profiles
}

function readCode(data: unknown): unknown {
  if (isRecord(data)) return data.code
  return undefined
}

export function SalonCreateSlipDialog({ open, onClose, onCreated }: SalonCreateSlipDialogProps) {
  const t = useTranslations('staff')
  type MessageKey = Parameters<typeof t>[0]
  const { full: months } = useStaffMonths()

  const [employeeProfileId, setEmployeeProfileId] = useState('')
  const [month, setMonth] = useState(() => new Date().getMonth() + 1)
  const [year, setYear] = useState(() => String(new Date().getFullYear()))
  const [profiles, setProfiles] = useState<SlipProfileOption[]>([])
  const [busy, setBusy] = useState(false)
  const [pendingRetry, setPendingRetry] = useState<Submission | null>(null)
  const [problem, setProblem] = useState<MessageKey | null>(null)
  const [profilesState, setProfilesState] = useState<'idle' | 'loading' | 'ready' | 'forbidden' | 'error'>('idle')
  const [reloadCount, setReloadCount] = useState(0)

  useEffect(() => {
    if (!open) return
    let active = true
    setProfilesState('loading')
    async function loadProfiles() {
      try {
        const response = await fetch('/api/salary-slips/options', { cache: 'no-store' })
        if (!active) return
        if (response.status === 403) {
          setProfiles([])
          setProfilesState('forbidden')
          return
        }
        if (!response.ok) {
          setProfiles([])
          setProfilesState('error')
          return
        }
        let data: unknown
        try {
          data = await response.json()
        } catch {
          if (active) {
            setProfiles([])
            setProfilesState('error')
          }
          return
        }
        if (!active) return
        if (!Array.isArray(data)) {
          setProfiles([])
          setProfilesState('error')
          return
        }
        setProfiles(parseMonthlyActiveProfiles(data))
        setProfilesState('ready')
      } catch {
        if (!active) return
        setProfiles([])
        setProfilesState('error')
      }
    }
    void loadProfiles()
    return () => {
      active = false
    }
  }, [open, reloadCount])

  function resetForm() {
    const now = new Date()
    setEmployeeProfileId('')
    setMonth(now.getMonth() + 1)
    setYear(String(now.getFullYear()))
    setProblem(null)
    setPendingRetry(null)
  }

  async function send(request: Submission) {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      let response: Response
      try {
        response = await fetch('/api/salary-slips', {
          method: 'POST',
          cache: 'no-store',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': request.key,
          },
          body: request.body,
        })
      } catch {
        setPendingRetry(request)
        setProblem('salonPayroll.createSlip.lostResponse')
        return
      }

      if (response.status >= 500) {
        setPendingRetry(request)
        setProblem('salonPayroll.createSlip.lostResponse')
        return
      }

      let data: unknown = null
      try {
        data = await response.json()
      } catch {
        data = null
      }

      if (!response.ok) {
        setPendingRetry(null)
        const error = salonPayrollErrorKey(readCode(data), response.status)
        setProblem(`salonPayroll.errors.${error}` as MessageKey)
        return
      }

      const receipt = response.status === 201 ? parseSalonSlipCreateReceipt(data) : null
      if (!receipt) {
        setPendingRetry(request)
        setProblem('salonPayroll.createSlip.lostResponse')
        return
      }

      setPendingRetry(null)
      await onCreated(receipt)
      resetForm()
      onClose()
    } finally {
      setBusy(false)
    }
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (busy || pendingRetry || profilesState !== 'ready') return
    const payrollMonth = Number(month)
    const payrollYear = Number(year)
    if (
      !employeeProfileId ||
      !Number.isInteger(payrollMonth) ||
      payrollMonth < 1 ||
      payrollMonth > 12 ||
      !Number.isInteger(payrollYear) ||
      payrollYear < 2000 ||
      payrollYear > 2100
    ) {
      setProblem('salonPayroll.createSlip.invalid')
      return
    }
    void send(
      submission({
        employeeProfileId,
        payrollMonth,
        payrollYear,
      }),
    )
  }

  const locked = busy || !!pendingRetry
  const submitDisabled = locked || profilesState !== 'ready'
  const control = touchTarget + ' w-full rounded-lg border border-slate-500 px-3 py-2'

  return (
    <Dialog
      open={open}
      modal
      dismissible={!busy}
      closeOnOutsidePress={!busy}
      onOpenChange={(nextOpen, details) => {
        if (!nextOpen) {
          if (busy) {
            details.cancel()
            return
          }
          onClose()
        }
      }}
    >
      <DialogBackdrop className="fixed inset-0 z-50 bg-black/50" />
      <DialogContent className="fixed inset-0 z-50 m-auto grid h-fit max-h-[90dvh] w-[92vw] max-w-md gap-4 overflow-y-auto rounded-xl bg-pp-surface p-5 text-pp-fg break-words">
        <div className="flex items-start justify-between gap-3 border-b border-pp-border pb-3">
          <div className="grid min-w-0 gap-1">
            <DialogTitle className="text-lg font-semibold">{t('salonPayroll.createSlip.title')}</DialogTitle>
            <DialogDescription className="text-sm text-pp-fg-soft">
              {t('salonPayroll.createSlip.description')}
            </DialogDescription>
          </div>
          <DialogClose
            disabled={busy}
            aria-label={t('salonPayroll.createSlip.close')}
            className={button + ' shrink-0 px-2'}
          >
            <X className="size-4" aria-hidden="true" />
          </DialogClose>
        </div>

        <form onSubmit={handleSubmit} noValidate className="grid gap-4">
          <Field className="grid gap-1">
            <FieldLabel>{t('salonPayroll.createSlip.employee')}</FieldLabel>
            <select
              aria-label={t('salonPayroll.createSlip.employee')}
              value={employeeProfileId}
              disabled={locked || profilesState !== 'ready'}
              onChange={(event) => setEmployeeProfileId(event.target.value)}
              className={control}
            >
              <option value="">{t('salonPayroll.createSlip.selectEmployee')}</option>
              {profiles.map((profile) => (
                <option key={profile.id} value={profile.id}>
                  {profile.fullName}
                </option>
              ))}
            </select>
            {profilesState === 'loading' && (
              <p role="status" className="text-xs text-pp-fg-muted">
                {t('salonPayroll.createSlip.loadingEmployees')}
              </p>
            )}
            {(profilesState === 'forbidden' || profilesState === 'error') && (
              <div
                role="alert"
                className="grid gap-2 rounded border border-pp-danger/40 bg-pp-danger-soft px-3 py-2 text-sm text-pp-danger"
              >
                <p>
                  {profilesState === 'forbidden'
                    ? t('salonPayroll.errors.FORBIDDEN')
                    : t('salonPayroll.createSlip.loadFailed')}
                </p>
                <Button
                  type="button"
                  className={button}
                  disabled={busy}
                  onClick={() => setReloadCount((count) => count + 1)}
                >
                  {t('salonPayroll.createSlip.retryEmployees')}
                </Button>
              </div>
            )}
            {profilesState === 'ready' && profiles.length === 0 && (
              <p className="text-xs text-pp-fg-muted">{t('salonPayroll.createSlip.noEmployees')}</p>
            )}
          </Field>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field className="grid gap-1">
              <FieldLabel>{t('salonPayroll.createSlip.month')}</FieldLabel>
              <select
                aria-label={t('salonPayroll.createSlip.month')}
                value={String(month)}
                disabled={locked}
                onChange={(event) => setMonth(Number(event.target.value))}
                className={control}
              >
                {months.map((name, index) => (
                  <option key={index + 1} value={index + 1}>
                    {name}
                  </option>
                ))}
              </select>
            </Field>

            <Field className="grid gap-1">
              <FieldLabel>{t('salonPayroll.createSlip.year')}</FieldLabel>
              <Input
                aria-label={t('salonPayroll.createSlip.year')}
                type="number"
                inputMode="numeric"
                min={2000}
                max={2100}
                value={year}
                disabled={locked}
                onValueChange={setYear}
                className={control}
              />
            </Field>
          </div>

          {problem && (
            <p role="alert" className="rounded border border-pp-danger/40 bg-pp-danger-soft px-3 py-2 text-sm text-pp-danger">
              {t(problem)}
            </p>
          )}

          {pendingRetry && (
            <Button
              type="button"
              className={button}
              disabled={busy}
              onClick={() => {
                if (pendingRetry) void send(pendingRetry)
              }}
            >
              {t('salonPayroll.createSlip.retry')}
            </Button>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-pp-border pt-4">
            <Button type="button" className={button} disabled={busy} onClick={onClose}>
              {t('salonPayroll.createSlip.cancel')}
            </Button>
            <Button type="submit" className={primary} disabled={submitDisabled} aria-busy={busy || undefined}>
              {busy ? t('salonPayroll.createSlip.submitting') : t('salonPayroll.createSlip.submit')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
