'use client'

import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useState, useCallback } from 'react'
import { useRealtimeData } from '@/hooks'
import {
  CreditCard,
  Building2,
  TrendingDown,
  Receipt,
  AlertCircle,
  Sparkles,
  Download,
  Calendar,
  Database,
  HardDrive,
  Clock,
} from 'lucide-react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Badge, type BadgeTone } from '@/components/pospay/Badge'
import { Card } from '@/components/pospay/Card'
import { Button } from '@ui-sdk/react/button'
import { formatCurrencyWithSymbol } from '@/lib/utils/currency'

interface BillingData {
  summary: {
    companyCount: number
    discountPercent: number
    subtotal: number
    discount: number
    total: number
    currency: string
  }
  lineItems: Array<{
    tenantId: string
    tenantName: string
    planName: string
    priceYearly: number
    planCurrency: string
    status: string
    trialEndsAt: string | null
    dbUsed?: number
    dbLimit?: number | null
    fileUsed?: number
    fileLimit?: number | null
  }>
  discountTiers: Array<{
    minCompanies: number
    discount: number
  }>
  recentInvoices: Array<{
    id: string
    invoiceNumber: string
    periodStart: string
    periodEnd: string
    subtotal: string
    volumeDiscount: string
    total: string
    status: string
    paidAt: string | null
  }>
  userCurrency: string
}

function formatDate(date: string): string {
  return new Date(date).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}


function getInvoiceStatusTone(status: string): BadgeTone {
  switch (status) {
    case 'paid':
      return 'success'
    case 'pending':
      return 'warning'
    case 'failed':
    case 'overdue':
      return 'danger'
    default:
      return 'neutral'
  }
}

