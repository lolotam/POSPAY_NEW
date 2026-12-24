'use client'

import { useEffect, useMemo, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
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
  parseSalonPayrollRunReceipt,
  salonPayrollErrorKey,
  type SalonPayrollRunReceipt,
} from './salon-payroll-types'

export interface SalonCreateRunDialogProps {
  open: boolean
  onClose: () => void
  onCreated: (receipt: SalonPayrollRunReceipt) => Promise<void> | void
}

interface BranchOption {
  id: string
  name: string
  nameAr: string | null
}

interface ProfileOption {
  employmentType: string | null
  department: string | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseBranches(raw: unknown): BranchOption[] {
  if (!Array.isArray(raw)) return []
  const branches: BranchOption[] = []
  for (const row of raw) {
    if (!isRecord(row)) continue
    if (typeof row.id !== 'string' || !row.id || typeof row.name !== 'string') continue
    branches.push({
      id: row.id,
      name: row.name,
      nameAr: typeof row.nameAr === 'string' ? row.nameAr : null,
    })
  }
  return branches
}

function parseProfiles(raw: unknown): ProfileOption[] {
  if (!Array.isArray(raw)) return []
  const profiles: ProfileOption[] = []
  for (const row of raw) {
    if (!isRecord(row)) continue
    profiles.push({
      employmentType: typeof row.employmentType === 'string' ? row.employmentType : null,
      department: typeof row.department === 'string' ? row.department : null,
    })
  }
  return profiles
}

function readCode(data: unknown): unknown {
  if (isRecord(data)) return data.code
  return undefined
}

export function SalonCreateRunDialog({ open, onClose, onCreated }: SalonCreateRunDialogProps) {
  const t = useTranslations('staff')
  type MessageKey = Parameters<typeof t>[0]
  const locale = useLocale()
  const { full: months } = useStaffMonths()

  const [month, setMonth] = useState(() => new Date().getMonth() + 1)
  const [year, setYear] = useState(() => String(new Date().getFullYear()))
  const [branchId, setBranchId] = useState('')
  const [branches, setBranches] = useState<BranchOption[]>([])
  const [profiles, setProfiles] = useState<ProfileOption[]>([])
  const [selectedEmploymentTypes, setSelectedEmploymentTypes] = useState<string[]>([])
  const [selectedDepartments, setSelectedDepartments] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [pendingRetry, setPendingRetry] = useState<Submission | null>(null)
  const [problem, setProblem] = useState<MessageKey | null>(null)
  const [branchesState, setBranchesState] = useState<'idle' | 'loading' | 'ready' | 'forbidden' | 'error'>('idle')
  const [profilesState, setProfilesState] = useState<'idle' | 'loading' | 'ready' | 'forbidden' | 'error'>('idle')
  const [optionsReload, setOptionsReload] = useState(0)
  const [allowWithoutFilters, setAllowWithoutFilters] = useState(false)

  useEffect(() => {
    if (!open) {
      setBranchId('')
      setSelectedEmploymentTypes([])
      setSelectedDepartments([])
      setAllowWithoutFilters(false)
      return
    }
    setAllowWithoutFilters(false)
    let active = true
    setBranchesState('loading')
    setProfilesState('loading')

    async function loadBranches() {
      try {
        const response = await fetch('/api/branches/options', { cache: 'no-store' })
        if (!active) return
        if (response.status === 403) {
          setBranches([])
          setBranchId('')
          setBranchesState('forbidden')
          return
        }
        if (!response.ok) {
          setBranches([])
          setBranchId('')
          setBranchesState('error')
          return
        }
        let data: unknown
        try {
          data = await response.json()
        } catch {
          if (active) {
            setBranches([])
            setBranchId('')
            setBranchesState('error')
          }
          return
        }
        if (!active) return
        if (!Array.isArray(data)) {
          setBranches([])
          setBranchId('')
          setBranchesState('error')
          return
        }
        const nextBranches = parseBranches(data)
        setBranches(nextBranches)
        setBranchId((previous) => (nextBranches.some((branch) => branch.id === previous) ? previous : ''))
        setBranchesState('ready')
      } catch {
        if (!active) return
        setBranches([])
        setBranchId('')
        setBranchesState('error')
      }
    }

    async function loadProfiles() {
      try {
        const response = await fetch('/api/salary-slips/options', { cache: 'no-store' })
        if (!active) return
        if (response.status === 403) {
          setProfiles([])
          setSelectedEmploymentTypes([])
          setSelectedDepartments([])
          setProfilesState('forbidden')
          return
        }
        if (!response.ok) {
          setProfiles([])
          setSelectedEmploymentTypes([])
          setSelectedDepartments([])
          setProfilesState('error')
          return
        }
        let data: unknown
        try {
          data = await response.json()
        } catch {
          if (active) {
            setProfiles([])
            setSelectedEmploymentTypes([])
            setSelectedDepartments([])
            setProfilesState('error')
          }
          return
        }
        if (!active) return
        if (!Array.isArray(data)) {
          setProfiles([])
          setSelectedEmploymentTypes([])
          setSelectedDepartments([])
          setProfilesState('error')
          return
        }
        const nextProfiles = parseProfiles(data)
        const validTypes = new Set<string>()
        const validDepartments = new Set<string>()
        for (const profile of nextProfiles) {
          if (profile.employmentType) validTypes.add(profile.employmentType)
          if (profile.department) validDepartments.add(profile.department)
        }
        setProfiles(nextProfiles)
        setSelectedEmploymentTypes((previous) => previous.filter((value) => validTypes.has(value)))
        setSelectedDepartments((previous) => previous.filter((value) => validDepartments.has(value)))
        setProfilesState('ready')
      } catch {
        if (!active) return
        setProfiles([])
        setSelectedEmploymentTypes([])
        setSelectedDepartments([])
        setProfilesState('error')
      }
    }

    void loadBranches()
    void loadProfiles()

    return () => {
      active = false
    }
  }, [open, optionsReload])

  const employmentTypeOptions = useMemo(
    () =>
      Array.from(
        new Set(
          profiles
            .map((profile) => profile.employmentType)
            .filter((value): value is string => typeof value === 'string' && value.length > 0),
        ),
      ).sort(),
    [profiles],
  )

  const departmentOptions = useMemo(
    () =>
      Array.from(
        new Set(
          profiles
            .map((profile) => profile.department)
            .filter((value): value is string => typeof value === 'string' && value.length > 0),
        ),
      ).sort(),
    [profiles],
  )

  function resetForm() {
    const now = new Date()
    setMonth(now.getMonth() + 1)
    setYear(String(now.getFullYear()))
    setBranchId('')
    setSelectedEmploymentTypes([])
    setSelectedDepartments([])
    setProblem(null)
    setPendingRetry(null)
    setAllowWithoutFilters(false)
  }

  async function send(request: Submission) {
    if (busy) return
    setBusy(true)
    setProblem(null)
    try {
      let response: Response
      try {
        response = await fetch('/api/payroll-runs', {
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
        setProblem('salonPayroll.createRun.lostResponse')
        return
      }

      if (response.status >= 500) {
        setPendingRetry(request)
        setProblem('salonPayroll.createRun.lostResponse')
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

      const receipt = response.status === 201 ? parseSalonPayrollRunReceipt(data) : null
      if (!receipt) {
        setPendingRetry(request)
        setProblem('salonPayroll.createRun.lostResponse')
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

  const isLoadingOptions = branchesState === 'loading' || profilesState === 'loading'
  const hasOptionsError = branchesState === 'error' || profilesState === 'error'
  const optionsBlocked = hasOptionsError && !allowWithoutFilters
  const locked = busy || !!pendingRetry
  const submitDisabled = locked || isLoadingOptions || optionsBlocked

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (submitDisabled) return
    const payrollMonth = Number(month)
    const payrollYear = Number(year)
    if (
      !Number.isInteger(payrollMonth) ||
      payrollMonth < 1 ||
      payrollMonth > 12 ||
      !Number.isInteger(payrollYear) ||
      payrollYear < 2000 ||
      payrollYear > 2100
    ) {
      setProblem('salonPayroll.createRun.invalid')
      return
    }
    const validBranchId =
      !allowWithoutFilters && branchesState === 'ready' && branches.some((branch) => branch.id === branchId)
        ? branchId
        : ''
    const validEmploymentTypes =
      !allowWithoutFilters && profilesState === 'ready'
        ? selectedEmploymentTypes.filter((value) => employmentTypeOptions.includes(value))
        : []
    const validDepartments =
      !allowWithoutFilters && profilesState === 'ready'
        ? selectedDepartments.filter((value) => departmentOptions.includes(value))
        : []
    const body = {
      payrollMonth,
      payrollYear,
      ...(validBranchId ? { branchId: validBranchId } : {}),
      ...(validEmploymentTypes.length > 0 ? { employmentTypes: validEmploymentTypes } : {}),
      ...(validDepartments.length > 0 ? { departments: validDepartments } : {}),
    }
    void send(submission(body))
  }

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
          setBranchId('')
          setSelectedEmploymentTypes([])
          setSelectedDepartments([])
          setAllowWithoutFilters(false)
          onClose()
        }
      }}
    >
      <DialogBackdrop className="fixed inset-0 z-50 bg-black/50" />
      <DialogContent className="fixed inset-0 z-50 m-auto grid h-fit max-h-[90dvh] w-[92vw] max-w-md gap-4 overflow-y-auto rounded-xl bg-pp-surface p-5 text-pp-fg break-words sm:max-w-lg">
        <div className="flex items-start justify-between gap-3 border-b border-pp-border pb-3">
          <div className="grid min-w-0 gap-1">
            <DialogTitle className="text-lg font-semibold">{t('salonPayroll.createRun.title')}</DialogTitle>
            <DialogDescription className="text-sm text-pp-fg-soft">
              {t('salonPayroll.createRun.description')}
            </DialogDescription>
          </div>
          <DialogClose
            disabled={busy}
            aria-label={t('salonPayroll.createRun.close')}
            className={button + ' shrink-0 px-2'}
          >
            <X className="size-4" aria-hidden="true" />
          </DialogClose>
        </div>

        <form onSubmit={handleSubmit} noValidate className="grid gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field className="grid gap-1">
              <FieldLabel>{t('salonPayroll.createRun.month')}</FieldLabel>
              <select
                aria-label={t('salonPayroll.createRun.month')}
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
              <FieldLabel>{t('salonPayroll.createRun.year')}</FieldLabel>
              <Input
                aria-label={t('salonPayroll.createRun.year')}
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

          {!allowWithoutFilters && branches.length > 0 && (
            <Field className="grid gap-1">
              <FieldLabel>{t('salonPayroll.createRun.branch')}</FieldLabel>
              <select
                aria-label={t('salonPayroll.createRun.branch')}
                value={branchId}
                disabled={locked}
                onChange={(event) => setBranchId(event.target.value)}
                className={control}
              >
                <option value="">{t('salonPayroll.createRun.allBranches')}</option>
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {locale === 'ar' && branch.nameAr ? branch.nameAr : branch.name}
                  </option>
                ))}
              </select>
            </Field>
          )}

