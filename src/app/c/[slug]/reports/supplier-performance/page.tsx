'use client'

import { useState, useEffect } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import Link from 'next/link'
import { Home, ChevronRight, Loader2, TrendingUp } from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface SupplierPerformance {
  id: string
  name: string
  totalOrders: number
  totalOrderValue: string
  totalInvoices: number
  totalPurchased: string
  outstandingBalance: string
}

export default function SupplierPerformancePage() {
  const { tenantSlug, currency } = useCompany()
  const [loading, setLoading] = useState(true)
  const [data, setData] = useState<SupplierPerformance[]>([])
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')

  useEffect(() => {
    fetchData()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromDate, toDate])

  async function fetchData() {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (fromDate) params.set('from', fromDate)
      if (toDate) params.set('to', toDate)
      const res = await fetch(`/api/reports/supplier-performance?${params}`)
      if (res.ok) {
        const result = await res.json()
        setData(result)
      }
    } catch {
      // Failed to load
    } finally {
      setLoading(false)
    }
  }

  const totalOrderValue = data.reduce((sum, s) => sum + (parseFloat(s.totalOrderValue) || 0), 0)
  const totalPurchased = data.reduce((sum, s) => sum + (parseFloat(s.totalPurchased) || 0), 0)
  const totalOutstanding = data.reduce((sum, s) => sum + (parseFloat(s.outstandingBalance) || 0), 0)

  return (
    <div className="space-y-4">
      {/* Breadcrumb */}
      <div className="flex flex-wrap items-center gap-2 text-sm text-pp-fg-muted">
        <Link
          href={`/c/${tenantSlug}/dashboard`}
          aria-label="Dashboard"
          className="hover:text-pp-fg inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0"
        >
          <Home className="h-4 w-4" />
        </Link>
        <ChevronRight className="h-3 w-3 rtl:-scale-x-100" />
        <span className="text-pp-fg font-medium">Supplier Performance</span>
      </div>

      <div>
        <h1 className="text-2xl font-bold text-pp-fg">Supplier Performance</h1>
        <p className="text-sm text-pp-fg-muted mt-1">Overview of supplier activity and metrics</p>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3 items-end">
        <div className="w-full sm:w-auto">
          <label className="text-xs text-pp-fg-muted">From</label>
          <Input
            type="date"
            value={fromDate}
            onChange={e => setFromDate(e.target.value)}
            className="mt-1 w-full sm:w-auto h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
          />
        </div>
        <div className="w-full sm:w-auto">
          <label className="text-xs text-pp-fg-muted">To</label>
          <Input
            type="date"
            value={toDate}
            onChange={e => setToDate(e.target.value)}
            className="mt-1 w-full sm:w-auto h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
          />
        </div>
        {(fromDate || toDate) && (
          <Button
            type="button"
            variant="ghost"
            onClick={() => { setFromDate(''); setToDate('') }}
            className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 text-pp-fg-muted hover:bg-pp-surface-2 hover:text-pp-fg dark:hover:bg-pp-surface-2 dark:hover:text-pp-fg"
          >
            Clear
          </Button>
        )}
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="bg-pp-surface rounded border border-pp-border p-4">
          <p className="text-xs text-pp-fg-muted">Active Suppliers</p>
          <p className="text-2xl font-bold text-pp-fg mt-1">{data.length}</p>
        </div>
        <div className="bg-pp-surface rounded border border-pp-border p-4">
          <p className="text-xs text-pp-fg-muted">Total Order Value</p>
          <p className="text-2xl font-bold text-pp-fg mt-1">{displayMoney(totalOrderValue, currency, { symbol: true })}</p>
        </div>
        <div className="bg-pp-surface rounded border border-pp-border p-4">
          <p className="text-xs text-pp-fg-muted">Total Purchased</p>
          <p className="text-2xl font-bold text-pp-fg mt-1">{displayMoney(totalPurchased, currency, { symbol: true })}</p>
        </div>
        <div className="bg-pp-surface rounded border border-pp-border p-4">
          <p className="text-xs text-pp-fg-muted">Outstanding Balance</p>
          <p className="text-2xl font-bold text-pp-danger mt-1">{displayMoney(totalOutstanding, currency, { symbol: true })}</p>
        </div>
      </div>

      {/* Table */}
      <div className="bg-pp-surface rounded border border-pp-border">
        <div className="overflow-auto max-h-[70dvh]">
          <table className="w-full text-xs md:text-sm">
            <thead className="sticky top-0 z-10 bg-pp-surface-2">
              <tr className="border-b border-pp-border bg-pp-surface-2">
                <th className="text-start px-4 py-3 font-medium text-pp-fg-muted">Supplier</th>
                <th className="text-end px-4 py-3 font-medium text-pp-fg-muted">Orders</th>
                <th className="text-end px-4 py-3 font-medium text-pp-fg-muted">Order Value</th>
                <th className="text-end px-4 py-3 font-medium text-pp-fg-muted">Invoices</th>
                <th className="text-end px-4 py-3 font-medium text-pp-fg-muted">Purchased</th>
                <th className="text-end px-4 py-3 font-medium text-pp-fg-muted">Outstanding</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center text-pp-fg-muted">
                    <Loader2 className="h-5 w-5 animate-spin mx-auto mb-2" />
                    Loading...
                  </td>
                </tr>
              ) : data.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center text-pp-fg-muted">
                    <TrendingUp className="h-8 w-8 mx-auto mb-2 opacity-50" />
                    <p>No supplier activity found</p>
                  </td>
                </tr>
              ) : (
                data.map(s => (
                  <tr key={s.id} className="border-b border-pp-border hover:bg-pp-surface-2">
                    <td className="px-4 py-3 font-medium text-pp-fg">{s.name}</td>
                    <td className="px-4 py-3 text-end">{s.totalOrders}</td>
                    <td className="px-4 py-3 text-end">{displayMoney(parseFloat(s.totalOrderValue) || 0, currency, { symbol: true })}</td>
                    <td className="px-4 py-3 text-end">{s.totalInvoices}</td>
                    <td className="px-4 py-3 text-end">{displayMoney(parseFloat(s.totalPurchased) || 0, currency, { symbol: true })}</td>
                    <td className="px-4 py-3 text-end">
                      <span className={(parseFloat(s.outstandingBalance) || 0) > 0 ? 'text-pp-danger' : 'text-pp-success'}>
                        {displayMoney(parseFloat(s.outstandingBalance) || 0, currency, { symbol: true })}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
