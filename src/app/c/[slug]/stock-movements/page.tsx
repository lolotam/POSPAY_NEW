'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { movementSign, translateMovementNote } from './movement-notes'
import { ExternalLink, Download, X } from 'lucide-react'
import { usePaginatedData } from '@/hooks'
import { ExportDialog } from '@/components/import-export/ExportDialog'
import { useExport } from '@/hooks/useExport'
import { useFormatting } from '@/hooks/useFormatting'
import { Pagination } from '@/components/ui/pagination'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { PageLoading } from '@/components/ui/loading-spinner'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { PermissionGuard } from '@/components/auth/PermissionGuard'

const BUSINESS_TYPES = ['retail', 'restaurant', 'supermarket', 'auto_service', 'dealership', 'salon'] as const

type BusinessType = (typeof BUSINESS_TYPES)[number]

/** The terminology map falls back to retail, so the terms do the same. */
function resolveBusinessType(value: string | null | undefined): BusinessType {
  return (BUSINESS_TYPES as readonly string[]).includes(value ?? '')
    ? (value as BusinessType)
    : 'retail'
}

interface StockMovement {
  id: string
  type: 'in' | 'out' | 'adjustment'
  quantity: string
  referenceType: string | null
  referenceId: string | null
  notes: string | null
  createdAt: string
  itemId: string
  itemName: string | null
  itemSku: string | null
  itemBarcode: string | null
  itemOemPartNumber: string | null
  warehouseId: string | null
  warehouseName: string | null
  createdBy: string | null
  createdByName: string | null
}

const typeColors: Record<string, string> = {
  in: 'bg-pp-success-soft text-pp-success',
  out: 'bg-pp-danger-soft text-pp-danger',
  adjustment: 'bg-pp-info-soft text-pp-primary',
}


