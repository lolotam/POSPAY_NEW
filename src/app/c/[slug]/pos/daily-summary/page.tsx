'use client'
import {LateSales,type LateSale} from '@/components/pos/LateSales'

import {SentItemVoids,type VoidTotals} from '@/components/pos/SentItemVoids'
import { useState, useCallback, useEffect, useRef } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { compareMoney, isZeroMoney, sumMoney } from '@/lib/money'
import { CalendarDays, TrendingUp, TrendingDown, DollarSign, Receipt, AlertTriangle, Printer, ChevronDown, ChevronRight } from 'lucide-react'
import { useRealtimeData, useCurrency } from '@/hooks'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useSelectedBranch } from '@/hooks/useSelectedBranch'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useFormatting } from '@/hooks/useFormatting'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Input } from '@/components/ui/input'
import { Button } from '@ui-sdk/react/button'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { useTranslations } from 'next-intl'

// The summary route answers with decimal text at the currency's decimals, so an
// amount is never a float on the way to the screen.
interface ReconciliationItem {
  paymentMethod: string
  openingAmount: string
  expectedAmount: string
  actualAmount: string
  variance: string
}

interface ShiftSummary {
  id: string
  entryNumber: string
  posProfile: { id: string; name: string } | null
  user: { id: string; name: string } | null
  openingTime: string
  closingTime: string
  totalSales: string
  totalReturns: string
  netSales: string
  totalTransactions: number
  status: string
  reconciliation: ReconciliationItem[]
}

interface DailySummaryData extends VoidTotals {
  lateSales?: LateSale[]
  date: string
  totalShifts: number
  summary: {
    totalSales: string
    totalReturns: string
    netSales: string
    totalTransactions: number
    totalVariance: string
    deliveryFees?: string
    serviceGross?: string
    serviceReversed?: string
    serviceNet?: string
  }
  paymentMethodBreakdown: ReconciliationItem[]
  depositMovements?: { id: string; kind: string; method: string | null; amount: string; currency: string; occurredAt: string;
    collectedBy: string | null; earnedBy: string | null; reference: string | null }[]
  depositRefundsDue?: { branchId: string; branch: string | null; currency: string; amount: string | null }[]
  depositReceipts?: { method: string | null; currency: string; amount: string | null }[]
  depositRefunds?: { method: string | null; currency: string; amount: string | null }[]
  depositProviderReviews?: { branchId: string | null; branch: string | null; provider: string; count: number }[]
  depositProviderPending?: { branchId: string | null; branch: string | null; provider: string; count: number }[]
  depositProviderItems?: { kind: 'pending' | 'review'; branchId: string | null; branch: string | null; provider: string;
    reference: string | null; occurredAt: string; amount: string | null; currency: string }[]
  depositProviderItemMeta?: { pending: { count: number; truncated: boolean }; review: { count: number; truncated: boolean } }
  depositProviderReceipts?: { branchId: string; branch: string | null; provider: string; currency: string; amount: string | null }[]
  depositNetByMethod?: { method: string | null; currency: string; amount: string }[]
  depositNetTotals?: { currency: string; amount: string }[]
  shifts: ShiftSummary[]
}

const DAILY_PAYMENT_METHODS = [
  'cash',
  'card',
  'knet',
  'bank_transfer',
  'credit',
  'gift_card',
  'mobile_payment',
  'wamd',
  'online',
] as const

/** The statuses of a closed shift; the summary knows these three. */
const DAILY_SHIFT_STATUSES = ['draft', 'submitted', 'cancelled'] as const

