'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Field, FieldControl, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useRealtimeData } from '@/hooks'

// Below 1024 px every control of the station is a target of at least 44 px.
// The root font size of the application is 14 px, so the Tailwind spacing
// scale is too small (min-h-11 is 38.5 px): the target is a pixel value.
const TOUCH_TARGET = 'min-h-[44px] min-w-[44px]'

type StatementState = 'DRAFT' | 'APPROVED' | 'PAID'

interface StaffItem {
  id: string
  name: string
  active: boolean
  currencies: string[]
}

interface StatementItem {
  id: string
  number: string
  employeeId: string
  employeeName: string
  month: string
  edition: number
  currency: string
  state: StatementState
  disposition: string | null
  eventCount: number
  net: string
  carryIn: string
  due: string
}

interface NoActivity {
  month: string
  currency: string
  outstandingCarry: string
}

const STATE_KEYS = {
  DRAFT: 'salonStatements.states.DRAFT',
  APPROVED: 'salonStatements.states.APPROVED',
  PAID: 'salonStatements.states.PAID',
} as const

// The history of the salon statements and the preparation of a draft. Every
// request of the screen is company-only, so the page mounts it inside
// <CompanyScopeGuard> and a branch-limited person never reaches this component.
export function SalonStatementsScreen() {
  const t = useTranslations('commissions')
  const params = useParams<{ slug?: string }>()
  const company = useCompanyOptional()
  const slug = params?.slug ?? ''

  const [staff, setStaff] = useState<StaffItem[]>([])
  const [items, setItems] = useState<StatementItem[]>([])
  const [loading, setLoading] = useState(true)
  const [readOnce, setReadOnce] = useState(false)
  const [denied, setDenied] = useState(false)
  const [failed, setFailed] = useState(false)
  const [employeeId, setEmployeeId] = useState('')
  const [month, setMonth] = useState('')
  const [currency, setCurrency] = useState('')
  const [status, setStatus] = useState('')
  const [preparing, setPreparing] = useState(false)
  const [prepareFailed, setPrepareFailed] = useState(false)
  const [noActivity, setNoActivity] = useState<NoActivity | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    const query = new URLSearchParams()
    if (employeeId) query.set('userId', employeeId)
    if (month) query.set('month', month)
    if (currency) query.set('currency', currency)
    if (status) query.set('status', status)

    try {
      const response = await fetch(`/api/salon-statements?${query.toString()}`)
      if (!response.ok) {
        setDenied(response.status === 403)
        setFailed(response.status !== 403)
        setItems([])
        return
      }
      const body = (await response.json()) as { items?: StatementItem[] }
      setItems(body.items ?? [])
      setDenied(false)
      setFailed(false)
    } catch {
      setFailed(true)
      setItems([])
    } finally {
      setLoading(false)
      setReadOnce(true)
    }
  }, [employeeId, month, currency, status])

  useRealtimeData(load, { entityType: 'commission-payout' })

  // The realtime hook reads once on mount; every change of a filter reads again.
  const firstRead = useRef(true)
  useEffect(() => {
    if (firstRead.current) {
      firstRead.current = false
      return
    }
    void load()
  }, [load])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const response = await fetch('/api/salon-statements/staff?pageSize=100')
        if (!response.ok) return
        const body = (await response.json()) as { items?: StaffItem[] }
        if (!cancelled) setStaff(body.items ?? [])
      } catch {
        // The picker stays empty when the staff cannot be read.
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const currencies = useMemo(() => {
    const codes = new Set<string>()
    for (const person of staff) for (const code of person.currencies) codes.add(code)
    if (company?.currency) codes.add(company.currency)
    return [...codes].sort()
  }, [staff, company?.currency])

  const prepare = useCallback(async () => {
    setPreparing(true)
    setPrepareFailed(false)
    setNoActivity(null)
    try {
      const response = await fetch('/api/salon-statements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: employeeId, month, currency }),
      })
      if (!response.ok) {
        setPrepareFailed(true)
        return
      }
      const body = (await response.json()) as {
        result?: string
        month?: string
        currency?: string
        outstandingCarry?: string
      }
      if (body.result === 'NO_ACTIVITY') {
        setNoActivity({
          month: body.month ?? month,
          currency: body.currency ?? currency,
          outstandingCarry: body.outstandingCarry ?? '0.000',
        })
        return
      }
      await load()
    } catch {
      setPrepareFailed(true)
    } finally {
      setPreparing(false)
    }
  }, [employeeId, month, currency, load])

  const canPrepare = employeeId !== '' && month !== '' && currency !== '' && !preparing

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 md:px-6">
      {readOnce && (
        <>
          <h1 className="text-xl font-semibold">{t('salonStatements.title')}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t('salonStatements.subtitle')}</p>
        </>
      )}

      <section className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field>
          <FieldLabel>{t('salonStatements.filters.employee')}</FieldLabel>
          <FieldControl
            className={TOUCH_TARGET}
            render={<select />}
            value={employeeId}
            onChange={(event) => setEmployeeId(event.target.value)}
          >
            <option value="">{t('salonStatements.filters.allEmployees')}</option>
            {staff.map((person) => (
              <option key={person.id} value={person.id}>
                {`${person.name} — ${person.currencies.join(', ')}`}
              </option>
            ))}
          </FieldControl>
        </Field>

        <Field>
          <FieldLabel>{t('salonStatements.filters.month')}</FieldLabel>
          <Input
            className={TOUCH_TARGET}
            type="month"
            value={month}
            onValueChange={setMonth}
            onChange={(event) => setMonth(event.target.value)}
          />
        </Field>

        <Field>
          <FieldLabel>{t('salonStatements.filters.currency')}</FieldLabel>
          <FieldControl
            className={TOUCH_TARGET}
            render={<select />}
            value={currency}
            onChange={(event) => setCurrency(event.target.value)}
          >
            <option value="">{t('salonStatements.filters.allCurrencies')}</option>
            {currencies.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </FieldControl>
        </Field>

        <Field>
          <FieldLabel>{t('salonStatements.filters.status')}</FieldLabel>
          <FieldControl
            className={TOUCH_TARGET}
            render={<select />}
            value={status}
            onChange={(event) => setStatus(event.target.value)}
          >
            <option value="">{t('salonStatements.filters.allStates')}</option>
            <option value="DRAFT">{t('salonStatements.states.DRAFT')}</option>
            <option value="APPROVED">{t('salonStatements.states.APPROVED')}</option>
            <option value="PAID">{t('salonStatements.states.PAID')}</option>
          </FieldControl>
        </Field>
      </section>

      <div className="mt-4">
        <Button
          className={TOUCH_TARGET}
          onClick={prepare}
          disabled={!canPrepare}
          pendingAnnouncement={t('salonStatements.actions.preparing')}
        >
          {t('salonStatements.actions.prepare')}
        </Button>
      </div>

      {prepareFailed && (
        <p className="mt-3 text-sm text-destructive">{t('salonStatements.error.prepare')}</p>
      )}

      {noActivity && (
        <section className="mt-6">
          <h2 className="text-lg font-semibold">{t('salonStatements.noActivity.title')}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t('salonStatements.noActivity.description')}
          </p>
          <dl className="mt-2 text-sm">
            <div className="flex gap-2">
              <dt className="text-muted-foreground">{t('salonStatements.noActivity.carry')}</dt>
              <dd>{noActivity.outstandingCarry}</dd>
            </div>
          </dl>
        </section>
      )}

      {loading && <p className="mt-6 text-sm">{t('salonStatements.loading')}</p>}

      {denied && (
        <section className="mt-6">
          <h2 className="text-lg font-semibold">{t('salonStatements.denied.title')}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t('salonStatements.denied.description')}
          </p>
        </section>
      )}

      {failed && (
        <p className="mt-6 text-sm text-destructive">{t('salonStatements.error.title')}</p>
      )}

      {!loading && !denied && !failed && items.length === 0 && (
        <section className="mt-6">
          <h2 className="text-lg font-semibold">{t('salonStatements.empty.title')}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t('salonStatements.empty.description')}
          </p>
        </section>
      )}

      {!loading && !denied && !failed && items.length > 0 && (
        <div className="mt-6 overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-sm">
            <caption className="sr-only">{t('salonStatements.tableCaption')}</caption>
            <thead>
              <tr className="border-b">
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('salonStatements.columns.number')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('salonStatements.columns.employee')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('salonStatements.columns.month')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('salonStatements.columns.edition')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('salonStatements.columns.state')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('salonStatements.columns.events')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('salonStatements.columns.net')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('salonStatements.columns.carryIn')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('salonStatements.columns.due')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium" aria-hidden="true" />
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-b last:border-b-0">
                  <td className="px-3 py-2">{item.number}</td>
                  <td className="px-3 py-2">{item.employeeName}</td>
                  <td className="px-3 py-2">{item.month}</td>
                  <td className="px-3 py-2">{item.edition}</td>
                  <td className="px-3 py-2">{t(STATE_KEYS[item.state])}</td>
                  <td className="px-3 py-2">{item.eventCount}</td>
                  <td className="px-3 py-2">{item.net}</td>
                  <td className="px-3 py-2">{item.carryIn}</td>
                  <td className="px-3 py-2">{`${item.currency} ${item.due}`}</td>
                  <td className="px-3 py-2">
                    <Button
                      className={TOUCH_TARGET}
                      render={
                        <a href={`/c/${slug}/settings/salon-statements/${item.id}`} />
                      }
                    >
                      {t('salonStatements.actions.open')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  )
}
