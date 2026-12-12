'use client'

import { useState, useEffect, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { Download, FileSpreadsheet, FileText, Check, Filter, Calendar } from 'lucide-react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/toast'
import { getEntityConfig, getExportFields } from '@/lib/import-export/entity-config'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { errorContractHeaders } from '@/lib/errors/contract'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { touchCheckboxSmall, touchCheckboxMarkSmall } from '@/components/ui/touch-target'

// Entities that support date range filtering
const DATE_FILTERABLE_ENTITIES = new Set([
  'sales', 'purchases', 'purchase-orders', 'sales-orders', 'work-orders',
  'stock-movements', 'appointments', 'activity-logs', 'restaurant-orders',
  'waste-log', 'refunds',
])

// Human-readable labels for filter keys
const FILTER_LABELS: Record<string, string> = {
  search: 'Search',
  status: 'Status',
  categoryId: 'Category',
  supplierId: 'Supplier',
  warehouseId: 'Warehouse',
  type: 'Type',
  referenceType: 'Reference Type',
  orderType: 'Order Type',
  action: 'Action',
  entityType: 'Entity Type',
  startDate: 'From',
  endDate: 'To',
  dateFrom: 'From',
  dateTo: 'To',
}

interface ExportDialogProps {
  isOpen: boolean
  onClose: () => void
  entity: string
  currentFilters?: Record<string, string>
}

export function ExportDialog({ isOpen, onClose, entity, currentFilters }: ExportDialogProps) {
  const t = useTranslations('importExport')
  const { describe, describeNetwork } = useErrorDisplay()
  const [format, setFormat] = useState<'csv' | 'xlsx'>('xlsx')
  const [selectedFields, setSelectedFields] = useState<Set<string>>(new Set())
  const [applyFilters, setApplyFilters] = useState(true)
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [rowCount, setRowCount] = useState<number | null>(null)
  const [totalCount, setTotalCount] = useState<number | null>(null)
  const [loading, setLoading] = useState(false)
  const [exporting, setExporting] = useState(false)

  const company = useCompanyOptional()
  const entityConfig = getEntityConfig(entity)
  const exportFields = entityConfig ? getExportFields(entityConfig, company?.businessType) : []
  const hasDateField = DATE_FILTERABLE_ENTITIES.has(entity)

  // Initialize when dialog opens
  useEffect(() => {
    if (isOpen && exportFields.length > 0) {
      setSelectedFields(new Set(exportFields.map(f => f.key)))
      // Pre-fill date range from page filters if available
      setStartDate(currentFilters?.startDate || currentFilters?.dateFrom || '')
      setEndDate(currentFilters?.endDate || currentFilters?.dateTo || '')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, entity])

  // Build the full set of active filters for the API
  const buildFilterParams = useCallback(() => {
    const params = new URLSearchParams({ entity, countOnly: 'true' })

    if (applyFilters && currentFilters) {
      for (const [key, value] of Object.entries(currentFilters)) {
        if (value && key !== 'startDate' && key !== 'endDate' && key !== 'dateFrom' && key !== 'dateTo') {
          params.set(key, value)
        }
      }
    }

    // Date range (from dialog inputs, which may be pre-filled from page)
    if (startDate) params.set('startDate', startDate)
    if (endDate) params.set('endDate', endDate)

    return params
  }, [entity, applyFilters, currentFilters, startDate, endDate])

  const fetchCount = useCallback(async () => {
    if (!entityConfig) return
    setLoading(true)
    try {
      const params = buildFilterParams()
      const res = await fetch(`/api/export?${params}`, {
        headers: errorContractHeaders(),
      })
      if (res.ok) {
        const data = await res.json()
        setRowCount(data.count)
        setTotalCount(data.totalCount ?? data.count)
      }
    } catch {
      // silent
    } finally {
      setLoading(false)
    }
  }, [entityConfig, buildFilterParams])

  useEffect(() => {
    if (isOpen) fetchCount()
  }, [isOpen, applyFilters, startDate, endDate, fetchCount])

  function toggleField(key: string) {
    const next = new Set(selectedFields)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    setSelectedFields(next)
  }

  function selectAll() {
    setSelectedFields(new Set(exportFields.map(f => f.key)))
  }

  function clearAll() {
    setSelectedFields(new Set())
  }

  async function handleExport() {
    if (selectedFields.size === 0) {
      toast.error(t('export.selectColumnError'))
      return
    }

    setExporting(true)
    try {
      const params = new URLSearchParams({
        entity,
        format,
        fields: Array.from(selectedFields).join(','),
      })

      if (applyFilters && currentFilters) {
        for (const [key, value] of Object.entries(currentFilters)) {
          if (value && key !== 'startDate' && key !== 'endDate' && key !== 'dateFrom' && key !== 'dateTo') {
            params.set(key, value)
          }
        }
      }

      if (startDate) params.set('startDate', startDate)
      if (endDate) params.set('endDate', endDate)

      const res = await fetch(`/api/export?${params}`, {
        headers: errorContractHeaders(),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        const descriptor = resolveErrorDescriptor(body)
        toast.error(descriptor ? describe(descriptor) : t('export.failed'))
        return
      }

      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      const disposition = res.headers.get('Content-Disposition')
      const fileNameMatch = disposition?.match(/filename="(.+)"/)
      a.download = fileNameMatch?.[1] || `${entity}_export.${format}`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      URL.revokeObjectURL(url)

      const exportedCount = res.headers.get('X-Row-Count')
      const parsedExportedCount = exportedCount !== null ? Number(exportedCount) : NaN
      toast.success(
        exportedCount
          ? t('export.successCount', {
              count: Number.isFinite(parsedExportedCount) ? parsedExportedCount : 0,
              countText: exportedCount,
            })
          : t('export.success'),
      )
      onClose()
    } catch {
      toast.error(describeNetwork())
    } finally {
      setExporting(false)
    }
  }

  if (!entityConfig) return null

  const entityKey = `entities.${entityConfig.name}` as Parameters<typeof t.has>[0]
  const entityLabel = t.has(entityKey) ? t(entityKey) : entityConfig.label

  /**
   * The name of a column in the language of the screen. The registry of the
   * entities keeps its own label, so the label of the screen is used when the
   * namespace has no key for this column.
   */
  const columnLabel = (key: string, fallback: string): string => {
    const labelKey = `export.columnLabels.${key}` as Parameters<typeof t.has>[0]
    return t.has(labelKey) ? t(labelKey) : fallback
  }

  // Determine active filters for display
  const activePageFilters = currentFilters
    ? Object.entries(currentFilters).filter(([k, v]) => v && k !== 'startDate' && k !== 'endDate' && k !== 'dateFrom' && k !== 'dateTo')
    : []
  const hasPageFilters = activePageFilters.length > 0
  const hasDateRange = !!(startDate || endDate)
  const isFiltered = (applyFilters && hasPageFilters) || hasDateRange

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={t('export.title', { entity: entityLabel })}
      size="lg"
      footer={
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 w-full">
          <div className="text-sm text-pp-fg-muted">
            {loading ? (
              <span className="flex items-center gap-1.5">
                <div className="w-3 h-3 border-2 border-pp-border border-t-pp-border-strong rounded-full animate-spin" />
                {t('export.counting')}
              </span>
            ) : rowCount !== null ? (
              isFiltered && totalCount !== null && totalCount !== rowCount ? (
                <span>
                  {t.rich('export.filteredCount', {
                    count: rowCount,
                    countText: rowCount.toLocaleString(),
                    total: totalCount.toLocaleString(),
                    strong: (chunks) => <strong className="text-pp-fg">{chunks}</strong>,
                  })}
                  <span className="ms-1 text-xs text-pp-primary">{t('export.filteredTag')}</span>
                </span>
              ) : (
                <span>
                  {t.rich('export.totalCount', {
                    count: rowCount,
                    countText: rowCount.toLocaleString(),
                    strong: (chunks) => <strong className="text-pp-fg">{chunks}</strong>,
                  })}
                </span>
              )
            ) : ''}
          </div>
          <div className="flex flex-wrap gap-2 justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-fg-soft bg-pp-surface-2 border-pp-border hover:bg-pp-surface-3 dark:bg-pp-surface-2 dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-3 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
            >
              {t('export.cancel')}
            </Button>
            <Button
              type="button"
              onClick={handleExport}
              disabled={exporting || selectedFields.size === 0}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-primary-fg bg-pp-primary hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              {exporting ? (
                <>
                  <div className="w-4 h-4 border-2 border-pp-primary-fg/30 border-t-pp-primary-fg rounded-full animate-spin" />
                  {t('export.exporting')}
                </>
              ) : (
                <>
                  <Download size={16} />
                  {rowCount !== null
                    ? t('export.exportCount', { count: rowCount, countText: rowCount.toLocaleString() })
                    : t('export.exportButton')}
                </>
              )}
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Format Selection */}
        <div>
          <label className="block text-sm font-medium text-pp-fg-soft mb-2">{t('export.format')}</label>
          <div className="flex flex-col sm:flex-row gap-3">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setFormat('xlsx')}
              className={`h-auto min-h-[44px] xl:min-h-0 flex items-center gap-2 px-4 py-2.5 rounded border-2 transition-all ${
                format === 'xlsx'
                  ? 'border-pp-primary bg-pp-info-soft text-pp-primary'
                  : 'border-pp-border hover:border-pp-border'
              }`}
            >
              <FileSpreadsheet size={18} />
              <div className="text-start">
                <div className="text-sm font-medium">{t('export.excelTitle')}</div>
                <div className="text-xs text-pp-fg-muted">{t('export.excelDesc')}</div>
              </div>
              {format === 'xlsx' && <Check size={16} className="ms-2 text-pp-primary" />}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setFormat('csv')}
              className={`h-auto min-h-[44px] xl:min-h-0 flex items-center gap-2 px-4 py-2.5 rounded border-2 transition-all ${
                format === 'csv'
                  ? 'border-pp-primary bg-pp-info-soft text-pp-primary'
                  : 'border-pp-border hover:border-pp-border'
              }`}
            >
              <FileText size={18} />
              <div className="text-start">
                <div className="text-sm font-medium">{t('export.csvTitle')}</div>
                <div className="text-xs text-pp-fg-muted">{t('export.csvDesc')}</div>
              </div>
              {format === 'csv' && <Check size={16} className="ms-2 text-pp-primary" />}
            </Button>
          </div>
        </div>

        {/* Column Selection */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <label className="text-sm font-medium text-pp-fg-soft">
              {t('export.columns', { selected: selectedFields.size, total: exportFields.length })}
            </label>
            <div className="flex gap-2">
              <Button type="button" variant="ghost" onClick={selectAll} className="h-auto min-h-[44px] xl:min-h-0 px-1 text-xs text-pp-primary hover:underline">{t('export.selectAll')}</Button>
              <Button type="button" variant="ghost" onClick={clearAll} className="h-auto min-h-[44px] xl:min-h-0 px-1 text-xs text-pp-fg-muted hover:underline">{t('export.clearAll')}</Button>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-1.5 max-h-48 overflow-y-auto p-2 bg-pp-surface-2 rounded border border-pp-border">
            {exportFields.map(field => {
              const label = columnLabel(field.key, field.label)
              return (
                <label
                  key={field.key}
                  className="flex items-center gap-2 px-2 py-1.5 min-h-[44px] xl:min-h-0 rounded hover:bg-pp-surface cursor-pointer"
                >
                  <Checkbox
                    checked={selectedFields.has(field.key)}
                    onCheckedChange={(checked) => {
                      // The mixed state of the SDK means neither chosen nor
                      // refused, so the field leaves the selection.
                      const isChecked = checked === true
                      if (isChecked !== selectedFields.has(field.key)) toggleField(field.key)
                    }}
                    aria-label={label}
                    className={touchCheckboxSmall}
                  >
                    <CheckboxIndicator className={touchCheckboxMarkSmall}>
                      <Check size={12} className="text-pp-primary-fg" aria-hidden="true" />
                    </CheckboxIndicator>
                  </Checkbox>
                  <span className="text-xs text-pp-fg-soft truncate">{label}</span>
                </label>
              )
            })}
          </div>
        </div>

        {/* Filters Section */}
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <Filter size={14} className="text-pp-fg-muted" />
            <label className="text-sm font-medium text-pp-fg-soft">{t('export.filters')}</label>
            {isFiltered && (
              <span className="px-1.5 py-0.5 text-[10px] font-medium bg-pp-info-soft text-pp-primary rounded-full">
                {t('export.filtersActive')}
              </span>
            )}
          </div>

          {/* Page filters toggle */}
          {hasPageFilters && (
            <div className="p-3 bg-pp-surface-2 rounded border border-pp-border">
              <label className="flex items-center gap-2 cursor-pointer">
                <Checkbox
                  checked={applyFilters}
                  onCheckedChange={(checked) => setApplyFilters(checked === true)}
                  aria-label={t('export.applyPageFilters')}
                  className={touchCheckboxSmall}
                >
                  <CheckboxIndicator className={touchCheckboxMarkSmall}>
                    <Check size={12} className="text-pp-primary-fg" aria-hidden="true" />
                  </CheckboxIndicator>
                </Checkbox>
                <span className="text-sm text-pp-fg-soft">{t('export.applyPageFilters')}</span>
              </label>
              {applyFilters && (
                <div className="mt-2 ms-6 flex flex-wrap gap-1.5">
                  {activePageFilters.map(([key, value]) => {
                    const hasKnownFilter = Object.hasOwn(FILTER_LABELS, key)
                    const filterKey = `export.filterLabels.${key}` as Parameters<typeof t.has>[0]
                    const label = hasKnownFilter && t.has(filterKey)
                      ? t(filterKey)
                      : (hasKnownFilter ? FILTER_LABELS[key] : key)
                    return (
                      <span key={key} className="inline-flex items-center gap-1 px-2 py-0.5 text-xs bg-pp-info-soft text-pp-primary rounded">
                        <span className="font-medium">{label}:</span>
                        <span>{value}</span>
                      </span>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {/* Date Range */}
          {hasDateField && (
            <div className="p-3 bg-pp-surface-2 rounded border border-pp-border">
              <div className="flex items-center gap-2 mb-2">
                <Calendar size={14} className="text-pp-fg-muted" />
                <span className="text-sm text-pp-fg-soft">{t('export.dateRange')}</span>
                {(startDate || endDate) && (
                  <button
                    type="button"
                    onClick={() => { setStartDate(''); setEndDate('') }}
                    className="ms-auto min-h-[44px] xl:min-h-0 px-1 text-xs text-pp-fg-muted hover:text-pp-danger"
                  >
                    {t('export.clear')}
                  </button>
                )}
              </div>
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <Input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="h-auto min-h-[44px] xl:min-h-0 flex-1 px-2.5 py-1.5 text-[16px] sm:text-[16px] md:text-sm border-pp-border rounded bg-pp-surface text-pp-fg focus-visible:ring-1 focus-visible:ring-pp-ring dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:border-pp-primary"
                  placeholder={t('export.startDate')}
                />
                <span className="text-xs text-pp-fg-muted">{t('export.to')}</span>
                <Input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="h-auto min-h-[44px] xl:min-h-0 flex-1 px-2.5 py-1.5 text-[16px] sm:text-[16px] md:text-sm border-pp-border rounded bg-pp-surface text-pp-fg focus-visible:ring-1 focus-visible:ring-pp-ring dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:border-pp-primary"
                  placeholder={t('export.endDate')}
                />
              </div>
              {!startDate && !endDate && (
                <p className="text-xs text-pp-fg-muted mt-1.5">{t('export.leaveEmptyDates')}</p>
              )}
            </div>
          )}

          {/* No filters message */}
          {!hasPageFilters && !hasDateField && (
            <p className="text-xs text-pp-fg-muted ps-5">{t('export.noFilters')}</p>
          )}
        </div>
      </div>
    </Modal>
  )
}
