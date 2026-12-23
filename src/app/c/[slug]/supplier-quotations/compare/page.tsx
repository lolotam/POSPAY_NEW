'use client'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { compareMoney } from '@/lib/money'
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

interface ComparisonOffer {
  quotationId: string
  unitPrice: string
  quantity: string
  tax: string
  total: string
  baseCost: string
  unitCode?: string | null
  conversionFactor?: string | null
  baseQuantity?: string | null
}

interface ComparisonItem {
  itemName: string
  itemId: string | null
  bestPrice: string
  bestQuotationId?: string
  offers?: ComparisonOffer[]
  quotations: Record<string, {
    quotationId: string
    unitPrice: string
    quantity: string
    tax: string
    total: string
    deliveryDays: number | null
  }>
}

function QuotationComparePageInner() {
  const moneyLocale = useMoneyLocale()
  const t = useTranslations('purchasing')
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
          aria-label={t('common.dashboard')}
          className="hover:text-pp-fg inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0"
        >
          <Home className="h-4 w-4" />
        </Link>
        <ChevronRight className="h-3 w-3 rtl:-scale-x-100" />
        <Link
          href={`/c/${tenantSlug}/supplier-quotations`}
          className="hover:text-pp-fg inline-flex items-center min-h-[44px] xl:min-h-0"
        >
          {t('quotations.list.title')}
        </Link>
        <ChevronRight className="h-3 w-3 rtl:-scale-x-100" />
        <span className="text-pp-fg font-medium">{t('quotations.compare.compare')}</span>
      </div>

      <div>
        <h1 className="text-2xl font-bold text-pp-fg">{t('quotations.compare.title')}</h1>
        <p className="text-sm text-pp-fg-muted mt-1">
          {t('quotations.compare.summary', { count: quotations.length, countText: String(quotations.length) })}
        </p>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="h-6 w-6 animate-spin text-pp-primary" />
        </div>
      ) : quotations.length === 0 ? (
        <div className="text-center py-20 text-pp-fg-muted">
          <p>{t('quotations.compare.empty')}</p>
        </div>
      ) : (
        <>
          {/* Quotation headers */}
          <div className="bg-pp-surface rounded border border-pp-border overflow-auto max-h-[70dvh]">
            <table className="w-full text-[12px] md:text-sm">
              <thead className="sticky top-0 z-10 bg-pp-surface-2">
                <tr className="border-b border-pp-border bg-pp-surface-2">
                  <th className="text-start px-4 py-3 font-medium text-pp-fg-muted min-w-[200px] text-[11px] md:text-xs whitespace-nowrap">{t('quotations.compare.columnItem')}</th>
                  {quotations.map(q => (
                    <th key={q.id} className="text-center px-4 py-3 font-medium text-pp-fg-muted min-w-[160px] text-[11px] md:text-xs whitespace-nowrap">
                      <Link href={`/c/${tenantSlug}/supplier-quotations/${q.id}`} className="text-pp-primary hover:underline">
                        <bdi dir="ltr">{q.quotationNo}</bdi>
                      </Link>
                      <div className="text-xs font-normal mt-1">{q.supplierName}</div>
                      {q.deliveryDays && (
                        <div className="text-xs font-normal text-pp-fg-muted">{t('common.daysCount', { count: q.deliveryDays, countText: String(q.deliveryDays) })}</div>
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {comparison.map((item, idx) => (
                  <tr key={idx} className="border-b border-pp-border">
                    <td className="px-4 py-3 font-medium text-pp-fg text-[12px] md:text-sm whitespace-nowrap">{item.itemName}</td>
                    {quotations.map(q => {
                      const data = item.quotations[q.id]
                      // `offers` is sorted ascending by exact base-unit cost in
                      // the compare API, so the first match of this quotation
                      // is its lowest-base-cost offer.
                      const offer = item.offers?.find((o) => o.quotationId === q.id)
                      if (!data && !offer) return <td key={q.id} className="px-4 py-3 text-center text-pp-fg-muted text-[12px] md:text-sm whitespace-nowrap">-</td>

                      const displayUnitPrice = offer?.unitPrice ?? data?.unitPrice ?? '0'
                      const displayQuantity = offer?.quantity ?? data?.quantity ?? '0'
                      const displayTotal = offer?.total ?? data?.total ?? '0'
                      const isBest = item.bestQuotationId ? q.id === item.bestQuotationId : compareMoney(displayUnitPrice, item.bestPrice, currency) === 0
                      return (
                        <td key={q.id} className="px-4 py-3 text-center text-[12px] md:text-sm whitespace-nowrap">
                          <span className={`font-medium ${isBest ? 'text-pp-success' : 'text-pp-fg'}`}>
                            {displayMoney(parseFloat(displayUnitPrice), currency, { symbol: true, locale: moneyLocale })}
                          </span>
                          {offer?.unitCode && (
                            <span className="text-xs text-pp-fg-muted ms-1"><bdi>{offer.unitCode}</bdi></span>
                          )}
                          <div className="text-xs text-pp-fg-muted">
                            x <bdi>{parseFloat(displayQuantity)}</bdi> = {displayMoney(parseFloat(displayTotal), currency, { symbol: true, locale: moneyLocale })}
                          </div>
                          {offer?.baseCost && (compareMoney(offer.baseCost, displayUnitPrice, currency) !== 0 || (offer.conversionFactor != null && parseFloat(offer.conversionFactor) !== 1)) && (
                            <div className="text-[11px] text-pp-fg-muted">
                              {t('quotations.compare.baseUnitCost', {
                                cost: displayMoney(parseFloat(offer.baseCost), currency, { symbol: true, locale: moneyLocale }),
                              })}
                            </div>
                          )}
                          {isBest && (
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-pp-success-soft text-pp-success mt-1">
                              {t('quotations.compare.bestPrice')}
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
                  <td className="px-4 py-3 font-medium text-pp-fg text-[12px] md:text-sm whitespace-nowrap">{t('quotations.compare.total')}</td>
                  {quotations.map(q => {
                    const totals = quotations.map(qq => parseFloat(qq.total))
                    const minTotal = Math.min(...totals)
                    const isBestTotal = parseFloat(q.total) === minTotal
                    return (
                      <td key={q.id} className="px-4 py-3 text-center text-[12px] md:text-sm whitespace-nowrap">
                        <span className={`text-lg font-bold ${isBestTotal ? 'text-pp-success' : 'text-pp-fg'}`}>
                          {displayMoney(parseFloat(q.total), currency, { symbol: true, locale: moneyLocale })}
                        </span>
                        {isBestTotal && quotations.length > 1 && (
                          <div className="text-xs text-pp-success mt-1">{t('quotations.compare.lowestTotal')}</div>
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

export default function QuotationComparePage() {
  return (
    <CompanyScopeGuard>
      <QuotationComparePageInner />
    </CompanyScopeGuard>
  )
}