export default function BillingPage() {
  const moneyLocale = useMoneyLocale()
  const t = useTranslations('account')

  // Display captions for the invoice status codes. An unknown code keeps its raw value.
  const invoiceStatusLabels: Record<string, string> = {
    paid: t('billing.invoiceStatus.paid'),
    pending: t('billing.invoiceStatus.pending'),
    failed: t('billing.invoiceStatus.failed'),
    refunded: t('billing.invoiceStatus.refunded'),
    overdue: t('billing.invoiceStatus.overdue'),
  }

  const [billing, setBilling] = useState<BillingData | null>(null)
  const [loading, setLoading] = useState(true)

  const fetchBilling = useCallback(async () => {
    try {
      const res = await fetch('/api/account/billing')
      if (res.ok) {
        const data = await res.json()
        setBilling(data)
      }
    } catch (error) {
      console.error('Failed to fetch billing:', error)
    } finally {
      setLoading(false)
    }
  }, [])

  // Real-time updates via WebSocket
  useRealtimeData(fetchBilling, { entityType: ['account-billing', 'account-subscription'] })

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-pp-fg"></div>
      </div>
    )
  }

  if (!billing) {
    return (
      <div className="flex flex-col items-center justify-center py-24">
        <AlertCircle className="w-12 h-12 text-pp-fg-muted mb-4" />
        <p className="text-pp-fg-muted">{t('billing.loadFailed')}</p>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-pp-2xl font-semibold tracking-tight text-pp-fg">{t('billing.title')}</h1>
          <p className="text-pp-sm text-pp-fg-muted mt-1">
            {t('billing.subtitle')}
          </p>
        </div>
        <Button
          data-variant="primary"
          className="h-auto min-h-[44px] xl:min-h-[36px] px-4 no-underline"
          render={(props) => <Link {...props} type={undefined} href="/account/companies/new" />}
        >
          <Sparkles className="w-4 h-4" />
          {t('billing.addCompany')}
        </Button>
      </div>

      {/* Summary Cards */}
      <div className="grid gap-4 md:grid-cols-3">
        {/* Yearly Subtotal */}
        <Card className="p-5">
          <div className="flex items-center justify-between gap-3 mb-3">
            <span className="text-pp-sm font-medium text-pp-fg-muted">{t('billing.yearlySubtotal')}</span>
            <span className="account-icon-box">
              <CreditCard className="w-4 h-4" />
            </span>
          </div>
          <p className="text-pp-3xl font-semibold text-pp-fg account-ledger-num">
            {formatCurrencyWithSymbol(billing.summary.subtotal, billing.summary.currency, moneyLocale)}
          </p>
          <p className="text-pp-xs text-pp-fg-muted mt-2">
            {t('billing.activeCompanies', {
              count: billing.summary.companyCount,
              countText: billing.summary.companyCount,
            })}
          </p>
        </Card>

        {/* Volume Discount */}
        <Card className={`p-5 ${
          billing.summary.discountPercent > 0 ? 'border-pp-success/40 bg-pp-success-soft/30' : ''
        }`}>
          <div className="flex items-center justify-between gap-3 mb-3">
            <span className="text-pp-sm font-medium text-pp-fg-muted">{t('billing.volumeDiscount')}</span>
            <span className={`account-icon-box ${
              billing.summary.discountPercent > 0 ? 'bg-pp-success-soft text-pp-success' : ''
            }`}>
              <TrendingDown className="w-4 h-4" />
            </span>
          </div>
          <p className="text-pp-3xl font-semibold text-pp-fg account-ledger-num">
            {billing.summary.discountPercent > 0 ? `${billing.summary.discountPercent}%` : '0%'}
          </p>
          <p className="text-pp-xs text-pp-fg-muted mt-2">
            {billing.summary.discountPercent > 0
              ? t('billing.savingPerYear', {
                  amount: formatCurrencyWithSymbol(billing.summary.discount, billing.summary.currency, moneyLocale),
                })
              : t('billing.unlockDiscounts')}
          </p>
        </Card>

        {/* Yearly Total */}
        <div className="account-hero-card p-5">
          <div className="flex items-center justify-between gap-3 mb-3">
            <span className="account-hero-label account-hero-muted text-pp-sm font-medium">{t('billing.yearlyTotal')}</span>
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-pp-md bg-current/10">
              <Receipt className="w-4 h-4" />
            </span>
          </div>
          <p className="text-pp-3xl font-semibold account-ledger-num">
            {formatCurrencyWithSymbol(billing.summary.total, billing.summary.currency, moneyLocale)}
          </p>
          <p className="account-hero-muted text-pp-xs mt-2">
            {t('billing.afterDiscounts')}
          </p>
        </div>
      </div>

      {/* Main Asymmetric Split: Subscriptions + Next Payment | Volume Tiers */}
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] items-start">
        <div className="space-y-5 min-w-0">
          {/* Active Subscriptions — Ledger Pro compact rows */}
          <Card className="p-0 overflow-hidden">
            <div className="account-card-header">
              <div className="flex items-center gap-3 min-w-0">
                <span className="account-icon-box account-icon-box-accent">
                  <Building2 className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <h2 className="text-pp-lg font-semibold text-pp-fg">{t('billing.activeSubscriptions')}</h2>
                  <p className="text-pp-xs text-pp-fg-muted">
                    {t('billing.totalSubscriptions', { countText: billing.lineItems.length })}
                  </p>
                </div>
              </div>
            </div>
            <div className="account-ledger-list">
              {billing.lineItems.map((item) => {
                const dbPercent = item.dbLimit ? Math.min((item.dbUsed || 0) / item.dbLimit * 100, 100) : 0
                const filePercent = item.fileLimit ? Math.min((item.fileUsed || 0) / item.fileLimit * 100, 100) : 0

                return (
                  <div key={item.tenantId} className="account-ledger-row">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="account-icon-box">
                          <Building2 className="w-4 h-4" />
                        </span>
                        <div className="min-w-0">
                          <div className="font-semibold text-pp-fg truncate">{item.tenantName}</div>
                          <div className="text-pp-xs text-pp-fg-muted flex items-center gap-2 mt-0.5 flex-wrap">
                            <span>{item.planName}</span>
                            {item.status === 'trial' && (
                              <Badge tone="info">{t('overview.freePlan')}</Badge>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="text-end shrink-0">
                        <div className="font-semibold text-pp-fg account-ledger-num">
                          {item.status === 'trial' ? 'Free' : formatCurrencyWithSymbol(item.priceYearly, item.planCurrency, moneyLocale)}
                        </div>
                        <div className="text-pp-xs text-pp-fg-muted">{t('common.perYearCompact')}</div>
                      </div>
                    </div>
                    {(item.dbLimit || item.fileLimit) && (
                      <div className="flex gap-4 mt-2.5 ms-12">
                        {item.dbLimit && (
                          <div className="flex items-center gap-2 flex-1">
                            <Database className="w-3.5 h-3.5 text-pp-fg-muted shrink-0" />
                            <div className="h-1.5 bg-pp-surface-3 rounded-full flex-1 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${dbPercent >= 90 ? 'bg-pp-danger' : dbPercent >= 80 ? 'bg-pp-warning' : 'bg-pp-accent'}`}
                                style={{ width: `${dbPercent}%` }}
                              />
                            </div>
                            <span className="text-pp-2xs text-pp-fg-muted account-ledger-num">{Math.round(dbPercent)}%</span>
                          </div>
                        )}
                        {item.fileLimit && (
                          <div className="flex items-center gap-2 flex-1">
                            <HardDrive className="w-3.5 h-3.5 text-pp-fg-muted shrink-0" />
                            <div className="h-1.5 bg-pp-surface-3 rounded-full flex-1 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${filePercent >= 90 ? 'bg-pp-danger' : filePercent >= 80 ? 'bg-pp-warning' : 'bg-pp-success'}`}
                                style={{ width: `${filePercent}%` }}
                              />
                            </div>
                            <span className="text-pp-2xs text-pp-fg-muted account-ledger-num">{Math.round(filePercent)}%</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </Card>

          {/* Next Payment Due Card */}
          <div className="rounded-pp-lg border border-pp-info/25 bg-pp-info-soft p-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-pp-md bg-pp-surface text-pp-info">
                <Clock className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-pp-sm font-semibold text-pp-fg">{t('billing.nextPaymentDue')}</h3>
                <p className="text-pp-xs text-pp-fg-soft mt-0.5">
                  {billing.summary.total > 0
                    ? t('billing.amountDueNextPeriod', {
                        amount: formatCurrencyWithSymbol(billing.summary.total, billing.summary.currency, moneyLocale),
                      })
                    : t('billing.noActivePaidSubscriptions')}
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Volume Discount Tiers — Context Column */}
        <Card className="p-0 overflow-hidden">
          <div className="account-card-header">
            <div className="flex items-center gap-3">
              <span className="account-icon-box">
                <TrendingDown className="w-4 h-4" />
              </span>
              <div>
                <h2 className="text-pp-lg font-semibold text-pp-fg">{t('billing.volumeDiscountsTitle')}</h2>
                <p className="text-pp-xs text-pp-fg-muted">{t('billing.volumeDiscountsSubtitle')}</p>
              </div>
            </div>
          </div>
          <div className="p-4 space-y-2.5">
            {billing.discountTiers.map((tier, i) => {
              const unlocked = billing.summary.companyCount >= tier.minCompanies
              return (
                <div
                  key={i}
                  className={`flex items-center justify-between gap-3 rounded-pp-md border p-3.5 transition-colors ${
                    unlocked
                      ? 'border-pp-success/40 bg-pp-success-soft/60'
                      : 'border-pp-border bg-pp-surface-2/60'
                  }`}
                >
                  <div>
                    <div className="text-pp-lg font-semibold text-pp-fg account-ledger-num">
                      {t('billing.percentOff', { percent: tier.discount })}
                    </div>
                    <div className="text-pp-xs text-pp-fg-muted mt-0.5">
                      {t('billing.companiesThreshold', {
                        count: tier.minCompanies,
                        countText: tier.minCompanies,
                      })}
                    </div>
                  </div>
                  {unlocked && (
                    <Badge tone="success" dot>{t('billing.tierActive')}</Badge>
                  )}
                </div>
              )
            })}
          </div>
        </Card>
      </div>

      {/* Recent Invoices — Ledger Pro compact table */}
      <Card className="p-0 overflow-hidden">
        <div className="account-card-header">
          <div className="flex items-center gap-3">
            <span className="account-icon-box">
              <Receipt className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-pp-lg font-semibold text-pp-fg">{t('billing.recentInvoices')}</h2>
              <p className="text-pp-xs text-pp-fg-muted">{t('billing.billingHistorySubtitle')}</p>
            </div>
          </div>
        </div>
        {billing.recentInvoices.length === 0 ? (
          <div className="p-10 text-center">
            <div className="w-12 h-12 bg-pp-surface-2 rounded-pp-lg flex items-center justify-center mx-auto mb-3 text-pp-fg-muted">
              <Receipt className="w-6 h-6" />
            </div>
            <p className="text-pp-sm text-pp-fg font-medium">{t('billing.noInvoices')}</p>
            <p className="text-pp-xs text-pp-fg-muted mt-1">{t('billing.invoicesWillAppear')}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="bg-pp-surface-2 border-b border-pp-border">
                  <th className="text-start text-pp-2xs font-semibold text-pp-fg-muted uppercase tracking-wider px-4 py-2.5 whitespace-nowrap">{t('billing.table.invoice')}</th>
                  <th className="text-start text-pp-2xs font-semibold text-pp-fg-muted uppercase tracking-wider px-4 py-2.5 whitespace-nowrap">{t('billing.table.period')}</th>
                  <th className="text-start text-pp-2xs font-semibold text-pp-fg-muted uppercase tracking-wider px-4 py-2.5 whitespace-nowrap">{t('billing.table.amount')}</th>
                  <th className="text-start text-pp-2xs font-semibold text-pp-fg-muted uppercase tracking-wider px-4 py-2.5 whitespace-nowrap">{t('billing.table.status')}</th>
                  <th className="text-end text-pp-2xs font-semibold text-pp-fg-muted uppercase tracking-wider px-4 py-2.5 whitespace-nowrap">{t('billing.table.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pp-border">
                {billing.recentInvoices.map((invoice) => (
                  <tr key={invoice.id} className="hover:bg-pp-surface-2 transition-colors">
                    <td className="px-4 py-2.5 text-pp-sm whitespace-nowrap account-ledger-num">
                      <div className="font-medium text-pp-fg"><bdi dir="ltr">{invoice.invoiceNumber}</bdi></div>
                    </td>
                    <td className="px-4 py-2.5 text-pp-sm whitespace-nowrap account-ledger-num">
                      <div className="flex items-center gap-1.5 text-pp-fg-soft">
                        <Calendar className="w-3.5 h-3.5 text-pp-fg-muted" />
                        {formatDate(invoice.periodStart)} - {formatDate(invoice.periodEnd)}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-pp-sm whitespace-nowrap account-ledger-num">
                      <div className="font-semibold text-pp-fg">
                        {formatCurrencyWithSymbol(parseFloat(invoice.total), billing.summary.currency, moneyLocale)}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-pp-sm whitespace-nowrap">
                      <Badge tone={getInvoiceStatusTone(invoice.status)}>
                        {invoiceStatusLabels[invoice.status] ?? invoice.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 text-end text-pp-sm whitespace-nowrap">
                      <Button type="button" data-variant="ghost" className="h-auto min-h-[44px] min-w-[44px] xl:min-h-[32px] xl:min-w-0 px-2.5 text-pp-xs font-medium">
                        <Download className="w-3.5 h-3.5" />
                        {t('common.download')}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}
