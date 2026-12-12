'use client'

import { useState, useCallback, useEffect, useRef } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { compareMoney, isZeroMoney, sumMoney } from '@/lib/money'
import { CalendarDays, TrendingUp, TrendingDown, DollarSign, Receipt, AlertTriangle, Printer, ChevronDown, ChevronRight } from 'lucide-react'
import { useRealtimeData, useCurrency } from '@/hooks'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useSelectedBranch } from '@/hooks/useSelectedBranch'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Input } from '@/components/ui/input'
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

interface DailySummaryData {
  date: string
  totalShifts: number
  summary: {
    totalSales: string
    totalReturns: string
    netSales: string
    totalTransactions: number
    totalVariance: string
  }
  paymentMethodBreakdown: ReconciliationItem[]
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
] as const

/** The statuses of a closed shift; the summary knows these three. */
const DAILY_SHIFT_STATUSES = ['draft', 'submitted', 'cancelled'] as const

export default function DailySummaryPage() {
  const { currency } = useCurrency()
  // The branch the reports are read of (station 1.8): the choice of the
  // header, remembered for the user.
  const company = useCompanyOptional()
  const { branchId } = useSelectedBranch(company?.tenantId)

  const t = useTranslations('posCheckout')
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
  const [selectedDate, setSelectedDate] = useState(() => {
    const today = new Date()
    return today.toISOString().split('T')[0]
  })
  const [data, setData] = useState<DailySummaryData | null>(null)
  // The day and the branch the numbers on the screen belong to. The print
  // waits for them: a summary of another day is never printed under the day
  // of the picker.
  const [loadedKey, setLoadedKey] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [expandedShifts, setExpandedShifts] = useState<Set<string>>(new Set())

  // The number of the last read of the summary. A read that lost the race is
  // dropped: its answer never reaches the screen.
  const requestIdRef = useRef(0)
  // The day the cashier chose, known before the read of that day starts, so
  // the answer of the day before never reaches the screen either.
  const chosenDateRef = useRef(selectedDate)

  const fetchSummary = useCallback(async () => {
    const requestDate = selectedDate
    const requestKey = `${requestDate}|${branchId ?? ''}`
    const requestId = ++requestIdRef.current
    try {
      const params = new URLSearchParams({ date: requestDate })
      if (branchId) params.set('branchId', branchId)
      const res = await fetch(`/api/pos-daily-summary?${params}`)
      if (res.ok) {
        const json = await res.json()
        // A late answer belongs to a day the cashier already left: it is
        // dropped, and the numbers on the screen stay the ones of the day in
        // the picker.
        if (requestId !== requestIdRef.current) return
        if (requestDate !== chosenDateRef.current) return
        setData(json)
        setLoadedKey(requestKey)
      }
    } catch (error) {
      console.error('Error fetching daily summary:', error)
    } finally {
      if (requestId === requestIdRef.current) setLoading(false)
    }
  }, [selectedDate, branchId])

  useRealtimeData(fetchSummary, { entityType: ['pos-shift', 'pos-closing'] })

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

  function formatTime(dateStr: string) {
    return new Date(dateStr).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  }

  function handleDateChange(e: React.ChangeEvent<HTMLInputElement>) {
    // The day of the picker is known right away: the answer of the day
    // before is dropped even when it arrives now.
    chosenDateRef.current = e.target.value
    setSelectedDate(e.target.value)
    setLoading(true)
  }

  // The summary is read again when the date changes: the numbers on the
  // screen belong to the day the cashier chose, never to the day before.
  const selectedDateRef = useRef(selectedDate)
  useEffect(() => {
    if (selectedDateRef.current === selectedDate) return
    selectedDateRef.current = selectedDate
    chosenDateRef.current = selectedDate
    void fetchSummary()
  }, [selectedDate, fetchSummary])

  if (loading && !data) {
    return <PageLoading text={t('dailySummary.loading')} />
  }

  const summary = data?.summary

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
        <button
          onClick={() => window.print()}
          disabled={loading || loadedKey !== `${selectedDate}|${branchId ?? ''}`}
          className="flex items-center gap-2 min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm border rounded hover:bg-pp-surface-2 disabled:opacity-50 disabled:cursor-not-allowed print:hidden"
        >
          <Printer size={14} /> {t('dailySummary.printSummary')}
        </button>
      </div>

      <div>
        {/* Summary Cards */}
        {summary && (
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-6">
            <div className="bg-pp-surface border rounded p-4">
              <div className="flex items-center gap-2 text-sm text-pp-fg-muted mb-1">
                <DollarSign size={14} /> {t('dailySummary.totalSales')}
              </div>
              <p className="text-xl font-bold text-pp-fg">
                {displayMoney(summary.totalSales, currency, { symbol: 'code' })}
              </p>
            </div>
            <div className="bg-pp-surface border rounded p-4">
              <div className="flex items-center gap-2 text-sm text-pp-fg-muted mb-1">
                <TrendingDown size={14} /> {t('dailySummary.returns')}
              </div>
              <p className="text-xl font-bold text-pp-danger">
                {displayMoney(summary.totalReturns, currency, { symbol: 'code' })}
              </p>
            </div>
            <div className="bg-pp-surface border rounded p-4">
              <div className="flex items-center gap-2 text-sm text-pp-fg-muted mb-1">
                <TrendingUp size={14} /> {t('dailySummary.netSales')}
              </div>
              <p className="text-xl font-bold text-pp-success">
                {displayMoney(summary.netSales, currency, { symbol: 'code' })}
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
                {compareMoney(totalVariance, '0', currency) >= 0 ? '+' : ''}{displayMoney(totalVariance, currency, { symbol: 'code' })}
              </p>
            </div>
          </div>
        )}

        {/* Payment Method Breakdown */}
        {data && data.paymentMethodBreakdown.length > 0 && (
          <div className="bg-pp-surface border rounded mb-6">
            <div className="p-4 border-b">
              <h3 className="font-semibold text-pp-fg">{t('dailySummary.reconciliation')}</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-pp-surface-2">
                    <th className="text-start p-3 font-medium text-pp-fg-soft">{t('dailySummary.method')}</th>
                    <th className="text-end p-3 font-medium text-pp-fg-soft">{t('dailySummary.opening')}</th>
                    <th className="text-end p-3 font-medium text-pp-fg-soft">{t('dailySummary.expected')}</th>
                    <th className="text-end p-3 font-medium text-pp-fg-soft">{t('dailySummary.actual')}</th>
                    <th className="text-end p-3 font-medium text-pp-fg-soft">{t('dailySummary.variance')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.paymentMethodBreakdown.map(pm => (
                    <tr key={pm.paymentMethod} className="border-b last:border-0">
                      <td className="p-3 font-medium text-pp-fg">
                        {methodLabel(pm.paymentMethod)}
                      </td>
                      <td className="p-3 text-end text-pp-fg-soft">
                        {displayMoney(pm.openingAmount, currency, { symbol: 'code' })}
                      </td>
                      <td className="p-3 text-end text-pp-fg-soft">
                        {displayMoney(pm.expectedAmount, currency, { symbol: 'code' })}
                      </td>
                      <td className="p-3 text-end text-pp-fg font-medium">
                        {displayMoney(pm.actualAmount, currency, { symbol: 'code' })}
                      </td>
                      <td className={`p-3 text-end font-medium ${
                        isZeroMoney(pm.variance, currency) ? 'text-pp-fg-soft' :
                        compareMoney(pm.variance, '0', currency) > 0 ? 'text-pp-success' : 'text-pp-danger'
                      }`}>
                        {compareMoney(pm.variance, '0', currency) >= 0 ? '+' : ''}{displayMoney(pm.variance, currency, { symbol: 'code' })}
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
              {t('dailySummary.shifts', { countText: String(data?.totalShifts || 0) })}
            </h3>
          </div>

          {(!data || data.shifts.length === 0) ? (
            <div className="p-8 text-center text-pp-fg-muted">
              {t('dailySummary.noClosedShifts')}
            </div>
          ) : (
            <div className="divide-y">
              {data.shifts.map(shift => {
                const isExpanded = expandedShifts.has(shift.id)
                // The variance of the shift is the exact sum of its payment methods.
                const shiftVariance = sumMoney(
                  shift.reconciliation.map((r) => r.variance),
                  currency
                )

                return (
                  <div key={shift.id}>
                    <button
                      onClick={() => toggleShift(shift.id)}
                      className="w-full flex items-center justify-between p-4 text-start hover:bg-pp-surface-2 transition-colors"
                    >
                      <div className="flex items-center gap-4">
                        {isExpanded ? <ChevronDown size={16} className="text-pp-fg-muted" /> : <ChevronRight size={16} className="text-pp-fg-muted rtl:-scale-x-100" aria-hidden="true" />}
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
                          <div className="font-medium text-pp-fg">{displayMoney(shift.netSales, currency, { symbol: 'code' })}</div>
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
                            {compareMoney(shiftVariance, '0', currency) >= 0 ? '+' : ''}{displayMoney(shiftVariance, currency, { symbol: 'code' })}
                          </div>
                        </div>
                      </div>
                    </button>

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
                          <table className="w-full text-xs sm:text-sm">
                            <thead>
                              <tr className="text-xs text-pp-fg-muted border-b">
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
                                  <td className="py-2 text-end text-pp-fg-muted">{displayMoney(rec.openingAmount, currency, { symbol: 'code' })}</td>
                                  <td className="py-2 text-end text-pp-fg-muted">{displayMoney(rec.expectedAmount, currency, { symbol: 'code' })}</td>
                                  <td className="py-2 text-end text-pp-fg">{displayMoney(rec.actualAmount, currency, { symbol: 'code' })}</td>
                                  <td className={`py-2 text-end font-medium ${
                                    isZeroMoney(rec.variance, currency) ? 'text-pp-fg-muted' :
                                    compareMoney(rec.variance, '0', currency) > 0 ? 'text-pp-success' : 'text-pp-danger'
                                  }`}>
                                    {compareMoney(rec.variance, '0', currency) >= 0 ? '+' : ''}{displayMoney(rec.variance, currency, { symbol: 'code' })}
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
