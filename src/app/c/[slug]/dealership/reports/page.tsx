'use client'

import { useTranslations } from 'next-intl'

import { BarChart3, TrendingUp, Receipt, Users, FileWarning, Clock } from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'

const reports = [
  {
    title: 'reports.vehicleAgingReport',
    description: 'reports.trackHowLongVehiclesHaveBeenIn',
    icon: <Clock size={24} />,
    color: 'text-pp-info bg-pp-info-soft',
  },
  {
    title: 'reports.profitLossPerVehicle',
    description: 'reports.analyzeProfitabilityForEachVehicleSoldIncludes',
    icon: <TrendingUp size={24} />,
    color: 'text-pp-success bg-pp-success-soft',
  },
  {
    title: 'reports.importTaxSummary',
    description: 'reports.consolidatedViewOfAllImportDutiesExcise',
    icon: <Receipt size={24} />,
    color: 'text-pp-info bg-pp-info-soft',
  },
  {
    title: 'reports.dealerPerformance',
    description: 'reports.evaluateDealerNetworkPerformanceBySalesVolume',
    icon: <Users size={24} />,
    color: 'text-pp-warning bg-pp-warning-soft',
  },
  {
    title: 'reports.documentExpiryAlerts',
    description: 'reports.monitorExpiringDocumentsSuchAsRevenueLicenses',
    icon: <FileWarning size={24} />,
    color: 'text-pp-danger bg-pp-danger-soft',
  },
] as const

export default function DealershipReportsPage() {
  const t = useTranslations('dealership')
  return (
    <ListPageLayout
      module={t('shared.module')}
      moduleHref="/dealership/inventory"
      title={t('reports.title')}
    >
      <div className="px-4 py-4">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {reports.map((report) => (
            <div
              key={report.title}
              className="bg-pp-surface rounded border border-pp-border p-5 hover:shadow-pp-md transition-shadow"
            >
              <div className="flex items-start justify-between mb-3">
                <div className={`p-2.5 rounded ${report.color}`}>
                  {report.icon}
                </div>
                <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-pp-surface-2 text-pp-fg-muted">
                  {t('reports.comingSoon')}
                </span>
              </div>
              <h3 className="text-base font-semibold text-pp-fg mb-2">
                {t(report.title)}
              </h3>
              <p className="text-sm text-pp-fg-muted leading-relaxed">
                {t(report.description)}
              </p>
            </div>
          ))}
        </div>

        {/* Summary Note */}
        <div className="mt-6 p-4 bg-pp-info-soft border border-pp-info/30 rounded">
          <div className="flex items-start gap-3">
            <BarChart3 size={20} className="text-pp-info flex-shrink-0 mt-0.5" />
            <div>
              <h4 className="text-sm font-medium text-pp-info">
                {t('reports.reportsModuleUnderDevelopment')}
              </h4>
              <p className="text-sm text-pp-fg-soft mt-1">
                {t('reports.theseReportsAreBeingDevelopedToProvide')}
              </p>
            </div>
          </div>
        </div>
      </div>
    </ListPageLayout>
  )
}
