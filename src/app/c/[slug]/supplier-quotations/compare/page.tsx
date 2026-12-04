'use client'

import { useState, useEffect } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Home, ChevronRight, Loader2 } from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'

interface QuotationHeader {
  id: string
  quotationNo: string
  supplierName: string | null
  status: string
  validUntil: string | null
  deliveryDays: number | null
  subtotal: string
  taxAmount: string
  total: string
}

interface ComparisonItem {
  itemName: string
  itemId: string | null
  bestPrice: string
  quotations: Record<string, {
    quotationId: string
    unitPrice: string
    quantity: string
    tax: string
    total: string
    deliveryDays: number | null
  }>
}

export default function QuotationComparePage() {
  const { tenantSlug, currency } = useCompany()
  const searchParams = useSearchParams()
  const ids = searchParams.get('ids') || ''
  const requisitionId = searchParams.get('requisitionId') || ''

  const [loading, setLoading] = useState(true)
  const [quotations, setQuotations] = useState<QuotationHeader[]>([])
  const [comparison, setComparison] = useState<ComparisonItem[]>([])

  useEffect(() => {
    async function fetchComparison() {
      setLoading(true)
      try {
        const params = new URLSearchParams()
        if (ids) params.set('ids', ids)
        if (requisitionId) params.set('requisitionId', requisitionId)

        const res = await fetch(`/api/supplier-quotations/compare?${params}`)
        if (!res.ok) throw new Error('Failed')
        const data = await res.json()
        setQuotations(data.quotations || [])
        setComparison(data.comparison || [])
      } catch {
        // Failed to load
      } finally {
        setLoading(false)
      }
    }
    if (ids || requisitionId) fetchComparison()
    else setLoading(false)
  }, [ids, requisitionId])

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
        <Link
          href={`/c/${tenantSlug}/supplier-quotations`}
          className="hover:text-pp-fg inline-flex items-center min-h-[44px] xl:min-h-0"
        >
          Supplier Quotations
        </Link>
        <ChevronRight className="h-3 w-3 rtl:-scale-x-100" />
        <span className="text-pp-fg font-medium">Compare</span>
      </div>

      <div>
        <h1 className="text-2xl font-bold text-pp-fg">Compare Quotations</h1>
        <p className="text-sm text-pp-fg-muted mt-1">
          Side-by-side comparison of {quotations.length} quotation{quotations.length !== 1 ? 's' : ''}
        </p>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="h-6 w-6 animate-spin text-pp-primary" />
        </div>
      ) : quotations.length === 0 ? (
        <div className="text-center py-20 text-pp-fg-muted">
          <p>No quotations to compare. Add quotation IDs to the URL.</p>
        </div>
      ) : (
        <>
          {/* Quotation headers */}
          <div className="bg-pp-surface rounded border border-pp-border overflow-auto max-h-[70dvh]">
            <table className="w-full text-xs md:text-sm">
              <thead className="sticky top-0 z-10 bg-pp-surface-2">
                <tr className="border-b border-pp-border bg-pp-surface-2">
                  <th className="text-start px-4 py-3 font-medium text-pp-fg-muted min-w-[200px]">Item</th>
                  {quotations.map(q => (
                    <th key={q.id} className="text-center px-4 py-3 font-medium text-pp-fg-muted min-w-[160px]">
                      <Link href={`/c/${tenantSlug}/supplier-quotations/${q.id}`} className="text-pp-primary hover:underline">
                        <bdi dir="ltr">{q.quotationNo}</bdi>
                      </Link>
                      <div className="text-xs font-normal mt-1">{q.supplierName}</div>
                      {q.deliveryDays && (
                        <div className="text-xs font-normal text-pp-fg-muted">{q.deliveryDays} days</div>
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {comparison.map((item, idx) => (
                  <tr key={idx} className="border-b border-pp-border">
                    <td className="px-4 py-3 font-medium text-pp-fg">{item.itemName}</td>
                    {quotations.map(q => {
                      const data = item.quotations[q.id]
                      if (!data) return <td key={q.id} className="px-4 py-3 text-center text-pp-fg-muted">-</td>

                      const isBest = data.unitPrice === item.bestPrice
                      return (
                        <td key={q.id} className="px-4 py-3 text-center">
                          <span className={`font-medium ${isBest ? 'text-pp-success' : 'text-pp-fg'}`}>
                            {displayMoney(parseFloat(data.unitPrice), currency, { symbol: true })}
                          </span>
                          <div className="text-xs text-pp-fg-muted">
                            x <bdi>{parseFloat(data.quantity)}</bdi> = {displayMoney(parseFloat(data.total), currency, { symbol: true })}
                          </div>
                          {isBest && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-pp-success-soft text-pp-success mt-1">
                              Best Price
                            </span>
                          )}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-pp-surface-2 border-t-2 border-pp-border">
                  <td className="px-4 py-3 font-medium text-pp-fg">Total</td>
                  {quotations.map(q => {
                    const totals = quotations.map(qq => parseFloat(qq.total))
                    const minTotal = Math.min(...totals)
                    const isBestTotal = parseFloat(q.total) === minTotal
                    return (
                      <td key={q.id} className="px-4 py-3 text-center">
                        <span className={`text-lg font-bold ${isBestTotal ? 'text-pp-success' : 'text-pp-fg'}`}>
                          {displayMoney(parseFloat(q.total), currency, { symbol: true })}
                        </span>
                        {isBestTotal && quotations.length > 1 && (
                          <div className="text-xs text-pp-success mt-1">Lowest Total</div>
                        )}
                      </td>
                    )
                  })}
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
