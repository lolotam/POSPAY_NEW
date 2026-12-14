'use client'

import { useState, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { DollarSign, TrendingUp, RotateCcw, Clock } from 'lucide-react'
import { InfoCard } from '@/components/ui/section-card'
import { useRealtimeData } from '@/hooks'
import { useCurrency } from '@/hooks/useCurrency'
import { displayMoney } from '@/lib/utils/money-values'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'

interface DashboardStats {
  today: {
    totalSales: number
    totalReturns: number
    netSales: number
    transactionCount: number
    returnCount: number
    pendingCount: number
  }
  week: {
    totalSales: number
    netSales: number
    transactionCount: number
  }
  month: {
    totalSales: number
    netSales: number
    transactionCount: number
  }
  paymentBreakdown: {
    method: string
    count: number
    total: string
  }[]
}

export function SalesDashboard() {
  const t = useTranslations('sales')
  const { currency: currencyCode } = useCurrency()
  const moneyLocale = useMoneyLocale()

  function formatAmount(amount: number): string {
    return displayMoney(amount, currencyCode, { symbol: true, locale: moneyLocale })
  }
  const [stats, setStats] = useState<DashboardStats | null>(null)

  const fetchStats = useCallback(async () => {
    try {
      const res = await fetch('/api/sales/dashboard-stats')
      if (res.ok) {
        const data = await res.json()
        setStats(data)
      }
    } catch (error) {
      console.error('Failed to fetch dashboard stats:', error)
    }
  }, [])

  useRealtimeData(fetchStats, { entityType: 'sale' })

  if (!stats) {
    return (
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        {[...Array(4)].map((_, i) => (
          <div key={i} className="bg-pp-surface rounded border border-pp-border p-4 animate-pulse">
            <div className="h-3 bg-pp-surface-3 rounded w-20 mb-3" />
            <div className="h-7 bg-pp-surface-3 rounded w-28" />
          </div>
        ))}
      </div>
    )
  }

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
      <InfoCard
        title={t('dashboard.todaySales')}
        value={formatAmount(stats.today.netSales)}
        subtitle={t('dashboard.transactions', { count: stats.today.transactionCount, countText: String(stats.today.transactionCount) })}
        icon={<DollarSign size={20} />}
      />
      <InfoCard
        title={t('dashboard.thisWeek')}
        value={formatAmount(stats.week.netSales)}
        subtitle={t('dashboard.transactions', { count: stats.week.transactionCount, countText: String(stats.week.transactionCount) })}
        icon={<TrendingUp size={20} />}
      />
      <InfoCard
        title={t('dashboard.returnsToday')}
        value={formatAmount(stats.today.totalReturns)}
        subtitle={t('dashboard.returns', { count: stats.today.returnCount, countText: String(stats.today.returnCount) })}
        icon={<RotateCcw size={20} />}
      />
      <InfoCard
        title={t('dashboard.pendingPayments')}
        value={String(stats.today.pendingCount)}
        subtitle={t('dashboard.awaitingPayment')}
        icon={<Clock size={20} />}
      />
    </div>
  )
}
