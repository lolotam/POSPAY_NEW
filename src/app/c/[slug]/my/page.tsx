'use client'

import { useState, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { PermissionGuard } from '@/components/auth/PermissionGuard'
import { Breadcrumb } from '@/components/ui/page-header'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { Loader2, FileText, DollarSign, Banknote, ArrowRight } from 'lucide-react'
import Link from 'next/link'

interface PortalSummary {
  recentSlips: number
  pendingAdvances: number
  totalCommissions: string
}

export default function MyPortalPage() {
  const t = useTranslations('staff')
  const { tenantSlug: slug } = useCompany()
  const [summary, setSummary] = useState<PortalSummary | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    async function load() {
      try {
        const [slipsRes, advancesRes, commissionsRes] = await Promise.all([
          fetch('/api/my/salary-slips?pageSize=1'),
          fetch('/api/my/advances?pageSize=1&status=pending_approval'),
          fetch('/api/my/commissions?pageSize=1'),
        ])

        const slipsData = slipsRes.ok ? await slipsRes.json() : null
        const advancesData = advancesRes.ok ? await advancesRes.json() : null
        const commissionsData = commissionsRes.ok ? await commissionsRes.json() : null

        setSummary({
          recentSlips: slipsData?.pagination?.total || 0,
          pendingAdvances: advancesData?.pagination?.total || 0,
          totalCommissions: commissionsData?.pagination?.total?.toString() || '0',
        })
      } catch {
        // Silently fail - cards will show 0
        setSummary({ recentSlips: 0, pendingAdvances: 0, totalCommissions: '0' })
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [])

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="w-8 h-8 animate-spin text-pp-fg-muted" />
      </div>
    )
  }

  const cards = [
    {
      title: t('myPortal.cards.salarySlips.title'),
      description: t('myPortal.cards.salarySlips.description'),
      icon: FileText,
      href: `/c/${slug}/my/salary-slips`,
      stat: t('myPortal.cards.salarySlips.stat', {
        count: summary?.recentSlips || 0,
        countText: String(summary?.recentSlips || 0),
      }),
      color: 'bg-pp-info-soft text-pp-info',
    },
    {
      title: t('myPortal.cards.commissions.title'),
      description: t('myPortal.cards.commissions.description'),
      icon: DollarSign,
      href: `/c/${slug}/my/commissions`,
      stat: t('myPortal.cards.commissions.stat', {
        count: Number(summary?.totalCommissions || 0),
        countText: String(summary?.totalCommissions || 0),
      }),
      color: 'bg-pp-success-soft text-pp-success',
    },
    {
      title: t('myPortal.cards.advances.title'),
      description: t('myPortal.cards.advances.description'),
      icon: Banknote,
      href: `/c/${slug}/my/advances`,
      stat: t('myPortal.cards.advances.stat', {
        count: summary?.pendingAdvances || 0,
        countText: String(summary?.pendingAdvances || 0),
      }),
      color: 'bg-pp-warning-soft text-pp-warning',
    },
  ]

  return (
    <PermissionGuard permission="viewOwnPaySlips">
      <div className="p-6 space-y-6">
        <Breadcrumb items={[{ label: t('myPortal.title') }]} />
        <h2 className="text-lg font-semibold">{t('myPortal.title')}</h2>
        <p className="text-sm text-pp-fg-muted">{t('myPortal.subtitle')}</p>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {cards.map((card) => (
            <Link
              key={card.href}
              href={card.href}
              className="min-h-[44px] xl:min-h-0 bg-pp-surface rounded border border-pp-border p-6 hover:shadow-md transition-shadow group"
            >
              <div className="flex items-start justify-between">
                <div className={`p-3 rounded ${card.color}`}>
                  <card.icon className="w-6 h-6" />
                </div>
                <ArrowRight className="w-5 h-5 text-pp-fg-muted group-hover:text-pp-fg-soft transition-colors rtl:-scale-x-100" />
              </div>
              <h3 className="text-base font-semibold mt-4">{card.title}</h3>
              <p className="text-sm text-pp-fg-muted mt-1">{card.description}</p>
              <p className="text-sm font-medium text-pp-fg-soft mt-3">{card.stat}</p>
            </Link>
          ))}
        </div>
      </div>
    </PermissionGuard>
  )
}
