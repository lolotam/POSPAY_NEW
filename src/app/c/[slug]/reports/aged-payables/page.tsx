'use client'

import { useState, useEffect } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import Link from 'next/link'
import { Home, ChevronRight, Clock, Loader2 } from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/toast'

interface AgedPayableRow {
  supplierId: string
  supplierName: string
  current: number
  days30: number
  days60: number
  days90Plus: number
  total: number
}

interface AgedPayablesData {
  data: AgedPayableRow[]
  summary: {
    current: number
    days30: number
    days60: number
    days90Plus: number
    total: number
    supplierCount: number
  }
  asOfDate: string
}

export default function AgedPayablesPage() {
  const { tenantSlug, currency } = useCompany()
  const [asOfDate, setAsOfDate] = useState(new Date().toISOString().slice(0, 10))
  const [data, setData] = useState<AgedPayablesData | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleGenerate() {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (asOfDate) params.set('asOfDate', asOfDate)
      const res = await fetch(`/api/reports/aged-payables?${params}`)
      if (res.ok) {
        const result = await res.json()
        setData(result)
      } else {
        const err = await res.json()
        toast.error(err.error || 'Failed to generate report')
      }
    } catch {
      toast.error('Error generating report')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    handleGenerate()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <div className="space-y-4 p-4 max-w-7xl mx-auto">
      {/* Breadcrumb */}
      <div className="text-sm text-pp-fg-muted flex flex-wrap items-center gap-2">
        <Link
          href={`/c/${tenantSlug}/dashboard`}
          aria-label="Dashboard"
          className="hover:text-pp-primary inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0"
        >
          <Home size={14} />
        </Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <Link
          href={`/c/${tenantSlug}/buying`}
          className="hover:text-pp-primary inline-flex items-center min-h-[44px] xl:min-h-0"
        >
          Buying
        </Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <span>Aged Payables</span>
      </div>

      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-pp-warning-soft rounded">
            <Clock size={20} className="text-pp-warning" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-pp-fg">Aged Payables</h1>
            <p className="text-sm text-pp-fg-muted">Outstanding supplier balances by aging period</p>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-pp-surface rounded border border-pp-border p-4">
        <div className="flex flex-wrap items-end gap-4">
          <div className="w-full sm:w-auto">
            <label className="block text-xs font-medium text-pp-fg-muted uppercase mb-1">As of Date</label>
            <Input
              type="date"
              value={asOfDate}
              onChange={(e) => setAsOfDate(e.target.value)}
              className="w-full sm:w-auto h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
            />
          </div>
          <Button
            type="button"
            onClick={handleGenerate}
            disabled={loading}
            className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
          >
            {loading ? <Loader2 size={16} className="animate-spin" /> : null}
            Generate
          </Button>
        </div>
      </div>

      {/* Summary Cards */}
      {data && (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-3">
          <div className="bg-pp-surface rounded border border-pp-border p-3">
            <div className="text-xs text-pp-fg-muted uppercase">Current (0-30d)</div>
            <div className="text-lg font-bold text-pp-success mt-1">{displayMoney(data.summary.current, currency, { symbol: true })}</div>
          </div>
          <div className="bg-pp-surface rounded border border-pp-border p-3">
            <div className="text-xs text-pp-fg-muted uppercase">31-60 Days</div>
            <div className="text-lg font-bold text-pp-info mt-1">{displayMoney(data.summary.days30, currency, { symbol: true })}</div>
          </div>
          <div className="bg-pp-surface rounded border border-pp-border p-3">
            <div className="text-xs text-pp-fg-muted uppercase">61-90 Days</div>
            <div className="text-lg font-bold text-pp-warning mt-1">{displayMoney(data.summary.days60, currency, { symbol: true })}</div>
          </div>
          <div className="bg-pp-surface rounded border border-pp-border p-3">
            <div className="text-xs text-pp-fg-muted uppercase">Over 90 Days</div>
            <div className="text-lg font-bold text-pp-danger mt-1">{displayMoney(data.summary.days90Plus, currency, { symbol: true })}</div>
          </div>
          <div className="bg-pp-surface rounded border border-pp-border p-3">
            <div className="text-xs text-pp-fg-muted uppercase">Total Payables</div>
            <div className="text-lg font-bold text-pp-fg mt-1">{displayMoney(data.summary.total, currency, { symbol: true })}</div>
            <div className="text-xs text-pp-fg-muted mt-0.5">{data.summary.supplierCount} supplier{data.summary.supplierCount !== 1 ? 's' : ''}</div>
          </div>
        </div>
      )}

      {/* Table */}
      {data && (
        <div className="bg-pp-surface rounded border border-pp-border">
          <div className="overflow-x-auto">
            <table className="w-full text-xs md:text-sm">
              <thead>
                <tr className="border-b border-pp-border bg-pp-surface-2">
                  <th className="text-start px-4 py-3 text-xs font-medium text-pp-fg-muted uppercase">Supplier</th>
                  <th className="text-end px-4 py-3 text-xs font-medium text-pp-fg-muted uppercase">Current (0-30d)</th>
                  <th className="text-end px-4 py-3 text-xs font-medium text-pp-fg-muted uppercase">31-60 Days</th>
                  <th className="text-end px-4 py-3 text-xs font-medium text-pp-fg-muted uppercase">61-90 Days</th>
                  <th className="text-end px-4 py-3 text-xs font-medium text-pp-fg-muted uppercase">Over 90 Days</th>
                  <th className="text-end px-4 py-3 text-xs font-medium text-pp-fg-muted uppercase">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pp-border">
                {data.data.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-pp-fg-muted">
                      No outstanding payables
                    </td>
                  </tr>
                ) : (
                  <>
                    {data.data.map((row) => (
                      <tr key={row.supplierId} className="hover:bg-pp-surface-2">
                        <td className="px-4 py-3">
                          <Link
                            href={`/c/${tenantSlug}/suppliers`}
                            className="text-pp-primary hover:underline font-medium"
                          >
                            {row.supplierName}
                          </Link>
                        </td>
                        <td className="px-4 py-3 text-end text-pp-success">{row.current > 0 ? displayMoney(row.current, currency, { symbol: true }) : '-'}</td>
                        <td className="px-4 py-3 text-end text-pp-info">{row.days30 > 0 ? displayMoney(row.days30, currency, { symbol: true }) : '-'}</td>
                        <td className="px-4 py-3 text-end text-pp-warning">{row.days60 > 0 ? displayMoney(row.days60, currency, { symbol: true }) : '-'}</td>
                        <td className="px-4 py-3 text-end text-pp-danger">{row.days90Plus > 0 ? displayMoney(row.days90Plus, currency, { symbol: true }) : '-'}</td>
                        <td className="px-4 py-3 text-end font-bold text-pp-fg">{displayMoney(row.total, currency, { symbol: true })}</td>
                      </tr>
                    ))}
                    {/* Totals row */}
                    <tr className="bg-pp-surface-2 font-bold border-t-2 border-pp-border">
                      <td className="px-4 py-3 text-pp-fg">Total</td>
                      <td className="px-4 py-3 text-end text-pp-success">{displayMoney(data.summary.current, currency, { symbol: true })}</td>
                      <td className="px-4 py-3 text-end text-pp-info">{displayMoney(data.summary.days30, currency, { symbol: true })}</td>
                      <td className="px-4 py-3 text-end text-pp-warning">{displayMoney(data.summary.days60, currency, { symbol: true })}</td>
                      <td className="px-4 py-3 text-end text-pp-danger">{displayMoney(data.summary.days90Plus, currency, { symbol: true })}</td>
                      <td className="px-4 py-3 text-end text-pp-fg">{displayMoney(data.summary.total, currency, { symbol: true })}</td>
                    </tr>
                  </>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Loading state */}
      {loading && !data && (
        <div className="bg-pp-surface rounded border border-pp-border p-8 text-center">
          <Loader2 size={24} className="animate-spin mx-auto text-pp-fg-muted" />
          <p className="text-sm text-pp-fg-muted mt-2">Generating report...</p>
        </div>
      )}
    </div>
  )
}
