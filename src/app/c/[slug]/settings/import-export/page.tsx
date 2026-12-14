'use client'
import { useFormatting } from '@/hooks/useFormatting'

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import {
  Home, ChevronRight, Download, Upload, FileSpreadsheet,
  ArrowDownToLine, ArrowUpFromLine, Clock, CheckCircle2, AlertTriangle,
} from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { hierarchyStyles } from '@/components/settings/hierarchy-shared'
import { ExportDialog } from '@/components/import-export/ExportDialog'
import { ImportWizard } from '@/components/import-export/ImportWizard'
import { useExport } from '@/hooks/useExport'
import { useImport } from '@/hooks/useImport'
import { getImportableEntities, getExportableEntities } from '@/lib/import-export/entity-config'
import { isServiceCapableBusinessType } from '@/lib/business-type'
import { usePermission } from '@/hooks/usePermission'
import { useRealtimeData } from '@/hooks'

interface ActivityLog {
  id: string
  action: string
  entityType: string
  description: string | null
  metadata: Record<string, unknown> | null
  createdAt: string
  userName?: string
}

const entityIcons: Record<string, string> = {
  items: 'bg-pp-info-soft text-pp-info',
  customers: 'bg-pp-info-soft text-pp-info',
  suppliers: 'bg-pp-success-soft text-pp-success',
  categories: 'bg-pp-warning-soft text-pp-warning',
  vehicles: 'bg-pp-info-soft text-pp-info',
  'service-types': 'bg-pp-success-soft text-pp-success',
  sales: 'bg-pp-success-soft text-pp-success',
  purchases: 'bg-pp-warning-soft text-pp-warning',
  'purchase-orders': 'bg-pp-warning-soft text-pp-warning',
  'sales-orders': 'bg-pp-success-soft text-pp-success',
  'work-orders': 'bg-pp-info-soft text-pp-info',
  'stock-movements': 'bg-pp-surface-2 text-pp-fg-soft',
  appointments: 'bg-pp-accent-soft text-pp-accent-soft-fg',
  'activity-logs': 'bg-pp-surface-2 text-pp-fg-soft',
  'restaurant-orders': 'bg-pp-danger-soft text-pp-danger',
  'waste-log': 'bg-pp-warning-soft text-pp-warning',
  refunds: 'bg-pp-danger-soft text-pp-danger',
}