export default function StockMovementsPage() {
  const t = useTranslations('inventory')
  const formatting = useFormatting()
  const { tenantSlug, businessType } = useCompany()
  const stockModuleTerm = t(`business.${resolveBusinessType(businessType)}.stockModule`)

  const typeLabels: Record<string, string> = {
    in: t('stockMovements.types.in'),
    out: t('stockMovements.types.out'),
    adjustment: t('stockMovements.types.adjustment'),
  }

  const referenceTypeLabels: Record<string, string> = {
    purchase: t('stockMovements.referenceTypes.purchase'),
    purchase_order_receive: t('stockMovements.referenceTypes.purchase_order_receive'),
    sale: t('stockMovements.referenceTypes.sale'),
    sale_void: t('stockMovements.referenceTypes.sale_void'),
    return: t('stockMovements.referenceTypes.return'),
    stock_transfer: t('stockMovements.referenceTypes.stock_transfer'),
    stock_transfer_cancelled: t('stockMovements.referenceTypes.stock_transfer_cancelled'),
    work_order: t('stockMovements.referenceTypes.work_order'),
    manual_adjustment: t('stockMovements.referenceTypes.manual_adjustment'),
    stock_take: t('stockMovements.referenceTypes.stock_take'),
    bulk_adjustment: t('stockMovements.referenceTypes.bulk_adjustment'),
    layaway: t('stockMovements.referenceTypes.layaway'),
    restaurant_order: t('stockMovements.referenceTypes.restaurant_order'),
    work_order_cancelled: t('stockMovements.referenceTypes.work_order_cancelled'),
    purchase_receipt_cancel: t('stockMovements.referenceTypes.purchase_receipt_cancel'),
    manual: t('stockMovements.referenceTypes.manual'),
  }

  const typeOptions: [string, string][] = [
    ['in', t('stockMovements.types.in')],
    ['out', t('stockMovements.types.out')],
    ['adjustment', t('stockMovements.types.adjustment')],
  ]

  const referenceTypeOptions: [string, string][] = [
    ['purchase', t('stockMovements.referenceTypes.purchase')],
    ['purchase_order_receive', t('stockMovements.referenceTypes.purchase_order_receive')],
    ['sale', t('stockMovements.referenceTypes.sale')],
    ['sale_void', t('stockMovements.referenceTypes.sale_void')],
    ['return', t('stockMovements.referenceTypes.return')],
    ['stock_transfer', t('stockMovements.referenceTypes.stock_transfer')],
    ['stock_transfer_cancelled', t('stockMovements.referenceTypes.stock_transfer_cancelled')],
    ['work_order', t('stockMovements.referenceTypes.work_order')],
    ['manual_adjustment', t('stockMovements.referenceTypes.manual_adjustment')],
    ['stock_take', t('stockMovements.referenceTypes.stock_take')],
    ['bulk_adjustment', t('stockMovements.referenceTypes.bulk_adjustment')],
    ['restaurant_order', t('stockMovements.referenceTypes.restaurant_order')],
    ['work_order_cancelled', t('stockMovements.referenceTypes.work_order_cancelled')],
    ['purchase_receipt_cancel', t('stockMovements.referenceTypes.purchase_receipt_cancel')],
  ]
  const { showExportDialog, openExport, closeExport } = useExport()
  const [typeFilter, setTypeFilter] = useState<string>('')
  const [warehouseFilter, setWarehouseFilter] = useState<string>('')
  const [referenceTypeFilter, setReferenceTypeFilter] = useState<string>('')
  const [startDate, setStartDate] = useState<string>('')
  const [endDate, setEndDate] = useState<string>('')

  const additionalParams: Record<string, string> = {}
  if (typeFilter) additionalParams.type = typeFilter
  if (warehouseFilter) additionalParams.warehouseId = warehouseFilter
  if (referenceTypeFilter) additionalParams.referenceType = referenceTypeFilter
  if (startDate) additionalParams.startDate = startDate
  if (endDate) additionalParams.endDate = endDate

  const {
    data: movements,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<StockMovement>({
    endpoint: '/api/stock-movements',
    entityType: ['item', 'purchase', 'sale', 'warehouse-stock'],
    storageKey: 'stock-movements-page-size',
    additionalParams,
  })

  const {
    data: warehouseOptions,
  } = usePaginatedData<{ id: string; name: string }>({
    endpoint: '/api/warehouses',
    entityType: 'warehouse',
    defaultPageSize: 100,
    realtimeEnabled: false,
  })

  function getReferenceLink(refType: string | null, refId: string | null): string | null {
    if (!refType || !refId) return null
    const prefix = `/c/${tenantSlug}`
    switch (refType) {
      case 'purchase': return `${prefix}/purchases/${refId}`
      case 'purchase_order_receive': return `${prefix}/purchase-orders/${refId}`
      case 'sale':
      case 'sale_void':
      case 'return': return `${prefix}/sales/${refId}`
      case 'stock_transfer':
      case 'stock_transfer_cancelled': return `${prefix}/stock-transfers/${refId}`
      case 'work_order': return `${prefix}/work-orders/${refId}`
      default: return null
    }
  }

  const hasFilters = typeFilter || warehouseFilter || referenceTypeFilter || startDate || endDate

  function clearAllFilters() {
    setTypeFilter('')
    setWarehouseFilter('')
    setReferenceTypeFilter('')
    setStartDate('')
    setEndDate('')
    setPage(1)
  }

  if (loading && movements.length === 0) {
    return <PageLoading text={t('stockMovements.loading')} />
  }

  return (
    <PermissionGuard permission="manageInventory">
    <ListPageLayout
      module={stockModuleTerm}
      moduleHref="/stock"
      title={t('stockMovements.title')}
      actionContent={
        <Button
          variant="outline"
          onClick={openExport}
          className="h-auto min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-fg-soft bg-pp-surface border-pp-border rounded hover:bg-pp-surface-2 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:active:bg-pp-surface-3"
        >
          <Download size={14} />
          {t('common.exportAction')}
        </Button>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('stockMovements.searchPlaceholder')}
      filterContent={
        <>
          <select
            value={typeFilter}
            onChange={(e) => { setTypeFilter(e.target.value); setPage(1) }}
            className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm border border-pp-border rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
          >
            <option value="">{t('stockMovements.allTypes')}</option>
            {typeOptions.map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
          <select
            value={referenceTypeFilter}
            onChange={(e) => { setReferenceTypeFilter(e.target.value); setPage(1) }}
            className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm border border-pp-border rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
          >
            <option value="">{t('stockMovements.allSources')}</option>
            {referenceTypeOptions.map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
          <select
            value={warehouseFilter}
            onChange={(e) => { setWarehouseFilter(e.target.value); setPage(1) }}
            className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm border border-pp-border rounded focus:outline-none focus:ring-1 focus:ring-pp-ring"
          >
            <option value="">{t('common.allWarehouses')}</option>
            {warehouseOptions.map((w) => (
              <option key={w.id} value={w.id}>{w.name}</option>
            ))}
          </select>
          <Input
            type="date"
            value={startDate}
            onChange={(e) => { setStartDate(e.target.value); setPage(1) }}
            className="h-auto min-h-[44px] xl:min-h-0 w-full sm:w-auto px-3 py-1.5 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface border-pp-border text-pp-fg rounded focus-visible:ring-1 focus-visible:ring-pp-ring focus-visible:border-pp-primary dark:bg-pp-surface placeholder:text-pp-fg-muted"
          />
          <Input
            type="date"
            value={endDate}
            onChange={(e) => { setEndDate(e.target.value); setPage(1) }}
            className="h-auto min-h-[44px] xl:min-h-0 w-full sm:w-auto px-3 py-1.5 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface border-pp-border text-pp-fg rounded focus-visible:ring-1 focus-visible:ring-pp-ring focus-visible:border-pp-primary dark:bg-pp-surface placeholder:text-pp-fg-muted"
          />
          {hasFilters && (
            <Button
              variant="ghost"
              onClick={clearAllFilters}
              aria-label={t('items.clearFilters')}
              className="h-auto min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 text-xs text-pp-fg-muted hover:text-pp-danger hover:bg-transparent dark:hover:bg-transparent px-2 py-1.5 dark:hover:text-pp-danger"
            >
              <X size={14} />
            </Button>
          )}
        </>
      }
    >
      {/* Table */}
      <div className="bg-pp-surface rounded border overflow-hidden">
        <div className="overflow-x-auto">
        <table className="w-full text-xs md:text-sm">
          <thead className="bg-pp-surface-2">
            <tr>
              <th className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('stockMovements.columnDate')}</th>
              <th className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('common.item')}</th>
              <th className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('common.barcode')}</th>
              <th className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('stockMovements.columnOemPart')}</th>
              <th className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('common.warehouse')}</th>
              <th className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('stockMovements.columnType')}</th>
              <th className="px-4 py-3 text-end text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('stockMovements.columnQty')}</th>
              <th className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('stockMovements.columnReference')}</th>
              <th className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('common.notes')}</th>
              <th className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-soft">{t('stockMovements.columnBy')}</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {movements.length === 0 ? (
              <tr>
                <td colSpan={10} className="px-4 py-8 text-center text-pp-fg-muted">
                  {search || hasFilters ? t('stockMovements.noMatch') : t('stockMovements.empty')}
                </td>
              </tr>
            ) : (
              movements.map((movement) => {
                const refLink = getReferenceLink(movement.referenceType, movement.referenceId)
                const notes = translateMovementNote(movement.notes, t as never)
                return (
                  <tr key={movement.id} className="hover:bg-pp-surface-2">
                    <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap text-pp-fg-soft">
                      {formatting.formatDateTime(movement.createdAt)}
                    </td>
                    <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap">
                      <div className="text-sm font-medium">{movement.itemName || '-'}</div>
                      {movement.itemSku && (
                        <div className="text-xs text-pp-fg-muted"><bdi dir="ltr">{movement.itemSku}</bdi></div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap text-pp-fg-soft">
                      {movement.itemBarcode ? <bdi dir="ltr">{movement.itemBarcode}</bdi> : '-'}
                    </td>
                    <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap text-pp-fg-soft">
                      {movement.itemOemPartNumber ? <bdi dir="ltr">{movement.itemOemPartNumber}</bdi> : '-'}
                    </td>
                    <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap text-pp-fg-soft">
                      {movement.warehouseName || '-'}
                    </td>
                    <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap">
                      <span className={`px-2 py-1 rounded text-xs font-medium ${typeColors[movement.type]}`}>
                        {typeLabels[movement.type]}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap text-end font-mono">
                      <bdi dir="ltr">{movementSign(movement.type, movement.quantity, movement.notes, movement.referenceType)}{formatting.formatQuantity(movement.type === 'out' ? movement.quantity.replace(/^-/, '') : movement.quantity)}</bdi>
                    </td>
                    <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap">
                      {refLink ? (
                        <a
                          href={refLink}
                          className="text-pp-primary hover:underline inline-flex items-center gap-1"
                        >
                          {referenceTypeLabels[movement.referenceType || ''] || movement.referenceType}
                          <ExternalLink size={12} />
                        </a>
                      ) : (
                        <span className="text-pp-fg-muted">
                          {referenceTypeLabels[movement.referenceType || ''] || movement.referenceType || '-'}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap text-pp-fg-soft max-w-[200px] truncate" title={notes || ''}>
                      {notes || '-'}
                    </td>
                    <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap text-pp-fg-soft">
                      {movement.createdByName || '-'}
                    </td>

                  </tr>
                )
              })
            )}
          </tbody>
        </table>
        </div>

        <Pagination
          page={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          totalPages={pagination.totalPages}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          className="border-t px-4"
        />
      </div>
    </ListPageLayout>

    <ExportDialog
      isOpen={showExportDialog}
      onClose={closeExport}
      entity="stock-movements"
      currentFilters={{ search, type: typeFilter || '', warehouseId: warehouseFilter || '', referenceType: referenceTypeFilter || '', startDate: startDate || '', endDate: endDate || '' }}
    />
    </PermissionGuard>
  )
}
