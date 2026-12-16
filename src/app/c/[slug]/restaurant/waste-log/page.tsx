'use client'

import { useTranslations } from 'next-intl'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useFormatting } from '@/hooks/useFormatting'
import { useState, useCallback, useEffect } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { Plus, Trash2, Calendar, TrendingDown, DollarSign, AlertTriangle, Download } from 'lucide-react'
import { usePaginatedData, useRealtimeData, useCurrency } from '@/hooks'
import { useExport } from '@/hooks/useExport'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { Pagination } from '@/components/ui/pagination'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { FormInput, FormLabel, FormSelect, FormTextarea } from '@/components/ui/form-elements'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { EmptyState, Button } from '@/components/ui'
import { ExportDialog } from '@/components/import-export/ExportDialog'

// ============================================
// TYPES
// ============================================

interface WasteEntry {
  id: string
  itemId: string
  item: { name: string } | null
  quantity: string
  unit: string
  reason: string
  notes: string | null
  costAmount: string | null
  recordedBy: string | null
  recordedByUser: { fullName: string | null } | null
  recordedAt: string
}

interface WasteSummary {
  todayCount: number
  todayCost: string
  weekCount: number
  weekCost: string
  totalCost: string
}

interface WasteFormData {
  itemId: string
  itemName: string
  quantity: string
  unit: string
  reason: string
  notes: string
}

interface ItemOption {
  value: string
  label: string
  data?: {
    costPrice?: string
    unit?: string
  }
}

const WASTE_REASONS = [
  'Expired',
  'Damaged',
  'Overproduction',
  'Preparation Waste',
  'Quality Issue',
  'Other',
]

const INITIAL_FORM_DATA: WasteFormData = {
  itemId: '',
  itemName: '',
  quantity: '',
  unit: 'piece',
  reason: 'Expired',
  notes: '',
}

const WASTE_UNITS = [
  'piece', 'kg', 'g', 'L', 'mL', 'portion', 'serving', 'batch', 'cup', 'oz', 'lb',
]

// ============================================
// MAIN COMPONENT
// ============================================