export default function ImportExportSettingsPage() {
  const formatting = useFormatting()
  const t = useTranslations('settings')
  const tNav = useTranslations('nav')
  const tEntities = useTranslations('importExport')
  const { tenantSlug, businessType } = useCompany()
  const { showExportDialog, openExport, closeExport } = useExport()
  const { showImportWizard, openImport, closeImport } = useImport()
  const [exportEntity, setExportEntity] = useState('')
  const [recentActivity, setRecentActivity] = useState<ActivityLog[]>([])
  const [loadingActivity, setLoadingActivity] = useState(true)

  const importableEntities = getImportableEntities()

  // The appointments belong to the module of the service center: the option
  // of their export is hidden from the companies that do not own the module
  // (a salon among them) and from the persons that do not manage the
  // appointments of the company.
  const canManageAppointments = usePermission('manageAppointments')
  const exportableEntities = getExportableEntities().filter((entity) => {
    if (entity.name !== 'appointments') return true
    return isServiceCapableBusinessType(businessType) && canManageAppointments
  })

  /**
   * The name of an entity in the language of the screen. The registry of the
   * entities keeps its own label, so the label of the screen is used when the
   * namespace has no key for this entity.
   */
  const entityLabel = (name: string, label: string): string => {
    const key = `entities.${name}` as Parameters<typeof tEntities.has>[0]
    return tEntities.has(key) ? tEntities(key) : label
  }

  const fetchActivity = useCallback(async () => {
    try {
      const res = await fetch('/api/activity-logs?action=import,export&limit=20')
      if (res.ok) {
        const data = await res.json()
        setRecentActivity(Array.isArray(data?.logs) ? data.logs : [])
      }
    } catch {
      // Silent fail
    } finally {
      setLoadingActivity(false)
    }
  }, [])

  useEffect(() => {
    fetchActivity()
  }, [fetchActivity])

  useRealtimeData(fetchActivity, { entityType: 'item' })

  function handleExport(entity: string) {
    setExportEntity(entity)
    openExport()
  }

  function handleTemplateDownload(entity: string, format: 'csv' | 'xlsx') {
    window.open(`/api/export/template?entity=${entity}&format=${format}`, '_blank')
  }

  return (
    <div className="space-y-6">
      {/* Breadcrumb */}
      <nav aria-label={tNav('breadcrumb')} className="flex items-center gap-1.5 text-sm text-pp-fg-muted">
        <Link
          href={`/c/${tenantSlug}`}
          className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 hover:text-pp-fg-soft transition-colors"
          aria-label={t('importExport.home')}
        >
          <Home size={14} aria-hidden="true" />
        </Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" aria-hidden="true" />
        <Link href={`/c/${tenantSlug}/settings`} className="inline-flex items-center min-h-[44px] xl:min-h-0 hover:text-pp-fg-soft transition-colors">
          {t('nav.settings')}
        </Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" aria-hidden="true" />
        <span className="text-pp-fg font-medium">{t('importExport.breadcrumb')}</span>
      </nav>

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-pp-fg">{t('importExport.title')}</h1>
          <p className="text-sm text-pp-fg-muted mt-1">
            {t('importExport.subtitle')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            data-variant="secondary"
            pendingAnnouncement=""
            onClick={openImport}
            className={hierarchyStyles.secondaryButton}
          >
            <Upload size={16} aria-hidden="true" />
            {t('importExport.importData')}
          </Button>
          <Button
            type="button"
            data-variant="primary"
            pendingAnnouncement=""
            onClick={() => handleExport('')}
            className={hierarchyStyles.primaryButton}
          >
            <Download size={16} aria-hidden="true" />
            {t('importExport.exportData')}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Import Section */}
        <div className="bg-pp-surface border border-pp-border rounded">
          <div className="p-4 border-b border-pp-border">
            <div className="flex items-center gap-2">
              <div className="p-1.5 bg-pp-success-soft rounded">
                <ArrowUpFromLine size={18} className="text-pp-success" aria-hidden="true" />
              </div>
              <div>
                <h2 className="font-semibold text-pp-fg">{t('importExport.importData')}</h2>
                <p className="text-xs text-pp-fg-muted">{t('importExport.importDescription')}</p>
              </div>
            </div>
          </div>
          <div className="p-4 space-y-3">
            {importableEntities.map((entity) => {
              const importableFieldCount = entity.fields.filter(f => !f.exportOnly).length

              return (
              <div
                key={entity.name}
                className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 p-3 rounded border border-pp-border hover:bg-pp-surface-2 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className={`p-1.5 rounded shrink-0 ${entityIcons[entity.name] || 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                    <FileSpreadsheet size={16} aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-pp-fg truncate">
                      {entityLabel(entity.name, entity.label)}
                    </p>
                    <p className="text-xs text-pp-fg-muted">
                      {t('importExport.importableFields', {
                        count: importableFieldCount,
                        countText: String(importableFieldCount),
                      })}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleTemplateDownload(entity.name, 'xlsx')}
                    className="min-h-[44px] xl:min-h-0 px-2 py-1 text-xs text-pp-fg-soft hover:text-pp-accent hover:bg-pp-accent-soft rounded transition-colors"
                    title={t('importExport.downloadExcelTemplate')}
                  >
                    {t('importExport.formats.xlsx')}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleTemplateDownload(entity.name, 'csv')}
                    className="min-h-[44px] xl:min-h-0 px-2 py-1 text-xs text-pp-fg-soft hover:text-pp-accent hover:bg-pp-accent-soft rounded transition-colors"
                    title={t('importExport.downloadCsvTemplate')}
                  >
                    {t('importExport.formats.csv')}
                  </button>
                  <button
                    type="button"
                    onClick={openImport}
                    className="min-h-[44px] xl:min-h-0 px-2.5 py-1 text-xs font-medium text-pp-success bg-pp-success-soft rounded hover:bg-pp-success-soft/80 transition-colors"
                  >
                    {t('importExport.importAction')}
                  </button>
                </div>
              </div>
              )
            })}
          </div>
        </div>

        {/* Export Section */}
        <div className="bg-pp-surface border border-pp-border rounded">
          <div className="p-4 border-b border-pp-border">
            <div className="flex items-center gap-2">
              <div className="p-1.5 bg-pp-info-soft rounded">
                <ArrowDownToLine size={18} className="text-pp-info" aria-hidden="true" />
              </div>
              <div>
                <h2 className="font-semibold text-pp-fg">{t('importExport.exportData')}</h2>
                <p className="text-xs text-pp-fg-muted">{t('importExport.exportDescription')}</p>
              </div>
            </div>
          </div>
          <div className="p-4 space-y-3 list-container-lg overflow-y-auto">
            {exportableEntities.map((entity) => {
              const exportableFieldCount = entity.fields.filter(f => !f.importOnly).length

              return (
              <div
                key={entity.name}
                className="flex items-center justify-between gap-2 p-3 rounded border border-pp-border hover:bg-pp-surface-2 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className={`p-1.5 rounded shrink-0 ${entityIcons[entity.name] || 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                    <FileSpreadsheet size={16} aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-pp-fg truncate">
                      {entityLabel(entity.name, entity.label)}
                    </p>
                    <p className="text-xs text-pp-fg-muted">
                      {t('importExport.exportFields', {
                        count: exportableFieldCount,
                        countText: String(exportableFieldCount),
                      })}
                      {entity.children && entity.children.length > 0 && (
                        <span className="ms-1 text-pp-accent">{t('importExport.lineItems')}</span>
                      )}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleExport(entity.name)}
                  className="min-h-[44px] xl:min-h-0 px-2.5 py-1 text-xs font-medium text-pp-info bg-pp-info-soft rounded hover:bg-pp-info-soft/80 transition-colors shrink-0"
                >
                  {t('importExport.exportAction')}
                </button>
              </div>
              )
            })}
          </div>
        </div>
      </div>

      {/* Recent Activity */}
      <div className="bg-pp-surface border border-pp-border rounded">
        <div className="p-4 border-b border-pp-border">
          <div className="flex items-center gap-2">
            <div className="p-1.5 bg-pp-surface-2 rounded">
              <Clock size={18} className="text-pp-fg-soft" aria-hidden="true" />
            </div>
            <div>
              <h2 className="font-semibold text-pp-fg">{t('importExport.activity.title')}</h2>
              <p className="text-xs text-pp-fg-muted">{t('importExport.activity.subtitle')}</p>
            </div>
          </div>
        </div>
        <div className="divide-y divide-pp-border">
          {loadingActivity ? (
            <div className="p-8 text-center text-pp-fg-muted text-sm">{t('importExport.activity.loading')}</div>
          ) : recentActivity.length === 0 ? (
            <div className="p-8 text-center">
              <FileSpreadsheet size={32} className="mx-auto text-pp-border-strong mb-2" aria-hidden="true" />
              <p className="text-sm text-pp-fg-muted">{t('importExport.activity.emptyTitle')}</p>
              <p className="text-xs text-pp-fg-muted mt-1">{t('importExport.activity.emptyDescription')}</p>
            </div>
          ) : (
            recentActivity.map((log) => {
              const metadata = (log.metadata || {}) as Record<string, unknown>
              const skippedCount = metadata.skipped !== undefined ? Number(metadata.skipped) : null
              const rowCount = metadata.rowCount !== undefined ? String(metadata.rowCount) : null

              return (
              <div key={log.id} className="px-4 py-3 flex items-center gap-3">
                <div className={`p-1.5 rounded shrink-0 ${
                  log.action === 'import'
                    ? 'bg-pp-success-soft'
                    : 'bg-pp-info-soft'
                }`}>
                  {log.action === 'import' ? (
                    <ArrowUpFromLine size={14} className="text-pp-success" aria-hidden="true" />
                  ) : (
                    <ArrowDownToLine size={14} className="text-pp-info" aria-hidden="true" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-pp-fg truncate">
                    {log.description || (log.action === 'import'
                      ? t('importExport.activity.importedFallback', { entity: log.entityType })
                      : t('importExport.activity.exportedFallback', { entity: log.entityType }))}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-pp-fg-muted">
                    <span>{formatting.formatCivilDate(log.createdAt)}</span>
                    <span>{formatting.formatWallTime(log.createdAt)}</span>
                    {log.metadata && (
                      <>
                        {metadata.format && (
                          <span className="px-1.5 py-0.5 bg-pp-surface-2 rounded text-[10px] uppercase">
                            {String(metadata.format)}
                          </span>
                        )}
                        {metadata.imported !== undefined && (
                          <span className="flex items-center gap-0.5">
                            <CheckCircle2 size={10} className="text-pp-success" aria-hidden="true" />
                            {String(metadata.imported)}
                          </span>
                        )}
                        {skippedCount !== null && skippedCount > 0 && (
                          <span className="flex items-center gap-0.5">
                            <AlertTriangle size={10} className="text-pp-warning" aria-hidden="true" />
                            {t('importExport.activity.skipped', {
                              count: skippedCount,
                              countText: String(metadata.skipped),
                            })}
                          </span>
                        )}
                        {rowCount !== null && (
                          <span>
                            {t('importExport.activity.rows', {
                              count: Number(rowCount),
                              countText: rowCount,
                            })}
                          </span>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
              )
            })
          )}
        </div>
      </div>

      {/* Export Dialog */}
      <ExportDialog
        isOpen={showExportDialog}
        onClose={closeExport}
        entity={exportEntity || 'items'}
        currentFilters={{}}
      />

      {/* Import Wizard */}
      <ImportWizard
        isOpen={showImportWizard}
        onClose={closeImport}
        onComplete={fetchActivity}
      />
    </div>
  )
}
