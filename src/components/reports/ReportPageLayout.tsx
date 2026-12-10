'use client'

import { ReactNode } from 'react'
import Link from 'next/link'
import { Home, ChevronRight, Loader2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { ReportExportButton } from './ReportExportButton'
import { SaveReportButton } from './SaveReportButton'
import type { ExportColumn } from '@/lib/reports/export'

interface ReportPageLayoutProps {
  title: string
  breadcrumbs?: { label: string; href?: string }[]
  // Filter bar
  filterBar: ReactNode
  // Optional summary cards row
  summaryCards?: ReactNode
  // Optional chart area
  chart?: ReactNode
  // Main table/content area
  children: ReactNode
  // Export config
  exportData?: Record<string, unknown>[]
  exportColumns?: ExportColumn[]
  exportName?: string
  // Save report config
  reportType?: string
  currentFilters?: Record<string, unknown>
  // State
  loading?: boolean
  hasData?: boolean
  emptyIcon?: ReactNode
  emptyMessage?: string
  // Generate button handler
  onGenerate?: () => void
  generateLabel?: string
  generateIcon?: ReactNode
}

export function ReportPageLayout({
  title,
  breadcrumbs,
  filterBar,
  summaryCards,
  chart,
  children,
  exportData,
  exportColumns,
  exportName,
  reportType,
  currentFilters,
  loading,
  hasData,
  emptyIcon,
  emptyMessage,
}: ReportPageLayoutProps) {
  const t = useTranslations('reports.shell')
  const { tenantSlug } = useCompany()

  const defaultBreadcrumbs = [
    { label: t('breadcrumb.accounting'), href: `/c/${tenantSlug}/accounting` },
    { label: t('breadcrumb.reports') },
  ]

  const crumbs = breadcrumbs || defaultBreadcrumbs

  return (
    <div className="space-y-4 p-4 max-w-7xl mx-auto">
      {/* Breadcrumb */}
      <div className="text-sm text-pp-fg-muted flex flex-wrap items-center gap-2">
        <Link
          href={`/c/${tenantSlug}/dashboard`}
          aria-label={t('breadcrumb.dashboard')}
          className="hover:text-pp-primary inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0"
        >
          <Home size={14} />
        </Link>
        {crumbs.map((crumb, i) => (
          <span key={i} className="flex items-center gap-2">
            <ChevronRight size={14} className="flex-shrink-0 rtl:-scale-x-100" />
            {crumb.href ? (
              <Link
                href={crumb.href}
                className="hover:text-pp-primary inline-flex items-center min-h-[44px] xl:min-h-0"
              >
                {crumb.label}
              </Link>
            ) : (
              <span className="text-pp-fg font-medium">{crumb.label}</span>
            )}
          </span>
        ))}
        <ChevronRight size={14} className="flex-shrink-0 rtl:-scale-x-100" />
        <span className="text-pp-fg font-medium">{title}</span>
      </div>

      {/* Title + Export + Save */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-pp-fg min-w-0">{title}</h1>
        <div className="flex flex-wrap items-center gap-2 ms-auto">
          {reportType && currentFilters && hasData && (
            <SaveReportButton reportType={reportType} currentFilters={currentFilters} />
          )}
          {exportData && exportColumns && exportName && (
            <ReportExportButton
              data={exportData}
              columns={exportColumns}
              reportName={exportName}
              printElementId="report-content"
            />
          )}
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-pp-surface rounded border border-pp-border p-4">
        {filterBar}
      </div>

      {/* Loading */}
      {loading && (
        <div className="bg-pp-surface rounded border border-pp-border p-12 text-center">
          <Loader2 size={32} className="mx-auto mb-3 text-pp-primary animate-spin" />
          <p className="text-pp-fg-muted">{t('generating')}</p>
        </div>
      )}

      {/* Report Content */}
      {!loading && hasData && (
        <div id="report-content" className="space-y-4 min-w-0">
          {/* Summary Cards */}
          {summaryCards && (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
              {summaryCards}
            </div>
          )}

          {/* Chart */}
          {chart && (
            <div className="bg-pp-surface rounded border border-pp-border p-4 overflow-x-auto">
              {chart}
            </div>
          )}

          {/* Main Table Content */}
          {children}
        </div>
      )}

      {/* Empty state */}
      {!loading && !hasData && (
        <div className="bg-pp-surface rounded border border-pp-border p-12 text-center">
          {emptyIcon && <div className="mx-auto mb-3 text-pp-fg-muted">{emptyIcon}</div>}
          <p className="text-pp-fg-muted">{emptyMessage ?? t('emptyDefault')}</p>
        </div>
      )}
    </div>
  )
}

export function SummaryCard({
  label,
  value,
  color = 'blue',
}: {
  label: string
  value: string | number
  color?: 'blue' | 'green' | 'red' | 'amber' | 'purple'
}) {
  const colorMap = {
    blue: 'bg-pp-info-soft text-pp-info',
    green: 'bg-pp-success-soft text-pp-success',
    red: 'bg-pp-danger-soft text-pp-danger',
    amber: 'bg-pp-warning-soft text-pp-warning',
    purple: 'bg-pp-accent-soft text-pp-accent-soft-fg',
  }

  return (
    <div className={`rounded border border-pp-border p-4 min-w-0 ${colorMap[color]}`}>
      <p className="text-sm font-medium">{label}</p>
      <p className="text-xl font-bold font-mono tabular-nums mt-1">{value}</p>
    </div>
  )
}
