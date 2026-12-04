'use client'

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import {
  Home, ChevronRight, Download, Upload, FileSpreadsheet,
  ArrowDownToLine, ArrowUpFromLine, Clock, CheckCircle2, AlertTriangle,
} from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { Button } from '@/components/ui/button'
import { ExportDialog } from '@/components/import-export/ExportDialog'
import { ImportWizard } from '@/components/import-export/ImportWizard'
import { useExport } from '@/hooks/useExport'
import { useImport } from '@/hooks/useImport'
import { getImportableEntities, getExportableEntities } from '@/lib/import-export/entity-config'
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
  const { tenantSlug } = useCompany()
  const { showExportDialog, openExport, closeExport } = useExport()
  const { showImportWizard, openImport, closeImport } = useImport()
  const [exportEntity, setExportEntity] = useState('')
  const [recentActivity, setRecentActivity] = useState<ActivityLog[]>([])
  const [loadingActivity, setLoadingActivity] = useState(true)

  const importableEntities = getImportableEntities()
  const exportableEntities = getExportableEntities()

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
      <nav className="flex items-center gap-1.5 text-sm text-pp-fg-muted">
        <Link href={`/c/${tenantSlug}`} className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 hover:text-pp-fg-soft transition-colors" aria-label="Home">
          <Home size={14} />
        </Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <Link href={`/c/${tenantSlug}/settings`} className="hover:text-pp-fg-soft transition-colors">
          Settings
        </Link>
        <ChevronRight size={14} className="rtl:-scale-x-100" />
        <span className="text-pp-fg font-medium">Import / Export</span>
      </nav>

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-pp-fg">Import / Export Data</h1>
          <p className="text-sm text-pp-fg-muted mt-1">
            Bulk import data from CSV/Excel files or export your data for backup and analysis
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={openImport}
            className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-pp-fg-soft bg-pp-surface border-pp-border-strong rounded hover:bg-pp-surface-2 shadow-none active:bg-pp-surface-3 dark:bg-pp-surface dark:text-pp-fg-soft dark:border-pp-border-strong dark:hover:bg-pp-surface-2 transition-colors"
          >
            <Upload size={16} />
            Import Data
          </Button>
          <Button
            type="button"
            onClick={() => handleExport('')}
            className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-pp-primary-fg bg-pp-primary rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover transition-colors"
          >
            <Download size={16} />
            Export Data
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Import Section */}
        <div className="bg-pp-surface border border-pp-border rounded">
          <div className="p-4 border-b border-pp-border">
            <div className="flex items-center gap-2">
              <div className="p-1.5 bg-pp-success-soft rounded">
                <ArrowUpFromLine size={18} className="text-pp-success" />
              </div>
              <div>
                <h2 className="font-semibold text-pp-fg">Import Data</h2>
                <p className="text-xs text-pp-fg-muted">Upload CSV or Excel files to create/update records</p>
              </div>
            </div>
          </div>
          <div className="p-4 space-y-3">
            {importableEntities.map((entity) => (
              <div
                key={entity.name}
                className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 p-3 rounded border border-pp-border hover:bg-pp-surface-2 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className={`p-1.5 rounded shrink-0 ${entityIcons[entity.name] || 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                    <FileSpreadsheet size={16} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-pp-fg truncate">{entity.label}</p>
                    <p className="text-xs text-pp-fg-muted">
                      {entity.fields.filter(f => !f.exportOnly).length} importable fields
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleTemplateDownload(entity.name, 'xlsx')}
                    className="min-h-[44px] xl:min-h-0 px-2 py-1 text-xs text-pp-fg-soft hover:text-pp-accent hover:bg-pp-accent-soft rounded transition-colors"
                    title="Download Excel template"
                  >
                    XLSX
                  </button>
                  <button
                    type="button"
                    onClick={() => handleTemplateDownload(entity.name, 'csv')}
                    className="min-h-[44px] xl:min-h-0 px-2 py-1 text-xs text-pp-fg-soft hover:text-pp-accent hover:bg-pp-accent-soft rounded transition-colors"
                    title="Download CSV template"
                  >
                    CSV
                  </button>
                  <button
                    type="button"
                    onClick={openImport}
                    className="min-h-[44px] xl:min-h-0 px-2.5 py-1 text-xs font-medium text-pp-success bg-pp-success-soft rounded hover:bg-pp-success-soft/80 transition-colors"
                  >
                    Import
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Export Section */}
        <div className="bg-pp-surface border border-pp-border rounded">
          <div className="p-4 border-b border-pp-border">
            <div className="flex items-center gap-2">
              <div className="p-1.5 bg-pp-info-soft rounded">
                <ArrowDownToLine size={18} className="text-pp-info" />
              </div>
              <div>
                <h2 className="font-semibold text-pp-fg">Export Data</h2>
                <p className="text-xs text-pp-fg-muted">Download your data as CSV or Excel files</p>
              </div>
            </div>
          </div>
          <div className="p-4 space-y-3 list-container-lg overflow-y-auto">
            {exportableEntities.map((entity) => (
              <div
                key={entity.name}
                className="flex items-center justify-between gap-2 p-3 rounded border border-pp-border hover:bg-pp-surface-2 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className={`p-1.5 rounded shrink-0 ${entityIcons[entity.name] || 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                    <FileSpreadsheet size={16} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-pp-fg truncate">{entity.label}</p>
                    <p className="text-xs text-pp-fg-muted">
                      {entity.fields.filter(f => !f.importOnly).length} fields
                      {entity.children && entity.children.length > 0 && (
                        <span className="ms-1 text-pp-accent">+ line items</span>
                      )}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleExport(entity.name)}
                  className="min-h-[44px] xl:min-h-0 px-2.5 py-1 text-xs font-medium text-pp-info bg-pp-info-soft rounded hover:bg-pp-info-soft/80 transition-colors shrink-0"
                >
                  Export
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Recent Activity */}
      <div className="bg-pp-surface border border-pp-border rounded">
        <div className="p-4 border-b border-pp-border">
          <div className="flex items-center gap-2">
            <div className="p-1.5 bg-pp-surface-2 rounded">
              <Clock size={18} className="text-pp-fg-soft" />
            </div>
            <div>
              <h2 className="font-semibold text-pp-fg">Recent Activity</h2>
              <p className="text-xs text-pp-fg-muted">Last 20 import/export operations</p>
            </div>
          </div>
        </div>
        <div className="divide-y divide-pp-border">
          {loadingActivity ? (
            <div className="p-8 text-center text-pp-fg-muted text-sm">Loading activity...</div>
          ) : recentActivity.length === 0 ? (
            <div className="p-8 text-center">
              <FileSpreadsheet size={32} className="mx-auto text-pp-border-strong mb-2" />
              <p className="text-sm text-pp-fg-muted">No import/export activity yet</p>
              <p className="text-xs text-pp-fg-muted mt-1">Activity will appear here after your first import or export</p>
            </div>
          ) : (
            recentActivity.map((log) => (
              <div key={log.id} className="px-4 py-3 flex items-center gap-3">
                <div className={`p-1.5 rounded shrink-0 ${
                  log.action === 'import'
                    ? 'bg-pp-success-soft'
                    : 'bg-pp-info-soft'
                }`}>
                  {log.action === 'import' ? (
                    <ArrowUpFromLine size={14} className="text-pp-success" />
                  ) : (
                    <ArrowDownToLine size={14} className="text-pp-info" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-pp-fg truncate">
                    {log.description || `${log.action === 'import' ? 'Imported' : 'Exported'} ${log.entityType}`}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-pp-fg-muted">
                    <span>{new Date(log.createdAt).toLocaleDateString()}</span>
                    <span>{new Date(log.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                    {log.metadata && (
                      <>
                        {(log.metadata as Record<string, unknown>).format && (
                          <span className="px-1.5 py-0.5 bg-pp-surface-2 rounded text-[10px] uppercase">
                            {String((log.metadata as Record<string, unknown>).format)}
                          </span>
                        )}
                        {(log.metadata as Record<string, unknown>).imported !== undefined && (
                          <span className="flex items-center gap-0.5">
                            <CheckCircle2 size={10} className="text-pp-success" />
                            {String((log.metadata as Record<string, unknown>).imported)}
                          </span>
                        )}
                        {(log.metadata as Record<string, unknown>).skipped !== undefined && Number((log.metadata as Record<string, unknown>).skipped) > 0 && (
                          <span className="flex items-center gap-0.5">
                            <AlertTriangle size={10} className="text-pp-warning" />
                            {String((log.metadata as Record<string, unknown>).skipped)} skipped
                          </span>
                        )}
                        {(log.metadata as Record<string, unknown>).rowCount !== undefined && (
                          <span>{String((log.metadata as Record<string, unknown>).rowCount)} rows</span>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            ))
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