export default function DailySummaryPage() {
  const { currency } = useCurrency()
  const moneyLocale = useMoneyLocale()
  // The branch the reports are read of (station 1.8): the choice of the
  // header, remembered for the user.
  const company = useCompanyOptional()
  const { branchId } = useSelectedBranch(company?.tenantId)

  const t = useTranslations('posCheckout')
  const depositText = useTranslations('serviceAppointments')
  // The breadcrumb of the module carries the word of the navigation, so it is
  // never an English literal inside an Arabic screen.
  const tNav = useTranslations('nav')

  // A tender the summary does not know keeps its raw code as its caption.
  const methodLabel = (method: string) =>
    (DAILY_PAYMENT_METHODS as readonly string[]).includes(method)
      ? t(`paymentMethods.dailySummary.${method}` as Parameters<typeof t>[0])
      : method

  // A status the summary does not know keeps its raw code as its caption.
  const statusLabel = (status: string) =>
    (DAILY_SHIFT_STATUSES as readonly string[]).includes(status)
      ? t(`dailySummary.status.${status}` as Parameters<typeof t>[0])
      : status
  // The first day is today in the zone of the tenant, as the server reads
  // the day (station 2.7); the UTC date is yesterday for hours after midnight.
  const tenantFormatting = useFormatting()
  const [selectedDate, setSelectedDate] = useState(() => {
    const businessDay = tenantFormatting.formatDayNumber(tenantFormatting.context.referenceTime)
    return new Date((businessDay ?? Math.floor(Date.now() / 86_400_000)) * 86_400_000).toISOString().slice(0, 10)
  })
  const [data, setData] = useState<DailySummaryData | null>(null)
  // The day and the branch the numbers on the screen belong to. The print
  // waits for them: a summary of another day is never printed under the day
  // of the picker.
  const [loadedKey, setLoadedKey] = useState<string | null>(null)
  // The selection the numbers on the screen belong to. The key of the day and
  // of the branch is not enough: A, then B, then A again gives the key of the
  // first read back, so the numbers of the first read would answer for the
  // third selection when its read fails (review round 2, P2-9).
  const [loadedSelection, setLoadedSelection] = useState(0)
  // The selection the screen waits for, kept in the state and not only in the
  // ref: the render reads it, and a ref read during a render is a value that
  // the screen may not paint (react-hooks/refs).
  const [selectionNumber, setSelectionNumber] = useState(0)
  // The day and the branch whose read failed. The failure belongs to that day
  // only: the screen of another day never shows it.
  const [failedKey, setFailedKey] = useState<string | null>(null)
  const [expandedShifts, setExpandedShifts] = useState<Set<string>>(new Set())

  // Station 2.7d (T116): the zone of the authorized branch, with the branch
  // it belongs to. It travels with the summary it belongs to, so the instants
  // of the shifts are read in the zone of that branch and never in the zone
  // of the machine. The candidate of another branch is never used, so the
  // branch of the header is enough to tell the candidate of the branch on the
  // screen from the candidate of the branch before it.
  const [branchTimeZone, setBranchTimeZone] = useState<{
    branch: string
    zone: string | null
  } | null>(null)

  // The day and the branch the screen shows right now.
  const currentKey = `${selectedDate}|${branchId ?? ''}`
  // The key the screen is waiting for. The answer of another key is dropped:
  // the answer of the key the screen waits for is kept, even when another read
  // of that same key is in the air.
  const latestKeyRef = useRef(currentKey)
  // The selection the reads belong to. The key alone is not enough: A, then
  // B, then A again leaves the key of the first read equal to the key the
  // screen waits for, so a late answer of the first read would restore the
  // summary it carried over the newer one (review round 1, P1). Every change of
  // the key opens a new selection; two reads of one selection stay equals, so a
  // refresh that fails never throws away a read of the same selection that
  // answered.
  const selectionRef = useRef({ key: currentKey, number: 0 })

  // The formatters of the screen. The zone of the branch wins over the zone
  // of the tenant, and an aggregate selection keeps the zone of the tenant
  // for the whole summary (PM5). A zone the runtime does not know is no
  // zone: the page falls back to the zone of the tenant.
  // The zone of the branch of the screen: the candidate of the branch that is
  // on the screen, and nothing else.
  const effectiveBranchTimeZone =
    branchTimeZone && branchTimeZone.branch === (branchId ?? '')
      ? branchTimeZone.zone
      : null

  const formatting = useFormatting({ timeZone: effectiveBranchTimeZone })

  const fetchSummary = useCallback(() => {
    const requestDate = selectedDate
    const requestKey = `${requestDate}|${branchId ?? ''}`
    // From now on the screen waits for this key and for this selection.
    latestKeyRef.current = requestKey
    if (selectionRef.current.key !== requestKey) {
      selectionRef.current = { key: requestKey, number: selectionRef.current.number + 1 }
      // The state follows the ref: the render compares the answer with the
      // selection the screen waits for.
      setSelectionNumber(selectionRef.current.number)
    }
    const requestSelection = selectionRef.current.number
    // The answer of a read of another selection never reaches the screen,
    // whatever the key it carries.
    const superseded = () =>
      requestSelection !== selectionRef.current.number || requestKey !== latestKeyRef.current
    const params = new URLSearchParams({ date: requestDate })
    if (branchId) params.set('branchId', branchId)
    // The answer is read in a promise: the screen is never rendered twice for
    // the read itself, only for what the answer says.
    fetch(`/api/pos-daily-summary?${params}`)
      .then(async (res) => {
        // A late answer of another day, of another branch or of a read that was
        // superseded never reaches the screen.
        if (superseded()) return
        if (!res.ok) {
          // The read of this day and of this branch failed: the screen says so.
          // The numbers of another branch never stay under this one.
          setFailedKey(requestKey)
          return
        }
        const json = await res.json()
        if (superseded()) return
        // The zone of the branch travels with the summary it belongs to.
        const candidate = res.headers?.get?.('X-PosPay-Branch-Timezone') ?? null
        setBranchTimeZone({ branch: branchId ?? '', zone: candidate })
        setData(json)
        setLoadedKey(requestKey)
        setLoadedSelection(requestSelection)
        setFailedKey(null)
      })
      .catch((error) => {
        console.error('Error fetching daily summary:', error)
        // The read never reached the server: the failure belongs to the day
        // and to the branch the screen waits for.
        if (!superseded()) setFailedKey(requestKey)
      })
  }, [selectedDate, branchId])

  useRealtimeData(fetchSummary, { entityType: ['pos-shift', 'pos-closing', 'restaurant-order'], reconcile:true, requiresCompanyScope:false })

  // Station 1.8 (K1): the summary on the screen belongs to the branch of the
  // header. When the branch changes, the summary is read again, so the
  // numbers never belong to another branch than the one in the header.
  const branchIdRef = useRef(branchId)
  useEffect(() => {
    if (branchIdRef.current === branchId) return
    branchIdRef.current = branchId
    void fetchSummary()
  }, [branchId, fetchSummary])

  function toggleShift(shiftId: string) {
    setExpandedShifts(prev => {
      const next = new Set(prev)
      if (next.has(shiftId)) {
        next.delete(shiftId)
      } else {
        next.add(shiftId)
      }
      return next
    })
  }

  /**
   * The instant of a shift, read through the shared formatting layer.
   *
   * The text carries the calendar day and the time of the day of the instant
   * in the effective zone: the zone of the authorized branch when the summary
   * came with one, the zone of the tenant otherwise. The zone of the machine
   * that renders the screen never decides it.
   */
  function formatTime(dateStr: string) {
    return formatting.formatInstant(dateStr)
  }

  function handleDateChange(e: React.ChangeEvent<HTMLInputElement>) {
    // The day of the picker is known right away: the numbers of the day
    // before leave the screen, and the answer of the day before never
    // reaches it.
    setSelectedDate(e.target.value)
    setFailedKey(null)
  }

  // The summary is read again when the date changes: the numbers on the
  // screen belong to the day the cashier chose, never to the day before.
  const selectedDateRef = useRef(selectedDate)
  useEffect(() => {
    if (selectedDateRef.current === selectedDate) return
    selectedDateRef.current = selectedDate
    void fetchSummary()
  }, [selectedDate, fetchSummary])

  // The numbers on the screen belong to the day of the picker and to the
  // branch of the header, or to nothing: the totals of another day and the
  // totals of another branch never stay under the ones the cashier chose
  // (review round 1, P1). The zone of the branch travels with its own summary.
  // The numbers on the screen belong to the day of the picker and to the
  // branch of the header, and to the selection that answered: the read of a
  // selection that failed leaves no numbers under the ones of another
  // selection, and the print never waits for them (review round 2, P2-9).
  const visibleData =
    data && loadedKey === currentKey && loadedSelection === selectionNumber
      ? data
      : null
  // The failure of the day of the picker: the screen says so instead of the
  // numbers of another day.
  const failed = failedKey === currentKey

  if (data === null && !failed) {
    return <PageLoading text={t('dailySummary.loading')} />
  }

  const summary = visibleData?.summary

  // FR-015 / FR-024: the follow-up list carries the newest 100 items per kind
  // with the same scope and filter as the provider totals. The truncation flag
  // comes from the server metadata; the uncapped count is the fallback.
  const pendingTotal = (visibleData?.depositProviderPending ?? []).reduce((total, row) => total + row.count, 0)
  const reviewTotal = (visibleData?.depositProviderReviews ?? []).reduce((total, row) => total + row.count, 0)
  const pendingItems = visibleData?.depositProviderItems?.filter(row => row.kind === 'pending') ?? []
  const reviewItems = visibleData?.depositProviderItems?.filter(row => row.kind === 'review') ?? []
  const pendingTruncated =
    visibleData?.depositProviderItemMeta?.pending.truncated ?? (pendingTotal > pendingItems.length)
  const reviewTruncated =
    visibleData?.depositProviderItemMeta?.review.truncated ?? (reviewTotal > reviewItems.length)

  // The amounts are decimal text, so a comparison against zero goes through the
  // money module instead of a float comparison.
  const totalVariance = summary?.totalVariance ?? '0'
  const totalVarianceIsZero = isZeroMoney(totalVariance, currency)
  const totalVarianceIsPositive = compareMoney(totalVariance, '0', currency) > 0

  return (
    <ListPageLayout
      module={tNav('labels.selling')}
      moduleHref="/selling"
      title={t('dailySummary.title')}
      onRefresh={fetchSummary}
    >
      {/* Date Picker & Print */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <div className="flex flex-wrap items-center gap-3">
          <CalendarDays size={18} className="text-pp-fg-muted" />
          <label htmlFor="daily-summary-date" className="sr-only">
            {t('dailySummary.dateLabel')}
          </label>
          <Input
            id="daily-summary-date"
            type="date"
            size="sm"
            value={selectedDate}
            onChange={handleDateChange}
            aria-label={t('dailySummary.dateLabel')}
            className="h-auto py-1.5 xl:h-8"
          />
        </div>
        {/* The print waits for the summary of the day in the picker: the
            numbers it prints are never the ones of another day. */}
        <Button
          type="button"
          onClick={() => window.print()}
          disabled={visibleData === null}
          className="flex items-center gap-2 min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm border rounded hover:bg-pp-surface-2 disabled:opacity-50 disabled:cursor-not-allowed print:hidden"
        >
          <Printer size={14} aria-hidden="true" /> {t('dailySummary.printSummary')}
        </Button>
      </div>

      <div>
        {/* A failed read of the day of the picker keeps the numbers that
            succeeded for that day, and says that the read failed. A read that
            failed leaves no numbers under the ones of another selection: the
            section of the shifts says so on its own (review round 2, P2-9). */}
        {failed && visibleData && (
          <div
            role="alert"
            className="mb-4 flex items-center gap-2 rounded border border-pp-danger bg-pp-danger-soft px-3 py-2 text-sm text-pp-danger"
          >
            <AlertTriangle size={16} className="shrink-0" />
            {t('dailySummary.loadFailed')}
          </div>
        )}

        {visibleData && <SentItemVoids data={visibleData} currency={currency} symbol="code"/>}
        <LateSales entries={visibleData?.lateSales}/>
        {!!(visibleData?.depositMovements?.length || visibleData?.depositRefundsDue?.length ||
            visibleData?.depositProviderReviews?.length || visibleData?.depositProviderPending?.length ||
            visibleData?.depositProviderItems?.length || visibleData?.depositProviderReceipts?.length ||
            visibleData?.depositReceipts?.length || visibleData?.depositRefunds?.length ||
            visibleData?.depositNetByMethod?.length || visibleData?.depositNetTotals?.length) &&
          <section className="grid gap-2 rounded border border-pp-border p-4 min-w-0 wrap-anywhere">
            <h2 className="font-semibold">{depositText('authority.movements')}</h2>
            {visibleData?.depositReceipts?.filter(row => row.method === 'online').map(row => <p key={`${row.method ?? ''}|${row.currency}`}>
              {depositText('depositLink.gross', { amount: displayMoney(row.amount ?? '0', row.currency,
                { symbol: 'code', locale: moneyLocale }) })}
            </p>)}
            {visibleData?.depositProviderReceipts?.length ? (
              <ul className="ms-4 grid gap-1 text-sm text-pp-fg-muted">
                {visibleData.depositProviderReceipts.map(row => (
                  <li key={`${row.branchId ?? ''}|${row.provider}|${row.currency}`} className="flex flex-wrap gap-x-2">
                    <bdi>{row.branch ?? depositText('authority.unavailable')}</bdi>
                    <bdi>{row.provider}</bdi>
                    <bdi>{displayMoney(row.amount ?? '0', row.currency, { symbol: 'code', locale: moneyLocale })}</bdi>
                  </li>
                ))}
              </ul>
            ) : null}
            {visibleData?.depositReceipts?.filter(row => row.method !== 'online').map(row => <p key={`${row.method ?? ''}|${row.currency}`}>
              {depositText('depositLink.receipts', { amount: displayMoney(row.amount ?? '0', row.currency,
                { symbol: 'code', locale: moneyLocale }) })}{row.method && ` · ${methodLabel(row.method)}`}
            </p>)}
            {visibleData?.depositRefunds?.map(row => <p key={`${row.method ?? ''}|${row.currency}`}>
              {depositText('depositLink.payouts', { amount: displayMoney(row.amount ?? '0', row.currency,
                { symbol: 'code', locale: moneyLocale }) })}{row.method && ` · ${methodLabel(row.method)}`}
            </p>)}
            {visibleData?.depositNetByMethod?.map(row => <p key={`${row.method ?? ''}|${row.currency}`}>
              {depositText('depositLink.netByMethod', { amount: displayMoney(row.amount, row.currency,
                { symbol: 'code', locale: moneyLocale }) })}{row.method && ` · ${methodLabel(row.method)}`}
            </p>)}
            {visibleData?.depositNetTotals?.map(row => <p key={row.currency}>
              {depositText('depositLink.netTotal', { amount: displayMoney(row.amount, row.currency,
                { symbol: 'code', locale: moneyLocale }) })}
            </p>)}
            {visibleData?.depositProviderReviews?.map(row => <p key={`${row.branchId ?? ''}|${row.provider}`}>
              {row.branch && `${row.branch} · `}{row.provider} · {depositText('depositLink.reviewCount', { count: row.count })}
            </p>)}
            {visibleData?.depositProviderPending?.map(row => <p key={`${row.branchId ?? ''}|${row.provider}`}>
              {row.branch && `${row.branch} · `}{row.provider} · {depositText('depositLink.pendingCount', { count: row.count })}
            </p>)}
            {visibleData?.depositRefundsDue?.map(row => <p key={`${row.branchId ?? ''}|${row.currency}`}>
              {row.branch && `${row.branch} · `}{depositText('refund.amount', { amount: displayMoney(row.amount ?? '0',
                row.currency, { locale: moneyLocale }), currency: row.currency })}
            </p>)}
            {visibleData?.depositMovements?.map(row => <div key={row.id} className="flex flex-wrap gap-x-4 gap-y-1">
              <time dateTime={row.occurredAt}>{formatting.formatDateTime(row.occurredAt)}</time>
              <span>{depositText(row.kind === 'refund' ? 'authority.refund'
                : row.kind === 'apply' ? 'authority.applied'
                : row.kind === 'unapply' ? 'authority.unapplied'
                : row.kind === 'credit' ? 'authority.credited'
                : 'deposit.collected')}</span>
              <span>{displayMoney(row.amount, row.currency, { symbol: 'code', locale: moneyLocale })}</span>
              {row.method && <span>{methodLabel(row.method)}</span>}
              {row.collectedBy && <span>{depositText('authority.collected', { branch: row.collectedBy })}</span>}
              {row.earnedBy && <span>{depositText('authority.earned', { branch: row.earnedBy })}</span>}
              {row.reference && <bdi>{row.reference}</bdi>}
            </div>)}
            {pendingItems.length > 0 && (
              <div className="grid gap-1">
                <h3 className="font-medium">{depositText('depositLink.pendingItems')}</h3>
                {pendingTruncated && (
                  <p className="text-sm text-pp-fg-muted">{depositText('depositLink.limited')}</p>
                )}
                <ul className="ms-4 grid gap-1 text-sm text-pp-fg-muted">
                  {pendingItems.map((row, index) => (
                    <li key={`pending|${row.branchId ?? ''}|${row.provider}|${row.occurredAt}|${row.reference ?? ''}|${index}`} className="flex flex-wrap gap-x-2">
                      <time dateTime={row.occurredAt}>{formatting.formatDateTime(row.occurredAt)}</time>
                      <bdi>{row.branch ?? depositText('authority.unavailable')}</bdi>
                      <bdi>{row.provider}</bdi>
                      {row.reference && <bdi>{row.reference}</bdi>}
                      <bdi>{displayMoney(row.amount ?? '0', row.currency, { symbol: 'code', locale: moneyLocale })}</bdi>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {reviewItems.length > 0 && (
              <div className="grid gap-1">
                <h3 className="font-medium">{depositText('depositLink.reviewItems')}</h3>
                {reviewTruncated && (
                  <p className="text-sm text-pp-fg-muted">{depositText('depositLink.limited')}</p>
                )}
                <ul className="ms-4 grid gap-1 text-sm text-pp-fg-muted">
                  {reviewItems.map((row, index) => (
                    <li key={`review|${row.branchId ?? ''}|${row.provider}|${row.occurredAt}|${row.reference ?? ''}|${index}`} className="flex flex-wrap gap-x-2">
                      <time dateTime={row.occurredAt}>{formatting.formatDateTime(row.occurredAt)}</time>
                      <bdi>{row.branch ?? depositText('authority.unavailable')}</bdi>
                      <bdi>{row.provider}</bdi>
                      {row.reference && <bdi>{row.reference}</bdi>}
                      <bdi>{displayMoney(row.amount ?? '0', row.currency, { symbol: 'code', locale: moneyLocale })}</bdi>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>}
        {/* Summary Cards */}
        {summary && (
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-6">
            <div className="bg-pp-surface border rounded p-4">
              <div className="flex items-center gap-2 text-sm text-pp-fg-muted mb-1">
                <DollarSign size={14} /> {t('dailySummary.totalSales')}
              </div>
              <p className="text-xl font-bold text-pp-fg">
                {displayMoney(summary.totalSales, currency, { symbol: 'code', locale: moneyLocale })}
              </p>
            </div>
            <div className="bg-pp-surface border rounded p-4">
              <div className="flex items-center gap-2 text-sm text-pp-fg-muted mb-1">
                <TrendingDown size={14} /> {t('dailySummary.returns')}
              </div>
              <p className="text-xl font-bold text-pp-danger">
                {displayMoney(summary.totalReturns, currency, { symbol: 'code', locale: moneyLocale })}
              </p>
            </div>
            <div className="bg-pp-surface border rounded p-4">
              <div className="flex items-center gap-2 text-sm text-pp-fg-muted mb-1">
                <TrendingUp size={14} /> {t('dailySummary.netSales')}
              </div>
              <p className="text-xl font-bold text-pp-success">
                {displayMoney(summary.netSales, currency, { symbol: 'code', locale: moneyLocale })}
                {summary.serviceNet !== undefined && (
                  <span className="block text-sm font-normal">
                    {t('dailySummary.netServiceCharge')} <bdi>{displayMoney(summary.serviceNet, currency, { symbol: 'code', locale: moneyLocale })}</bdi>
                  </span>
                )}
                {summary.serviceGross !== undefined && (
                  <span className="block text-sm font-normal">
                    {t('dailySummary.serviceGross')} <bdi>{displayMoney(summary.serviceGross, currency, { symbol: 'code', locale: moneyLocale })}</bdi>
                    {' · '}
                    {t('dailySummary.serviceReversed')} <bdi>{displayMoney(summary.serviceReversed ?? '0', currency, { symbol: 'code', locale: moneyLocale })}</bdi>
                  </span>
                )}
                {summary.deliveryFees !== undefined && (
                  <span className="block text-sm font-normal">
                    {t('dailySummary.netDeliveryFees')} <bdi>{displayMoney(summary.deliveryFees, currency, { symbol: 'code', locale: moneyLocale })}</bdi>
                  </span>
                )}
              </p>
            </div>
            <div className="bg-pp-surface border rounded p-4">
              <div className="flex items-center gap-2 text-sm text-pp-fg-muted mb-1">
                <Receipt size={14} /> {t('dailySummary.transactions')}
              </div>
              <p className="text-xl font-bold text-pp-fg">
                {summary.totalTransactions}
              </p>
            </div>
            <div className="bg-pp-surface border rounded p-4">
              <div className="flex items-center gap-2 text-sm text-pp-fg-muted mb-1">
                <AlertTriangle size={14} /> {t('dailySummary.variance')}
              </div>
              <p className={`text-xl font-bold ${
                totalVarianceIsZero ? 'text-pp-fg' :
                totalVarianceIsPositive ? 'text-pp-success' : 'text-pp-danger'
              }`}>
                {compareMoney(totalVariance, '0', currency) >= 0 ? '+' : ''}{displayMoney(totalVariance, currency, { symbol: 'code', locale: moneyLocale })}
              </p>
            </div>
          </div>
        )}

        {/* Payment Method Breakdown */}
        {visibleData && visibleData.paymentMethodBreakdown.length > 0 && (
          <div className="bg-pp-surface border rounded mb-6">
            <div className="p-4 border-b">
              <h3 className="font-semibold text-pp-fg">{t('dailySummary.reconciliation')}</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full whitespace-nowrap text-[12px] sm:text-sm">
                <thead className="text-[11px] sm:text-sm">
                  <tr className="border-b bg-pp-surface-2">
                    <th className="text-start p-3 font-medium text-pp-fg-soft">{t('dailySummary.method')}</th>
                    <th className="text-end p-3 font-medium text-pp-fg-soft">{t('dailySummary.opening')}</th>
                    <th className="text-end p-3 font-medium text-pp-fg-soft">{t('dailySummary.expected')}</th>
                    <th className="text-end p-3 font-medium text-pp-fg-soft">{t('dailySummary.actual')}</th>
                    <th className="text-end p-3 font-medium text-pp-fg-soft">{t('dailySummary.variance')}</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleData.paymentMethodBreakdown.map(pm => (
                    <tr key={pm.paymentMethod} className="border-b last:border-0">
                      <td className="p-3 font-medium text-pp-fg">
                        {methodLabel(pm.paymentMethod)}
                      </td>
                      <td className="p-3 text-end text-pp-fg-soft">
                        {displayMoney(pm.openingAmount, currency, { symbol: 'code', locale: moneyLocale })}
                      </td>
                      <td className="p-3 text-end text-pp-fg-soft">
                        {displayMoney(pm.expectedAmount, currency, { symbol: 'code', locale: moneyLocale })}
                      </td>
                      <td className="p-3 text-end text-pp-fg font-medium">
                        {displayMoney(pm.actualAmount, currency, { symbol: 'code', locale: moneyLocale })}
                      </td>
                      <td className={`p-3 text-end font-medium ${
                        isZeroMoney(pm.variance, currency) ? 'text-pp-fg-soft' :
                        compareMoney(pm.variance, '0', currency) > 0 ? 'text-pp-success' : 'text-pp-danger'
                      }`}>
                        {compareMoney(pm.variance, '0', currency) >= 0 ? '+' : ''}{displayMoney(pm.variance, currency, { symbol: 'code', locale: moneyLocale })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Individual Shifts */}
        <div className="bg-pp-surface border rounded">
          <div className="p-4 border-b">
            <h3 className="font-semibold text-pp-fg">
              {t('dailySummary.shifts', { countText: String(visibleData?.totalShifts || 0) })}
            </h3>
          </div>

          {!visibleData ? (
            failed ? (
              <div
                role="alert"
                className="p-8 text-center flex flex-col items-center gap-2 text-pp-danger"
              >
                {/* The read of this day failed: the screen says so, and it
                    never shows the figures of another day. */}
                <AlertTriangle size={20} className="shrink-0" />
                {t('dailySummary.loadFailed')}
              </div>
            ) : (
              <div className="p-8 text-center text-pp-fg-muted">
                {t('dailySummary.loading')}
              </div>
            )
          ) : visibleData.shifts.length === 0 ? (
            <div className="p-8 text-center text-pp-fg-muted">
              {t('dailySummary.noClosedShifts')}
            </div>
          ) : (
            <div className="divide-y">
              {visibleData.shifts.map(shift => {
                const isExpanded = expandedShifts.has(shift.id)
                // The variance of the shift is the exact sum of its payment methods.
                const shiftVariance = sumMoney(
                  shift.reconciliation.map((r) => r.variance),
                  currency
                )

                return (
                  <div key={shift.id}>
                    <Button
                      type="button"
                      onClick={() => toggleShift(shift.id)}
                      aria-expanded={isExpanded}
                      className="w-full flex items-center justify-between p-4 text-start hover:bg-pp-surface-2 transition-colors min-h-[44px] xl:min-h-0"
                    >
                      <div className="flex items-center gap-4">
                        {isExpanded ? <ChevronDown size={16} className="text-pp-fg-muted" aria-hidden="true" /> : <ChevronRight size={16} className="text-pp-fg-muted rtl:-scale-x-100" aria-hidden="true" />}
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-pp-fg">{shift.entryNumber}</span>
                            <span className={`px-2 py-0.5 text-xs rounded-full ${
                              shift.status === 'submitted' ? 'bg-pp-success-soft text-pp-success' :
                              shift.status === 'draft' ? 'bg-pp-warning-soft text-pp-warning' :
                              'bg-pp-surface-2 text-pp-fg-soft'
                            }`}>
                              {statusLabel(shift.status)}
                            </span>
                          </div>
                          <div className="text-xs text-pp-fg-muted mt-0.5">
                            {shift.user?.name || t('dailySummary.unknown')} {shift.posProfile ? `- ${shift.posProfile.name}` : ''}
                            <span className="mx-2">|</span>
                            {formatTime(shift.openingTime)} - {formatTime(shift.closingTime)}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-6 text-sm">
                        <div className="text-end">
                          <div className="text-pp-fg-muted text-xs">{t('dailySummary.netSales')}</div>
                          <div className="font-medium text-pp-fg">{displayMoney(shift.netSales, currency, { symbol: 'code', locale: moneyLocale })}</div>
                        </div>
                        <div className="text-end">
                          <div className="text-pp-fg-muted text-xs">{t('dailySummary.txns')}</div>
                          <div className="font-medium text-pp-fg">{shift.totalTransactions}</div>
                        </div>
                        <div className="text-end">
                          <div className="text-pp-fg-muted text-xs">{t('dailySummary.variance')}</div>
                          <div className={`font-medium ${
                            isZeroMoney(shiftVariance, currency) ? 'text-pp-fg-soft' :
                            compareMoney(shiftVariance, '0', currency) > 0 ? 'text-pp-success' : 'text-pp-danger'
                          }`}>
                            {compareMoney(shiftVariance, '0', currency) >= 0 ? '+' : ''}{displayMoney(shiftVariance, currency, { symbol: 'code', locale: moneyLocale })}
                          </div>
                        </div>
                      </div>
                    </Button>

                    {/* Expanded reconciliation */}
                    {isExpanded && shift.reconciliation.length > 0 && (
                      <div className="px-4 pb-4 ps-12">
                        {/* The table keeps every column and the box scrolls
                            sideways on a phone: the table never turns into
                            cards. */}
                        <div
                          className="overflow-x-auto"
                          data-testid="shift-reconciliation-scroll"
                        >
                          <table className="w-full whitespace-nowrap text-[12px] sm:text-sm">
                            <thead className="text-[11px] sm:text-sm">
                              <tr className="text-pp-fg-muted border-b">
                                <th className="text-start py-2 font-medium">{t('dailySummary.method')}</th>
                                <th className="text-end py-2 font-medium">{t('dailySummary.opening')}</th>
                                <th className="text-end py-2 font-medium">{t('dailySummary.expected')}</th>
                                <th className="text-end py-2 font-medium">{t('dailySummary.actual')}</th>
                                <th className="text-end py-2 font-medium">{t('dailySummary.variance')}</th>
                              </tr>
                            </thead>
                            <tbody>
                              {shift.reconciliation.map((rec, idx) => (
                                <tr key={idx} className="border-b last:border-0">
                                  <td className="py-2 text-pp-fg">
                                    {methodLabel(rec.paymentMethod)}
                                  </td>
                                  <td className="py-2 text-end text-pp-fg-muted">{displayMoney(rec.openingAmount, currency, { symbol: 'code', locale: moneyLocale })}</td>
                                  <td className="py-2 text-end text-pp-fg-muted">{displayMoney(rec.expectedAmount, currency, { symbol: 'code', locale: moneyLocale })}</td>
                                  <td className="py-2 text-end text-pp-fg">{displayMoney(rec.actualAmount, currency, { symbol: 'code', locale: moneyLocale })}</td>
                                  <td className={`py-2 text-end font-medium ${
                                    isZeroMoney(rec.variance, currency) ? 'text-pp-fg-muted' :
                                    compareMoney(rec.variance, '0', currency) > 0 ? 'text-pp-success' : 'text-pp-danger'
                                  }`}>
                                    {compareMoney(rec.variance, '0', currency) >= 0 ? '+' : ''}{displayMoney(rec.variance, currency, { symbol: 'code', locale: moneyLocale })}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </ListPageLayout>
  )
}