          {!allowWithoutFilters && employmentTypeOptions.length > 0 && (
            <fieldset className="grid gap-1 border-0 p-0 m-0">
              <legend className="text-sm font-medium mb-1">{t('salonPayroll.createRun.employmentTypes')}</legend>
              <div className="grid gap-1">
                {employmentTypeOptions.map((type) => (
                  <label key={type} className="flex min-h-[44px] min-w-0 items-center gap-2">
                    <Checkbox
                      checked={selectedEmploymentTypes.includes(type)}
                      onCheckedChange={(checked) =>
                        setSelectedEmploymentTypes((previous) =>
                          checked === true
                            ? previous.includes(type)
                              ? previous
                              : [...previous, type]
                            : previous.filter((value) => value !== type),
                        )
                      }
                      disabled={locked}
                      aria-label={`${t('salonPayroll.createRun.employmentTypes')}: ${type.replace(/_/g, ' ')}${
                        type.includes('_') ? ` (${type})` : ''
                      }`}
                      className={
                        touchTarget +
                        ' relative inline-flex shrink-0 items-center justify-center rounded border border-slate-500'
                      }
                    >
                      <CheckboxIndicator>✓</CheckboxIndicator>
                    </Checkbox>
                    <span className="text-sm capitalize">{type.replace(/_/g, ' ')}</span>
                  </label>
                ))}
              </div>
              <p className="text-xs text-pp-fg-muted">{t('salonPayroll.createRun.employmentTypesHint')}</p>
            </fieldset>
          )}

