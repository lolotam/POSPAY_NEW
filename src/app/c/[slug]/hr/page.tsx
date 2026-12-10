'use client'

import Link from 'next/link'
import {
  Users,
  Calculator,
  Layers,
  FileText,
  Play,
  Banknote,
} from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useCompany } from '@/components/providers/CompanyContextProvider'

interface HRCard {
  title: string
  description: string
  href: string
  icon: React.ReactNode
  color: string
}

export default function HRPage() {
  const t = useTranslations('staff')
  const { tenantSlug } = useCompany()

  const cards: HRCard[] = [
    {
      title: t('hr.cards.employees.title'),
      description: t('hr.cards.employees.description'),
      href: `/c/${tenantSlug}/hr/employees`,
      icon: <Users size={24} />,
      color: 'bg-pp-info-soft text-pp-info',
    },
    {
      title: t('hr.cards.salaryComponents.title'),
      description: t('hr.cards.salaryComponents.description'),
      href: `/c/${tenantSlug}/hr/salary-components`,
      icon: <Calculator size={24} />,
      color: 'bg-pp-accent-soft text-pp-accent-soft-fg',
    },
    {
      title: t('hr.cards.salaryStructures.title'),
      description: t('hr.cards.salaryStructures.description'),
      href: `/c/${tenantSlug}/hr/salary-structures`,
      icon: <Layers size={24} />,
      color: 'bg-pp-success-soft text-pp-success',
    },
    {
      title: t('hr.cards.salarySlips.title'),
      description: t('hr.cards.salarySlips.description'),
      href: `/c/${tenantSlug}/hr/salary-slips`,
      icon: <FileText size={24} />,
      color: 'bg-pp-warning-soft text-pp-warning',
    },
    {
      title: t('hr.cards.payrollRuns.title'),
      description: t('hr.cards.payrollRuns.description'),
      href: `/c/${tenantSlug}/hr/payroll-runs`,
      icon: <Play size={24} />,
      color: 'bg-pp-info-soft text-pp-info',
    },
    {
      title: t('hr.cards.employeeAdvances.title'),
      description: t('hr.cards.employeeAdvances.description'),
      href: `/c/${tenantSlug}/hr/employee-advances`,
      icon: <Banknote size={24} />,
      color: 'bg-pp-warning-soft text-pp-warning',
    },
  ]

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-pp-fg">{t('hr.title')}</h1>
        <p className="text-sm text-pp-fg-muted mt-1">
          {t('hr.subtitle')}
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {cards.map((card) => (
          <Link
            key={card.href}
            href={card.href}
            className="min-h-[44px] xl:min-h-0 block bg-pp-surface rounded border border-pp-border p-5 hover:shadow-md hover:border-pp-border-strong transition-all group"
          >
            <div className="flex items-start gap-4">
              <div className={`p-3 rounded ${card.color}`}>
                {card.icon}
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-sm font-semibold text-pp-fg group-hover:text-pp-primary transition-colors">
                  {card.title}
                </h3>
                <p className="text-xs text-pp-fg-muted mt-1">
                  {card.description}
                </p>
              </div>
            </div>
          </Link>
        ))}
      </div>
    </div>
  )
}
