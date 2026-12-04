'use client'

import { BarChart3, TrendingUp, Receipt, Users, FileWarning, Clock } from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'

interface ReportCard {
  title: string
  description: string
  icon: React.ReactNode
  color: string
}

const reports: ReportCard[] = [
  {
    title: 'Vehicle Aging Report',
    description: 'Track how long vehicles have been in inventory. Identify slow-moving stock and vehicles that need price adjustments or promotional attention.',
    icon: <Clock size={24} />,
    color: 'text-pp-info bg-pp-info-soft',
  },
  {
    title: 'Profit/Loss per Vehicle',
    description: 'Analyze profitability for each vehicle sold. Includes purchase cost, import taxes, preparation expenses, and final selling price breakdown.',
    icon: <TrendingUp size={24} />,
    color: 'text-pp-success bg-pp-success-soft',
  },
  {
    title: 'Import Tax Summary',
    description: 'Consolidated view of all import duties, excise taxes, VAT, and surcharges paid. Grouped by period, vehicle type, and HS code classification.',
    icon: <Receipt size={24} />,
    color: 'text-pp-info bg-pp-info-soft',
  },
  {
    title: 'Dealer Performance',
    description: 'Evaluate dealer network performance by sales volume, revenue generated, commission earned, allocation turnaround time, and payment compliance.',
    icon: <Users size={24} />,
    color: 'text-pp-warning bg-pp-warning-soft',
  },
  {
    title: 'Document Expiry Alerts',
    description: 'Monitor expiring documents such as revenue licenses, emission certificates, insurance policies, and dealer contracts. Alerts before expiry dates.',
    icon: <FileWarning size={24} />,
    color: 'text-pp-danger bg-pp-danger-soft',
  },
]

export default function DealershipReportsPage() {
  return (
    <ListPageLayout
      module="Dealership"
      moduleHref="/dealership/inventory"
      title="Reports"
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
                  Coming Soon
                </span>
              </div>
              <h3 className="text-base font-semibold text-pp-fg mb-2">
                {report.title}
              </h3>
              <p className="text-sm text-pp-fg-muted leading-relaxed">
                {report.description}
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
                Reports Module Under Development
              </h4>
              <p className="text-sm text-pp-fg-soft mt-1">
                These reports are being developed to provide comprehensive insights into your dealership operations.
                Data is already being collected from your imports, inventory, allocations, and payments modules.
              </p>
            </div>
          </div>
        </div>
      </div>
    </ListPageLayout>
  )
}