          {!allowWithoutFilters && departmentOptions.length > 0 && (
            <fieldset className="grid gap-1 border-0 p-0 m-0">
              <legend className="text-sm font-medium mb-1">{t('salonPayroll.createRun.departments')}</legend>
              <div className="grid max-h-40 gap-1 overflow-y-auto">
                {departmentOptions.map((department) => (
                  <label key={department} className="flex min-h-[44px] min-w-0 items-center gap-2">
                    <Checkbox
                      checked={selectedDepartments.includes(department)}
                      onCheckedChange={(checked) =>
                        setSelectedDepartments((previous) =>
                          checked === true
                            ? previous.includes(department)
                              ? previous
                              : [...previous, department]
                            : previous.filter((value) => value !== department),
                        )
                      }
                      disabled={locked}
                      aria-label={`${t('salonPayroll.createRun.departments')}: ${department}`}
                      className={
                        touchTarget +
                        ' relative inline-flex shrink-0 items-center justify-center rounded border border-slate-500'
                      }
                    >
                      <CheckboxIndicator>✓</CheckboxIndicator>
                    </Checkbox>
                    <span className="text-sm">{department}</span>
                  </label>
                ))}
              </div>
              <p className="text-xs text-pp-fg-muted">{t('salonPayroll.createRun.departmentsHint')}</p>
            </fieldset>
          )}