export default function WasteLogPage() {
  const moneyLocale = useMoneyLocale()
  const formatting = useFormatting()
  const t = useTranslations('restaurant')
  const tNav = useTranslations('nav')
  const { describe, describeStatus } = useErrorDisplay()
  const { currency } = useCurrency()
  const { showExportDialog, openExport, closeExport } = useExport()
  const [showLogModal, setShowLogModal] = useState(false)
  const [formData, setFormData] = useState<WasteFormData>(INITIAL_FORM_DATA)
  const [saving, setSaving] = useState(false)

  // Summary state
  const [summary, setSummary] = useState<WasteSummary>({
    todayCount: 0,
    todayCost: '0',
    weekCount: 0,
    weekCost: '0',
    totalCost: '0',
  })
  const [loadingSummary, setLoadingSummary] = useState(true)

  // Date range filter
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')

  // Item search state
  const [itemSearchQuery, setItemSearchQuery] = useState('')
  const [itemSearchResults, setItemSearchResults] = useState<ItemOption[]>([])
  const [searchingItems, setSearchingItems] = useState(false)
  const [showItemDropdown, setShowItemDropdown] = useState(false)

  // Build additional params for date filtering
  const additionalParams: Record<string, string> = {}
  if (dateFrom) additionalParams.dateFrom = dateFrom
  if (dateTo) additionalParams.dateTo = dateTo

  const {
    data: wasteEntries,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
    setAdditionalParams,
  } = usePaginatedData<WasteEntry>({
    endpoint: '/api/waste-log',
    entityType: 'waste-log',
    storageKey: 'waste-log-page-size',
    additionalParams,
  })

  // ============================================
  // FETCH SUMMARY
  // ============================================

  const fetchSummary = useCallback(async () => {
    try {
      const res = await fetch('/api/waste-log/summary')
      if (res.ok) {
        const data = await res.json()
        setSummary(data)
      }
    } catch (error) {
      console.error('Error fetching waste summary:', error)
    } finally {
      setLoadingSummary(false)
    }
  }, [])

  useEffect(() => {
    fetchSummary()
  }, [fetchSummary])

  // Realtime updates for summary
  useRealtimeData(fetchSummary, {
    entityType: 'waste-log',
    refreshOnMount: false,
  })

  // ============================================
  // ITEM SEARCH
  // ============================================

  const searchItems = useCallback(async (query: string) => {
    if (!query.trim()) {
      setItemSearchResults([])
      return
    }
    setSearchingItems(true)
    try {
      const params = new URLSearchParams({ pageSize: '15', search: query })
      const res = await fetch(`/api/items?${params}`)
      if (res.ok) {
        const result = await res.json()
        const data = result.data || result
        setItemSearchResults(
          data.map((item: { id: string; name: string; costPrice?: string; unit?: string }) => ({
            value: item.id,
            label: item.name,
            data: { costPrice: item.costPrice, unit: item.unit },
          }))
        )
      }
    } catch (error) {
      console.error('Error searching items:', error)
    } finally {
      setSearchingItems(false)
    }
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => {
      if (itemSearchQuery) {
        searchItems(itemSearchQuery)
        setShowItemDropdown(true)
      } else {
        setItemSearchResults([])
        setShowItemDropdown(false)
      }
    }, 300)
    return () => clearTimeout(timer)
  }, [itemSearchQuery, searchItems])

  // ============================================
  // HANDLERS
  // ============================================

  function handleOpenLog() {
    setFormData(INITIAL_FORM_DATA)
    setItemSearchQuery('')
    setItemSearchResults([])
    setShowItemDropdown(false)
    setShowLogModal(true)
  }

  function handleCloseLog() {
    setShowLogModal(false)
    setFormData(INITIAL_FORM_DATA)
    setItemSearchQuery('')
  }

  function handleSelectItem(option: ItemOption) {
    setFormData(prev => ({
      ...prev,
      itemId: option.value,
      itemName: option.label,
      unit: option.data?.unit || prev.unit,
    }))
    setItemSearchQuery(option.label)
    setShowItemDropdown(false)
  }

  function handleDateFilterApply() {
    const params: Record<string, string> = {}
    if (dateFrom) params.dateFrom = dateFrom
    if (dateTo) params.dateTo = dateTo
    setAdditionalParams(params)
  }

  function handleClearDateFilter() {
    setDateFrom('')
    setDateTo('')
    setAdditionalParams({})
  }

  async function handleLogWaste(e: React.FormEvent) {
    e.preventDefault()

    if (!formData.itemId) {
      toast.error(t('waste.form.selectItem'))
      return
    }
    if (!formData.quantity || parseFloat(formData.quantity) <= 0) {
      toast.error(t('waste.form.quantityPositive'))
      return
    }

    setSaving(true)
    try {
      const res = await fetch('/api/waste-log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          itemId: formData.itemId,
          quantity: parseFloat(formData.quantity),
          unit: formData.unit,
          reason: formData.reason,
          notes: formData.notes.trim() || null,
        }),
      })

      if (res.ok) {
        toast.success(t('waste.form.saved'))
        handleCloseLog()
        refresh()
        fetchSummary()
      } else {
        // The refusal of the server is read by its code, so the screen shows
        // the sentence of its own language and never the English prose of the
        // body.
        const data = await res.json().catch(() => null)
        const descriptor = resolveErrorDescriptor(data)
        toast.error(descriptor ? describe(descriptor) : describeStatus(res.status))
      }
    } catch (error) {
      console.error('Error logging waste:', error)
      toast.error(t('waste.form.failed'))
    } finally {
      setSaving(false)
    }
  }

  // ============================================
  // HELPERS
  // ============================================

  /** The label of a stored reason; the stored value itself stays English. */
  function reasonLabel(reason: string): string {
    switch (reason) {
      case 'Expired':
        return t('waste.reasons.expired')
      case 'Damaged':
        return t('waste.reasons.damaged')
      case 'Overproduction':
        return t('waste.reasons.overproduction')
      case 'Preparation Waste':
        return t('waste.reasons.preparation')
      case 'Quality Issue':
        return t('waste.reasons.quality')
      case 'Other':
        return t('waste.reasons.other')
      default:
        return reason
    }
  }

  /** The label of a stored unit; the units that are symbols stay as they are. */
  function unitLabel(unit: string): string {
    switch (unit) {
      case 'piece':
        return t('units.piece')
      case 'portion':
        return t('units.portion')
      case 'serving':
        return t('units.serving')
      case 'batch':
        return t('units.batch')
      case 'cup':
        return t('units.cup')
      default:
        return unit
    }
  }

  function getReasonBadgeColor(reason: string): string {
    switch (reason) {
      case 'Expired':
        return 'bg-pp-danger-soft text-pp-danger'
      case 'Damaged':
        return 'bg-pp-warning text-pp-primary-fg'
      case 'Overproduction':
        return 'bg-pp-warning-soft text-pp-warning'
      case 'Preparation Waste':
        return 'bg-pp-info-soft text-pp-info'
      case 'Quality Issue':
        return 'bg-pp-info text-pp-primary-fg'
      default:
        return 'bg-pp-surface-2 text-pp-fg-soft'
    }
  }

  // ============================================
  // RENDER
  // ============================================

  if (loading && wasteEntries.length === 0 && loadingSummary) {
    return <PageLoading text={t('waste.loading')} />
  }

  return (
    <ListPageLayout
      module={tNav('labels.restaurant')}
      moduleHref="/restaurant"
      title={tNav('labels.wasteLog')}
      actionContent={
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={openExport}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-fg-soft bg-pp-surface border border-pp-border-strong rounded hover:bg-pp-surface-2"
          >
            <Download size={16} />
            {t('waste.export')}
          </button>
          <button
            onClick={handleOpenLog}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
          >
            <Plus size={16} />
            {t('waste.logWaste')}
          </button>
        </div>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={() => { refresh(); fetchSummary() }}
      searchPlaceholder={t('waste.searchPlaceholder')}
    >
      <div className="flex-1 overflow-auto p-4 space-y-4">
        {/* Summary Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <div className="flex items-center gap-2 text-sm text-pp-fg-muted mb-1">
              <Trash2 size={14} />
              {t('waste.today')}
            </div>
            <div className="text-2xl font-bold text-pp-fg tabular-nums">
              {t('waste.entriesCount', { count: summary.todayCount, countText: formatting.formatCount(summary.todayCount) })}
            </div>
            <div className="text-sm font-medium text-pp-danger mt-1 tabular-nums">
              {t('waste.lost', { amount: displayMoney(summary.todayCost, currency, { symbol: true, locale: moneyLocale }) })}
            </div>
          </div>

          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <div className="flex items-center gap-2 text-sm text-pp-fg-muted mb-1">
              <TrendingDown size={14} />
              {t('waste.week')}
            </div>
            <div className="text-2xl font-bold text-pp-fg tabular-nums">
              {t('waste.entriesCount', { count: summary.weekCount, countText: formatting.formatCount(summary.weekCount) })}
            </div>
            <div className="text-sm font-medium text-pp-danger mt-1 tabular-nums">
              {t('waste.lost', { amount: displayMoney(summary.weekCost, currency, { symbol: true, locale: moneyLocale }) })}
            </div>
          </div>

          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <div className="flex items-center gap-2 text-sm text-pp-fg-muted mb-1">
              <DollarSign size={14} />
              {t('waste.totalCost')}
            </div>
            <div className="text-2xl font-bold text-pp-danger tabular-nums">
              {displayMoney(summary.totalCost, currency, { symbol: true, locale: moneyLocale })}
            </div>
          </div>
        </div>

        {/* Date Range Filter */}
        <div className="bg-pp-surface rounded border border-pp-border p-3 flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 text-sm text-pp-fg-soft">
            <Calendar size={14} />
            {t('waste.dateRange')}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="min-h-[44px] xl:min-h-0 px-2 py-1 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring"
            />
            <span className="text-pp-fg-muted">{t('waste.to')}</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="min-h-[44px] xl:min-h-0 px-2 py-1 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring"
            />
          </div>
          <button
            onClick={handleDateFilterApply}
            className="min-h-[44px] xl:min-h-0 px-3 py-1 text-sm font-medium bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover transition-colors"
          >
            {t('waste.apply')}
          </button>
          {(dateFrom || dateTo) && (
            <button
              onClick={handleClearDateFilter}
              className="min-h-[44px] xl:min-h-0 px-3 py-1 text-sm font-medium text-pp-fg-soft bg-pp-surface-2 rounded hover:bg-pp-surface-3 transition-colors"
            >
              {t('waste.clear')}
            </button>
          )}
        </div>

        {/* Waste Entries Table */}
        <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <caption className="sr-only">{t('waste.caption')}</caption>
            <thead className="bg-pp-surface-2 table-sticky-header">
              <tr>
                <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                  {t('waste.columns.date')}
                </th>
                <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                  {t('waste.columns.item')}
                </th>
                <th scope="col" className="px-4 py-3 text-end text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                  {t('waste.columns.quantity')}
                </th>
                <th scope="col" className="px-4 py-3 text-center text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                  {t('waste.columns.reason')}
                </th>
                <th scope="col" className="px-4 py-3 text-end text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                  {t('waste.columns.cost')}
                </th>
                <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">
                  {t('waste.columns.recordedBy')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pp-border">
              {wasteEntries.length === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <EmptyState
                      icon={<AlertTriangle size={24} />}
                      title={search ? t('waste.empty.noMatch') : t('waste.empty.title')}
                      description={search ? t('waste.empty.adjust') : t('waste.empty.hint')}
                      action={
                        !search && (
                          <Button
                            onClick={handleOpenLog}
                            size="sm"
                            className="h-auto min-h-[44px] xl:min-h-0 px-3 py-1.5 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
                          >
                            <Plus size={16} className="me-1" />
                            {t('waste.logWaste')}
                          </Button>
                        )
                      }
                    />
                  </td>
                </tr>
              ) : (
                wasteEntries.map((entry) => (
                  <tr key={entry.id} className="hover:bg-pp-surface-2">
                    <td className="px-4 py-3 text-sm text-pp-fg-soft whitespace-nowrap">
                      {formatting.formatInstant(entry.recordedAt)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-sm font-medium text-pp-fg">{entry.item?.name || t('recipeIngredient.unknownItem')}</div>
                      {entry.notes && (
                        <div className="text-xs text-pp-fg-muted truncate max-w-xs">
                          {entry.notes}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-sm text-pp-fg-soft text-end whitespace-nowrap tabular-nums">
                      {formatting.formatQuantity(entry.quantity)} {unitLabel(entry.unit)}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${getReasonBadgeColor(entry.reason)}`}>
                        {reasonLabel(entry.reason)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-sm font-medium text-pp-danger text-end whitespace-nowrap tabular-nums">
                      {entry.costAmount == null ? '—' : displayMoney(entry.costAmount, currency, { symbol: true, locale: moneyLocale })}
                    </td>
                    <td className="px-4 py-3 text-sm text-pp-fg-soft">
                      {entry.recordedByUser?.fullName || '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>

          <Pagination
            page={pagination.page}
            pageSize={pagination.pageSize}
            total={pagination.total}
            totalPages={pagination.totalPages}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            className="border-t border-pp-border px-4"
          />
        </div>
      </div>

      {/* Log Waste Modal */}
      <Modal
        isOpen={showLogModal}
        onClose={handleCloseLog}
        title={t('waste.logWaste')}
        size="md"
        footer={
          <ModalFooter>
            <Button
              type="button"
              variant="outline"
              onClick={handleCloseLog}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium text-pp-fg-soft bg-pp-surface border border-pp-border-strong rounded-md hover:bg-pp-surface-2 active:bg-pp-surface-3 shadow-none transition-colors dark:bg-pp-surface dark:text-pp-fg-soft dark:border-pp-border-strong dark:hover:bg-pp-surface-2"
            >
              {t('waste.cancel')}
            </Button>
            <Button
              type="button"
              onClick={handleLogWaste}
              variant="default"
              disabled={saving || !formData.itemId || !formData.quantity}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium bg-pp-primary text-pp-primary-fg rounded-md hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {saving ? t('waste.logging') : t('waste.logWaste')}
            </Button>
          </ModalFooter>
        }
      >
        <form id="log-waste-form" onSubmit={handleLogWaste} className="space-y-4">
          {/* Item Search */}
          <div className="relative">
            <FormLabel required>{t('waste.form.item')}</FormLabel>
            <FormInput
              value={itemSearchQuery}
              onChange={(e) => {
                setItemSearchQuery(e.target.value)
                if (!e.target.value) {
                  setFormData(prev => ({ ...prev, itemId: '', itemName: '' }))
                }
              }}
              onFocus={() => {
                if (itemSearchResults.length > 0) setShowItemDropdown(true)
              }}
              placeholder={t('waste.form.searchPlaceholder')}
              autoComplete="off"
            />
            {formData.itemId && (
              <div className="mt-1 text-xs text-pp-success">
                {t('waste.form.selected', { name: formData.itemName })}
              </div>
            )}
            {showItemDropdown && itemSearchResults.length > 0 && (
              <div className="absolute z-50 w-full mt-1 bg-pp-surface border border-pp-border-strong rounded-md shadow-pp-md max-h-48 overflow-y-auto">
                {itemSearchResults.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    className="min-h-[44px] xl:min-h-0 w-full px-3 py-2 text-start text-sm hover:bg-pp-surface-2 transition-colors"
                    onClick={() => handleSelectItem(item)}
                  >
                    <span className="text-pp-fg">{item.label}</span>
                    {item.data?.costPrice && (
                      <span className="ms-2 text-xs text-pp-fg-muted">
                        {t('waste.form.cost', { amount: displayMoney(item.data.costPrice, currency, { symbol: true, locale: moneyLocale }) })}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
            {searchingItems && (
              <div className="absolute z-50 w-full mt-1 bg-pp-surface border border-pp-border-strong rounded-md shadow-pp-md p-3 text-center text-sm text-pp-fg-muted">
                {t('waste.form.searching')}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <FormLabel required>{t('waste.form.quantity')}</FormLabel>
              <FormInput
                type="number"
                min="0.001"
                step="0.001"
                value={formData.quantity}
                onChange={(e) => setFormData(prev => ({ ...prev, quantity: e.target.value }))}
                placeholder={t('waste.form.quantityPlaceholder')}
              />
            </div>
            <div>
              <FormLabel required>{t('waste.form.unit')}</FormLabel>
              <FormSelect
                value={formData.unit}
                onChange={(e) => setFormData(prev => ({ ...prev, unit: e.target.value }))}
              >
                {WASTE_UNITS.map(unit => (
                  <option key={unit} value={unit}>{unitLabel(unit)}</option>
                ))}
              </FormSelect>
            </div>
          </div>

          <div>
            <FormLabel required>{t('waste.form.reason')}</FormLabel>
            <FormSelect
              value={formData.reason}
              onChange={(e) => setFormData(prev => ({ ...prev, reason: e.target.value }))}
            >
              {WASTE_REASONS.map(reason => (
                <option key={reason} value={reason}>{reasonLabel(reason)}</option>
              ))}
            </FormSelect>
          </div>

          <div>
            <FormLabel optional>{t('waste.form.notes')}</FormLabel>
            <FormTextarea
              value={formData.notes}
              onChange={(e) => setFormData(prev => ({ ...prev, notes: e.target.value }))}
              placeholder={t('waste.form.notesPlaceholder')}
              rows={3}
            />
          </div>
        </form>
      </Modal>

      <ExportDialog
        isOpen={showExportDialog}
        onClose={closeExport}
        entity="waste-log"
        currentFilters={{ search: search || '', startDate: dateFrom || '', endDate: dateTo || '' }}
      />
    </ListPageLayout>
  )
}
