'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Field, FieldControl, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { Pagination } from '@/components/ui/pagination'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useDebouncedValue } from '@/hooks/useDebounce'
import { useRealtimeData } from '@/hooks'

// Below 1024 px every control of the station is a target of at least 44 px.
// The root font size of the application is 14 px, so the Tailwind spacing
// scale is too small (min-h-11 is 38.5 px): the target is a pixel value.
const TOUCH_TARGET = 'min-h-[44px] min-w-[44px]'

/** The size of a page of the history, as the API reads it. */
const PAGE_SIZE = 25

/** The size of a page of the employee picker, as the API reads it. */
const STAFF_PAGE_SIZE = 100

/** The delay of the search of the employee picker, in milliseconds. */
const STAFF_SEARCH_DELAY = 300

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
  const [staffTotal, setStaffTotal] = useState(0)
  const [staffPage, setStaffPage] = useState(1)
  const [staffSearchText, setStaffSearchText] = useState('')
  const [staffCurrencies, setStaffCurrencies] = useState<string[]>([])
  const [staffLoadingMore, setStaffLoadingMore] = useState(false)
  const debouncedStaffSearch = useDebouncedValue(staffSearchText, STAFF_SEARCH_DELAY)

  const [items, setItems] = useState<StatementItem[]>([])
  // The pagination of the history: the page it shows, the size of that page
  // and the number of the statements of the company.
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)
  const [total, setTotal] = useState(0)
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

  // The number of the request that is on its way. The answers of the station
  // are not ordered: a late answer of an older request never overwrites the
  // answer of a newer one, so the screen always shows what the reader asked
  // for last (P2-4 of the review of the station).
  const listRequest = useRef(0)
  const staffRequest = useRef(0)
  // The employee the reader chose: it stays in the picker when a search
  // replaces the list of the employees.
  const employeeRef = useRef(employeeId)
  employeeRef.current = employeeId

  const loadPage = useCallback(
    async (targetPage: number, targetSize: number) => {
      const answer = listRequest.current + 1
      listRequest.current = answer
      setLoading(true)
      const query = new URLSearchParams()
      if (employeeId) query.set('userId', employeeId)
      if (month) query.set('month', month)
      if (currency) query.set('currency', currency)
      if (status) query.set('status', status)
      // The history is paginated: the statements beyond the first page are
      // reachable, and the pager of the screen shows them.
      query.set('page', String(targetPage))
      query.set('pageSize', String(targetSize))

      try {
        const response = await fetch(`/api/salon-statements?${query.toString()}`)
        // The answer of an older request is late: it is dropped.
        if (answer !== listRequest.current) return
        if (!response.ok) {
          setDenied(response.status === 403)
          setFailed(response.status !== 403)
          setItems([])
          setTotal(0)
          return
        }
        const body = (await response.json()) as {
          items?: StatementItem[]
          page?: number
          pageSize?: number
          total?: number
        }
        // The answer of an older request is late: it is dropped.
        if (answer !== listRequest.current) return

        const items = body.items ?? []
        const answeredPage = body.page ?? targetPage
        const answeredSize = body.pageSize ?? targetSize
        const answeredTotal = body.total ?? items.length
        const pages = Math.max(1, Math.ceil(answeredTotal / Math.max(1, answeredSize)))

        // The history shrank while the reader was on its last page: the page
        // is gone, and the screen returns to the last page that exists
        // instead of showing an empty history (P2-4 of the review of the
        // station).
        if (answeredPage > pages && items.length === 0) {
          setTotal(answeredTotal)
          setPageSize(answeredSize)
          setPage(pages)
          return
        }

        setItems(items)
        // The answer is the authority on the pagination of the history.
        setPage(answeredPage)
        setPageSize(answeredSize)
        setTotal(answeredTotal)
        setDenied(false)
        setFailed(false)
      } catch {
        if (answer !== listRequest.current) return
        setFailed(true)
        setItems([])
      } finally {
        if (answer === listRequest.current) {
          setLoading(false)
          setReadOnce(true)
        }
      }
    },
    [employeeId, month, currency, status],
  )

  // The page and the size are the arguments of the call: the callback does
  // not read them, so it never changes with the pagination of the screen.
  const load = useCallback(() => loadPage(page, pageSize), [loadPage, page, pageSize])

  // The realtime hook reads the page of the reader when it refreshes. The
  // callback never changes, so the hook reads once at the mount, like the
  // real one does.
  const loadRef = useRef(load)
  loadRef.current = load
  const refresh = useCallback(() => {
    void loadRef.current()
  }, [])
  useRealtimeData(refresh, { entityType: 'commission-payout' })

  // The realtime hook reads once on mount; every change of a filter or of the
  // page reads again.
  const firstRead = useRef(true)
  useEffect(() => {
    if (firstRead.current) {
      firstRead.current = false
      return
    }
    void load()
  }, [load])

  /**
   * Reads the employees of the picker.
   *
   * The picker is searched ON THE SERVER: the employees beyond the first
   * hundred of the company are reachable, and a search is a read of one page
   * of the answer, not a read of the whole company.
   */
  const loadStaff = useCallback(
    async (search: string, targetPage: number, append: boolean) => {
      const answer = staffRequest.current + 1
      staffRequest.current = answer
      if (append) setStaffLoadingMore(true)
      const query = new URLSearchParams()
      query.set('search', search)
      query.set('page', String(targetPage))
      query.set('pageSize', String(STAFF_PAGE_SIZE))
      try {
        const response = await fetch(`/api/salon-statements/staff?${query.toString()}`)
        // The answer of an older request is late: it is dropped.
        if (answer !== staffRequest.current) return
        if (!response.ok) return
        const body = (await response.json()) as {
          items?: StaffItem[]
          page?: number
          pageSize?: number
          total?: number
        }
        // The answer of an older request is late: it is dropped.
        if (answer !== staffRequest.current) return

        const found = body.items ?? []
        setStaff((previous) => {
          if (append) {
            const known = new Set(previous.map((person) => person.id))
            return [...previous, ...found.filter((person) => !known.has(person.id))]
          }
          // The employee the reader chose stays in the picker: a search never
          // takes the choice away.
          const chosen = previous.find((person) => person.id === employeeRef.current)
          if (chosen && !found.some((person) => person.id === chosen.id)) {
            return [chosen, ...found]
          }
          return found
        })
        setStaffTotal(body.total ?? found.length)
        setStaffPage(body.page ?? targetPage)
        // The currencies of the picker only grow: the filter of the currency
        // keeps the currencies of the company, whatever the search shows.
        setStaffCurrencies((previous) => {
          const codes = new Set(previous)
          for (const person of found) for (const code of person.currencies) codes.add(code)
          return [...codes].sort()
        })
      } catch {
        // The picker stays as it is when the employees cannot be read.
      } finally {
        if (answer === staffRequest.current) setStaffLoadingMore(false)
      }
    },
    [],
  )

  // The search of the picker is debounced: one read of the employees, and
  // not one read per keystroke.
  useEffect(() => {
    void loadStaff(debouncedStaffSearch, 1, false)
  }, [debouncedStaffSearch, loadStaff])

  const loadMoreStaff = useCallback(() => {
    void loadStaff(debouncedStaffSearch, staffPage + 1, true)
  }, [debouncedStaffSearch, staffPage, loadStaff])

  const currencies = useMemo(() => {
    const codes = new Set<string>(staffCurrencies)
    if (company?.currency) codes.add(company.currency)
    return [...codes].sort()
  }, [staffCurrencies, company?.currency])

  // A change of a filter returns the reader to the first page: the page he
  // was on belonged to the previous filters.
  const changeEmployee = useCallback((value: string) => {
    setEmployeeId(value)
    setPage(1)
  }, [])
  const changeMonth = useCallback((value: string) => {
    setMonth(value)
    setPage(1)
  }, [])
  const changeCurrency = useCallback((value: string) => {
    setCurrency(value)
    setPage(1)
  }, [])
  const changeStatus = useCallback((value: string) => {
    setStatus(value)
    setPage(1)
  }, [])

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

      {readOnce && !denied && (
        <>
      <section className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field>
          <FieldLabel>{t('salonStatements.filters.employee')}</FieldLabel>
          <FieldControl
            className={TOUCH_TARGET}
            render={<select />}
            value={employeeId}
            onChange={(event) => changeEmployee(event.target.value)}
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
          <FieldLabel>{t('salonStatements.filters.staffSearch')}</FieldLabel>
          <Input
            className={TOUCH_TARGET}
            type="search"
            aria-label={t('salonStatements.filters.staffSearch')}
            placeholder={t('salonStatements.filters.staffSearchPlaceholder')}
            value={staffSearchText}
            onValueChange={setStaffSearchText}
            onChange={(event) => setStaffSearchText(event.target.value)}
          />
        </Field>

        <Field>
          <FieldLabel>{t('salonStatements.filters.month')}</FieldLabel>
          <Input
            className={TOUCH_TARGET}
            type="month"
            value={month}
            onValueChange={changeMonth}
            onChange={(event) => changeMonth(event.target.value)}
          />
        </Field>

        <Field>
          <FieldLabel>{t('salonStatements.filters.currency')}</FieldLabel>
          <FieldControl
            className={TOUCH_TARGET}
            render={<select />}
            value={currency}
            onChange={(event) => changeCurrency(event.target.value)}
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
            onChange={(event) => changeStatus(event.target.value)}
          >
            <option value="">{t('salonStatements.filters.allStates')}</option>
            <option value="DRAFT">{t('salonStatements.states.DRAFT')}</option>
            <option value="APPROVED">{t('salonStatements.states.APPROVED')}</option>
            <option value="PAID">{t('salonStatements.states.PAID')}</option>
          </FieldControl>
        </Field>
      </section>

      {staff.length < staffTotal && (
        <div className="mt-2">
          <Button
            className={TOUCH_TARGET}
            onClick={loadMoreStaff}
            disabled={staffLoadingMore}
          >
            {t('salonStatements.actions.loadMoreStaff')}
          </Button>
        </div>
      )}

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
        </>
      )}

      {!denied && prepareFailed && (
        <p className="mt-3 text-sm text-destructive">{t('salonStatements.error.prepare')}</p>
      )}

      {!denied && noActivity && (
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

      {/* The history of the statements is paginated: the statements of the
          next pages are reachable. */}
      {!denied && !failed && total > 0 && (
        <Pagination
          page={page}
          pageSize={pageSize}
          total={total}
          totalPages={Math.max(1, Math.ceil(total / pageSize))}
          onPageChange={(next) => setPage(next)}
        />
      )}
    </main>
  )
}