          {isLoadingOptions && (
            <p role="status" className="text-sm text-pp-fg-soft">
              {t('salonPayroll.createRun.loadingOptions')}
            </p>
          )}

          {optionsBlocked && (
            <div
              role="alert"
              className="grid gap-2 rounded border border-pp-danger/40 bg-pp-danger-soft px-3 py-2 text-sm text-pp-danger"
            >
              <p>{t('salonPayroll.createRun.optionsLoadFailed')}</p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  className={button}
                  disabled={busy}
                  onClick={() => {
                    setAllowWithoutFilters(false)
                    setOptionsReload((count) => count + 1)
                  }}
                >
                  {t('salonPayroll.createRun.retryOptions')}
                </Button>
                <Button
                  type="button"
                  className={button}
                  disabled={busy}
                  onClick={() => {
                    setAllowWithoutFilters(true)
                    setBranchId('')
                    setSelectedEmploymentTypes([])
                    setSelectedDepartments([])
                  }}
                >
                  {t('salonPayroll.createRun.continueWithoutFilters')}
                </Button>
              </div>
            </div>
          )}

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
              {t('salonPayroll.createRun.retry')}
            </Button>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-pp-border pt-4">
            <Button type="button" className={button} disabled={busy} onClick={onClose}>
              {t('salonPayroll.createRun.cancel')}
            </Button>
            <Button type="submit" className={primary} disabled={submitDisabled} aria-busy={busy || undefined}>
              {busy ? t('salonPayroll.createRun.submitting') : t('salonPayroll.createRun.submit')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
