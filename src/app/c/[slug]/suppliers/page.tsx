'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useTranslations } from 'next-intl'
import { compareMoney } from '@/lib/money'
import { Plus, Pencil, Trash2, Phone, Mail, Building2, X, History, ArrowRight, ExternalLink, Download, Upload, Package } from 'lucide-react'
import { usePaginatedData, useRealtimeData, useCurrency } from '@/hooks'
import { useFormatting } from '@/hooks/useFormatting'
import { SupplierFormModal } from '@/components/modals'
import { ExportDialog } from '@/components/import-export/ExportDialog'
import { ImportWizard } from '@/components/import-export/ImportWizard'
import { useExport } from '@/hooks/useExport'
import { useImport } from '@/hooks/useImport'
import {
  Pagination,
  SectionCard,
  Field,
  FieldGrid,
  StatusBadge,
  LabelBadge,
  EmptyState,
  Button,
  ConfirmModal,
} from '@/components/ui'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { PermissionGuard } from '@/components/auth/PermissionGuard'

interface Supplier {
  id: string
  name: string
  email: string | null
  phone: string | null
  address: string | null
  taxId: string | null
  balance: string
  taxInclusive: boolean
  isActive: boolean
  createdAt: string
}

interface BalanceHistoryRecord {
  id: string
  type: 'purchase' | 'payment' | 'cancel' | 'adjustment' | 'return'
  amount: string
  previousBalance: string
  newBalance: string
  referenceType: string | null
  referenceId: string | null
  notes: string | null
  createdBy: string | null
  createdByName: string | null
  createdAt: string
  referenceDetails: {
    purchaseNo?: string
    paymentMethod?: string
  }
}

interface BalanceHistoryResponse {
  supplier: {
    id: string
    name: string
    currentBalance: string
  }
  records: BalanceHistoryRecord[]
  pagination: {
    page: number
    pageSize: number
    total: number
    totalPages: number
  }
}

// Type badge colors for balance history
const balanceTypeColors: Record<string, 'green' | 'red' | 'yellow' | 'blue' | 'gray'> = {
  purchase: 'blue',
  payment: 'green',
  cancel: 'red',
  adjustment: 'yellow',
  return: 'gray',
}

export default function SuppliersPage() {
  const t = useTranslations('purchasing')
  const tCommon = useTranslations('common')
  const { currency } = useCurrency()
  // Station 2.7e (T047, T052): the money, the dates and the numbers of the
  // screen are read through the shared formatting layer, so the language of
  // the screen, the pattern of the tenant and the zone of the company decide
  // the text.
  const formatting = useFormatting()
  const { showExportDialog, openExport, closeExport } = useExport()
  const { showImportWizard, openImport, closeImport } = useImport()
  const [showModal, setShowModal] = useState(false)
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState<{ open: boolean; id: string | null; name: string }>({ open: false, id: null, name: '' })
  const [selectedSupplier, setSelectedSupplier] = useState<Supplier | null>(null)
  const historyRequest = useRef(0)
  const itemCostsRequest = useRef(0)

  // Balance history state
  const [balanceHistory, setBalanceHistory] = useState<BalanceHistoryResponse | null>(null)
  const [historyPage, setHistoryPage] = useState(1)
  const [historyPageSize] = useState(10)
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [historyFailed, setHistoryFailed] = useState(false)

  // Item pricing state
  interface ItemCostRow { id: string; itemId: string; itemName: string; itemSku: string | null; lastCostPrice: string; totalPurchasedQty: string; lastPurchaseDate: string | null; lastPurchaseNo: string | null }
  const [itemCosts, setItemCosts] = useState<{ data: ItemCostRow[]; pagination: { page: number; pageSize: number; total: number; totalPages: number } } | null>(null)
  const [itemCostPage, setItemCostPage] = useState(1)
  const [loadingItemCosts, setLoadingItemCosts] = useState(false)
  const [itemCostsFailed, setItemCostsFailed] = useState(false)

  const {
    data: suppliers,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh: fetchSuppliers,
  } = usePaginatedData<Supplier>({
    endpoint: '/api/suppliers',
    entityType: 'supplier',
    storageKey: 'suppliers-page-size',
  })

  /** The balance type is data; its caption is translated, unknown types keep the raw value. */
  function balanceTypeLabel(type: string): string {
    const known: Record<string, string> = {
      purchase: t('suppliers.balanceTypes.purchase'),
      payment: t('suppliers.balanceTypes.payment'),
      cancel: t('suppliers.balanceTypes.cancel'),
      adjustment: t('suppliers.balanceTypes.adjustment'),
      return: t('suppliers.balanceTypes.return'),
    }
    return known[type] ?? type
  }

  /** The payment method is data; its caption is translated, unknown codes keep the raw value. */
  function paymentMethodLabel(method: string): string {
    const known: Record<string, string> = {
      cash: t('suppliers.paymentMethods.cash'),
      card: t('suppliers.paymentMethods.card'),
      bank_transfer: t('suppliers.paymentMethods.bank_transfer'),
      transfer: t('suppliers.paymentMethods.transfer'),
      credit: t('suppliers.paymentMethods.credit'),
      gift_card: t('suppliers.paymentMethods.gift_card'),
      store_credit: t('suppliers.paymentMethods.store_credit'),
      online: t('suppliers.paymentMethods.online'),
    }
    return known[method] ?? method.replace('_', ' ')
  }

  // Fetch balance history for selected supplier
  const fetchBalanceHistory = useCallback(async () => {
    if (!selectedSupplier) return

    const request = ++historyRequest.current
    setLoadingHistory(true)
    setHistoryFailed(false)
    setBalanceHistory(null)
    try {
      const res = await fetch(
        `/api/suppliers/${selectedSupplier.id}/balance-history?page=${historyPage}&pageSize=${historyPageSize}`
      )
      if (res.ok) {
        const data = await res.json()
        if (request === historyRequest.current) setBalanceHistory(data)
      } else if (request === historyRequest.current) {
        setHistoryFailed(true)
      }
    } catch (error) {
      if (request === historyRequest.current) {
        setHistoryFailed(true)
        console.error('Error fetching balance history:', error)
      }
    } finally {
      if (request === historyRequest.current) setLoadingHistory(false)
    }
  }, [selectedSupplier, historyPage, historyPageSize])

  // Fetch item costs for selected supplier
  const fetchItemCosts = useCallback(async () => {
    if (!selectedSupplier) return
    const request = ++itemCostsRequest.current
    setLoadingItemCosts(true)
    setItemCostsFailed(false)
    setItemCosts(null)
    try {
      const res = await fetch(`/api/suppliers/${selectedSupplier.id}/item-costs?page=${itemCostPage}&pageSize=10`)
      if (res.ok) {
        const data = await res.json()
        if (request === itemCostsRequest.current) setItemCosts(data)
      } else if (request === itemCostsRequest.current) setItemCostsFailed(true)
    } catch {
      if (request === itemCostsRequest.current) setItemCostsFailed(true)
    }
    if (request === itemCostsRequest.current) setLoadingItemCosts(false)
  }, [selectedSupplier, itemCostPage])

  // Subscribe to realtime updates for supplier and purchase changes
  useRealtimeData(fetchBalanceHistory, {
    entityType: ['supplier', 'purchase'],
    enabled: !!selectedSupplier,
    refreshOnMount: false,
  })

  useRealtimeData(fetchItemCosts, {
    entityType: ['item-supplier-cost', 'purchase'],
    enabled: !!selectedSupplier,
    refreshOnMount: false,
  })

  // Fetch balance history when supplier is selected or pagination changes
  useEffect(() => {
    if (selectedSupplier) {
      fetchBalanceHistory()
      fetchItemCosts()
    }
  }, [selectedSupplier, fetchBalanceHistory, fetchItemCosts])

  // Reset history pagination when supplier changes
  useEffect(() => {
    setHistoryPage(1)
    setItemCostPage(1)
  }, [selectedSupplier?.id])

  async function handleDelete() {
    if (!deleteConfirm.id) return

    try {
      const res = await fetch(`/api/suppliers/${deleteConfirm.id}`, { method: 'DELETE' })
      if (res.ok) {
        fetchSuppliers()
        if (selectedSupplier?.id === deleteConfirm.id) {
          handleSelectSupplier(null)
        }
        toast.success(t('suppliers.deletedSuccess'))
      } else {
        const data = await res.json()
        toast.error(data.error || t('suppliers.deleteFailed'))
      }
    } catch (error) {
      console.error('Error deleting supplier:', error)
      toast.error(t('suppliers.deleteFailed'))
    } finally {
      setDeleteConfirm({ open: false, id: null, name: '' })
    }
  }

  function handleSelectSupplier(supplier: Supplier | null) {
    historyRequest.current += 1
    itemCostsRequest.current += 1
    setBalanceHistory(null)
    setItemCosts(null)
    setHistoryFailed(false)
    setItemCostsFailed(false)
    setSelectedSupplier(supplier)
  }

  function handleEdit(supplier: Supplier) {
    setEditingSupplier(supplier)
    setShowModal(true)
  }

  function handleCloseModal() {
    setShowModal(false)
    setEditingSupplier(null)
  }

  if (loading && suppliers.length === 0) {
    return <PageLoading text={t('suppliers.loading')} />
  }

  return (
    <PermissionGuard permission="managePurchases">
    <ListPageLayout
      module={t('suppliers.moduleName')}
      moduleHref="/buying"
      title={t('suppliers.title')}
      actionContent={
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={openImport}
            className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
          >
            <Upload size={16} />
            {t('common.importAction')}
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={openExport}
            className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
          >
            <Download size={16} />
            {t('common.exportAction')}
          </Button>
          <Button
            type="button"
            onClick={() => setShowModal(true)}
            className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
          >
            <Plus size={16} />
            {t('suppliers.addSupplier')}
          </Button>
        </div>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={fetchSuppliers}
      searchPlaceholder={t('suppliers.searchPlaceholder')}
    >
      <div className="flex flex-col lg:flex-row gap-6 h-full p-4">
        {/* Left Column - Supplier List */}
        <div className={`${selectedSupplier ? 'w-full lg:w-1/2' : 'w-full'} min-w-0 flex flex-col transition-all duration-300`}>
          <div className="bg-pp-surface rounded border border-pp-border flex-1 overflow-hidden flex flex-col">
            <div className="overflow-auto max-h-[70dvh] flex-1">
              <table className="w-full text-xs md:text-sm">
                <caption className="sr-only">{t('suppliers.tableCaption')}</caption>
                <thead className="sticky top-0 z-10 bg-pp-surface-2">
                  <tr>
                    <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('suppliers.columnSupplier')}</th>
                    <th scope="col" className="px-4 py-3 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('suppliers.columnContact')}</th>
                    <th scope="col" className="px-4 py-3 text-end text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('suppliers.columnBalance')}</th>
                    <th scope="col" className="px-4 py-3 text-center text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('common.status')}</th>
                    <th scope="col" className="px-4 py-3 text-end text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase tracking-wider">{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pp-border">
                  {suppliers.length === 0 ? (
                    <tr>
                      <td colSpan={5}>
                        <EmptyState
                          icon={<Building2 size={24} />}
                          title={search ? t('suppliers.noMatch') : t('suppliers.empty')}
                          description={search ? t('suppliers.searchHint') : t('suppliers.firstSupplierHint')}
                          action={
                            !search && (
                              <Button
                                type="button"
                                onClick={() => setShowModal(true)}
                                size="sm"
                                className="h-auto min-h-[44px] xl:h-7 xl:min-h-0 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
                              >
                                <Plus size={16} className="me-1" />
                                {t('suppliers.addSupplier')}
                              </Button>
                            )
                          }
                        />
                      </td>
                    </tr>
                  ) : (
                    suppliers.map((supplier) => (
                      <tr
                        key={supplier.id}
                        className={`hover:bg-pp-surface-2 cursor-pointer transition-colors ${selectedSupplier?.id === supplier.id ? 'bg-pp-info-soft' : ''}`}
                        onClick={() => handleSelectSupplier(supplier)}
                      >
                        <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap">
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 bg-pp-info-soft rounded-full flex items-center justify-center flex-shrink-0">
                              <Building2 className="w-5 h-5 text-pp-primary" />
                            </div>
                            <div>
                              <div className="font-medium text-pp-fg">{supplier.name}</div>
                              {supplier.taxId && (
                                <div className="text-xs text-pp-fg-muted">{t('suppliers.taxIdPrefix')} <bdi dir="ltr">{supplier.taxId}</bdi></div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-[12px] md:text-sm whitespace-nowrap">
                          <div className="space-y-1">
                            {supplier.email && (
                              <div className="flex items-center gap-1.5 text-xs md:text-sm text-pp-fg-soft">
                                <Mail size={14} className="text-pp-fg-muted" />
                                <bdi dir="ltr">{supplier.email}</bdi>
                              </div>
                            )}
                            {supplier.phone && (
                              <div className="flex items-center gap-1.5 text-xs md:text-sm text-pp-fg-soft">
                                <Phone size={14} className="text-pp-fg-muted" />
                                <bdi dir="ltr">{supplier.phone}</bdi>
                              </div>
                            )}
                            {!supplier.email && !supplier.phone && (
                              <span className="text-xs md:text-sm text-pp-fg-muted">{t('suppliers.noContactInfo')}</span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-end text-[12px] md:text-sm whitespace-nowrap">
                          <span className={`font-medium ${compareMoney(supplier.balance, '0', currency) < 0 ? 'text-pp-danger' : 'text-pp-fg'}`}>
                            {formatting.formatMoney(supplier.balance, { symbol: true })}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-center text-[12px] md:text-sm whitespace-nowrap">
                          <StatusBadge status={supplier.isActive ? 'active' : 'inactive'} size="sm" />
                        </td>
                        <td className="px-4 py-3 text-end whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => handleEdit(supplier)}
                            aria-label={t('suppliers.editSupplier', { name: supplier.name })}
                            className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 text-pp-fg-muted hover:text-pp-primary hover:bg-pp-info-soft dark:hover:bg-pp-surface-2 dark:hover:text-pp-primary"
                          >
                            <Pencil size={16} />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => setDeleteConfirm({ open: true, id: supplier.id, name: supplier.name })}
                            aria-label={t('suppliers.deleteSupplier', { name: supplier.name })}
                            className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 ms-1 text-pp-fg-muted hover:text-pp-danger hover:bg-pp-danger-soft dark:hover:bg-pp-surface-2 dark:hover:text-pp-danger"
                          >
                            <Trash2 size={16} />
                          </Button>
                        </td>
                      </tr>
                    ))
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
              className="border-t border-pp-border px-4"
            />
          </div>
        </div>

        {/* Right Column - Supplier Details */}
        {selectedSupplier && (
          <div className="w-full lg:w-1/2 min-w-0 flex flex-col bg-pp-surface rounded border border-pp-border overflow-hidden">
            {/* Header */}
            <div className="p-4 border-b border-pp-border bg-pp-surface-2 flex justify-between items-start gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="text-lg font-semibold text-pp-fg">{selectedSupplier.name}</h2>
                  <StatusBadge status={selectedSupplier.isActive ? 'active' : 'inactive'} size="sm" />
                </div>
                <div className="mt-1 text-sm text-pp-fg-muted flex flex-wrap gap-x-4 gap-y-1">
                  {selectedSupplier.email && <bdi dir="ltr">{selectedSupplier.email}</bdi>}
                  {selectedSupplier.phone && <bdi dir="ltr">{selectedSupplier.phone}</bdi>}
                </div>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => handleSelectSupplier(null)}
                aria-label={t('suppliers.closeDetails')}
                className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 text-pp-fg-muted hover:bg-pp-surface-3 hover:text-pp-fg dark:hover:bg-pp-surface-3 dark:hover:text-pp-fg"
              >
                <X size={18} />
              </Button>
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {/* Supplier Info */}
              <SectionCard title={t('suppliers.information')} icon={<Building2 size={16} />} collapsible defaultCollapsed>
                <FieldGrid columns={2}>
                  <Field label={t('suppliers.emailLabel')} value={selectedSupplier.email} copyable valueDir="ltr" />
                  <Field label={t('suppliers.phoneLabel')} value={selectedSupplier.phone} copyable valueDir="ltr" />
                  <Field label={t('suppliers.taxIdLabel')} value={selectedSupplier.taxId} valueDir="ltr" />
                  <Field label={t('suppliers.taxInclusiveLabel')} value={selectedSupplier.taxInclusive ? tCommon('yes') : tCommon('no')} />
                  <Field label={t('suppliers.addressLabel')} value={selectedSupplier.address} />
                </FieldGrid>
              </SectionCard>

              {/* Current Balance */}
              <div className="bg-gradient-to-r from-pp-info-soft to-pp-info-soft rounded p-4 border border-pp-primary">
                <div className="text-sm font-medium text-pp-primary mb-1">{t('suppliers.currentBalance')}</div>
                <div className={`text-3xl font-bold ${compareMoney(balanceHistory?.supplier?.currentBalance || selectedSupplier.balance, '0', currency) < 0 ? 'text-pp-danger' : 'text-pp-fg'}`}>
                  {formatting.formatMoney(balanceHistory?.supplier?.currentBalance || selectedSupplier.balance, { symbol: true })}
                </div>
                <div className="text-xs text-pp-fg-muted mt-1">
                  {compareMoney(selectedSupplier.balance, '0', currency) > 0
                    ? t('suppliers.amountOwed')
                    : compareMoney(selectedSupplier.balance, '0', currency) < 0
                      ? t('suppliers.creditWithSupplier')
                      : t('suppliers.noOutstandingBalance')}
                </div>
              </div>

              {/* Balance History */}
              <SectionCard
                title={t('suppliers.balanceHistory')}
                icon={<History size={16} />}
                actions={
                  balanceHistory && (
                    <span className="text-sm text-pp-fg-muted">
                      {t('suppliers.recordsCount', { count: balanceHistory.pagination.total, countText: String(balanceHistory.pagination.total) })}
                    </span>
                  )
                }
              >
                {loadingHistory ? (
                  <div className="flex items-center justify-center py-8">
                    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-pp-primary"></div>
                  </div>
                ) : historyFailed ? (
                  <p role="alert" className="text-sm text-pp-danger py-4 text-center">{t('suppliers.historyLoadFailed')}</p>
                ) : !balanceHistory || balanceHistory.records.length === 0 ? (
                  <p className="text-sm text-pp-fg-muted py-4 text-center">
                    {t('suppliers.noBalanceHistory')}
                  </p>
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs md:text-sm">
                        <thead className="bg-pp-surface-2">
                          <tr>
                            <th className="px-3 py-2 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('suppliers.columnDate')}</th>
                            <th className="px-3 py-2 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('suppliers.columnType')}</th>
                            <th className="px-3 py-2 text-end text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('suppliers.columnAmount')}</th>
                            <th className="px-3 py-2 text-center text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('suppliers.columnBalanceChange')}</th>
                            <th className="px-3 py-2 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('suppliers.columnReference')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-pp-border">
                          {balanceHistory.records.map((record) => {
                            // The sign of the change is read with the arithmetic
                            // of the server, at the decimals of the currency.
                            const isIncrease = compareMoney(record.amount, '0', currency) > 0
                            return (
                              <tr key={record.id} className="hover:bg-pp-surface-2">
                                <td className="px-3 py-2 text-pp-fg-soft whitespace-nowrap text-[12px] md:text-sm">
                                  <div>{formatting.formatDateTime(record.createdAt)}</div>
                                  {record.createdByName && (
                                    <div className="text-xs text-pp-fg-muted">{record.createdByName}</div>
                                  )}
                                </td>
                                <td className="px-3 py-2 text-[12px] md:text-sm whitespace-nowrap">
                                  <LabelBadge color={balanceTypeColors[record.type] || 'gray'}>
                                    {balanceTypeLabel(record.type)}
                                  </LabelBadge>
                                </td>
                                <td className={`px-3 py-2 text-end font-medium text-[12px] md:text-sm whitespace-nowrap ${isIncrease ? 'text-pp-success' : 'text-pp-danger'}`}>
                                  {isIncrease ? '+' : ''}{formatting.formatMoney(record.amount, { symbol: true })}
                                </td>
                                <td className="px-3 py-2 text-[12px] md:text-sm whitespace-nowrap">
                                  <div className="flex items-center justify-center gap-1 text-xs text-pp-fg-muted">
                                    {formatting.formatMoney(record.previousBalance, { symbol: true })}
                                    <ArrowRight size={12} className="rtl:-scale-x-100" />
                                    <span className="font-medium text-pp-fg-soft">
                                      {formatting.formatMoney(record.newBalance, { symbol: true })}
                                    </span>
                                  </div>
                                </td>
                                <td className="px-3 py-2 text-[12px] md:text-sm whitespace-nowrap">
                                  {record.referenceDetails?.purchaseNo ? (
                                    <a
                                      href={`/purchases?search=${record.referenceDetails.purchaseNo}`}
                                      className="text-pp-primary hover:text-pp-primary hover:underline flex items-center gap-1"
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      <bdi dir="ltr">{record.referenceDetails.purchaseNo}</bdi>
                                      <ExternalLink size={12} />
                                    </a>
                                  ) : record.notes ? (
                                    <span className="text-pp-fg-muted text-xs">{record.notes}</span>
                                  ) : (
                                    <span className="text-pp-fg-muted">-</span>
                                  )}
                                  {record.referenceDetails?.paymentMethod && (
                                    <div className="text-xs text-pp-fg-muted capitalize">
                                      {paymentMethodLabel(record.referenceDetails.paymentMethod)}
                                    </div>
                                  )}
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* History Pagination */}
                    {balanceHistory.pagination.totalPages > 1 && (
                      <div className="flex items-center justify-between pt-3 border-t border-pp-border mt-3">
                        <span className="text-sm text-pp-fg-muted">
                          {t('common.pageOf', { page: balanceHistory.pagination.page, totalPages: balanceHistory.pagination.totalPages })}
                        </span>
                        <div className="flex gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setHistoryPage((p) => Math.max(1, p - 1))}
                            disabled={historyPage === 1}
                            className="h-auto min-h-[44px] xl:h-7 xl:min-h-0 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
                          >
                            {t('common.previous')}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setHistoryPage((p) => Math.min(balanceHistory.pagination.totalPages, p + 1))}
                            disabled={historyPage === balanceHistory.pagination.totalPages}
                            className="h-auto min-h-[44px] xl:h-7 xl:min-h-0 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
                          >
                            {t('common.next')}
                          </Button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </SectionCard>

              {/* Item Pricing */}
              <SectionCard title={t('suppliers.itemPricing')} icon={<Package size={16} />} collapsible defaultCollapsed
                actions={itemCosts && <span className="text-sm text-pp-fg-muted">{t('suppliers.itemCount', { count: itemCosts.pagination.total, countText: String(itemCosts.pagination.total) })}</span>}
              >
                {loadingItemCosts ? (
                  <div className="flex items-center justify-center py-8">
                    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-pp-primary"></div>
                  </div>
                ) : itemCostsFailed ? (
                  <p role="alert" className="text-sm text-pp-danger py-4 text-center">{t('suppliers.itemCostsLoadFailed')}</p>
                ) : !itemCosts || itemCosts.data.length === 0 ? (
                  <p className="text-sm text-pp-fg-muted py-4 text-center">
                    {t('suppliers.noItemsPurchased')}
                  </p>
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs md:text-sm">
                        <thead className="bg-pp-surface-2">
                          <tr>
                            <th className="px-3 py-2 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('suppliers.columnItem')}</th>
                            <th className="px-3 py-2 text-end text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('suppliers.columnLastCost')}</th>
                            <th className="px-3 py-2 text-end text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('suppliers.columnTotalQty')}</th>
                            <th className="px-3 py-2 text-start text-[11px] md:text-xs font-medium text-pp-fg-muted uppercase">{t('suppliers.columnLastPurchase')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-pp-border">
                          {itemCosts.data.map((ic) => (
                            <tr key={ic.id} className="hover:bg-pp-surface-2">
                              <td className="px-3 py-2 text-[12px] md:text-sm whitespace-nowrap">
                                <div className="text-pp-fg">{ic.itemName}</div>
                                {ic.itemSku && <div className="text-xs text-pp-fg-muted"><bdi dir="ltr">{ic.itemSku}</bdi></div>}
                              </td>
                              <td className="px-3 py-2 text-end font-mono text-pp-fg text-[12px] md:text-sm whitespace-nowrap">
                                {formatting.formatMoney(ic.lastCostPrice, { symbol: true })}
                              </td>
                              <td className="px-3 py-2 text-end text-pp-fg-soft text-[12px] md:text-sm whitespace-nowrap">
                                {formatting.formatQuantity(ic.totalPurchasedQty, { maximumFractionDigits: 0 })}
                              </td>
                              <td className="px-3 py-2 text-pp-fg-soft text-[12px] md:text-sm whitespace-nowrap">
                                {ic.lastPurchaseDate ? formatting.formatCivilDate(ic.lastPurchaseDate) : '-'}
                                {ic.lastPurchaseNo && <div className="text-xs text-pp-fg-muted"><bdi dir="ltr">{ic.lastPurchaseNo}</bdi></div>}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {itemCosts.pagination.totalPages > 1 && (
                      <div className="flex items-center justify-between pt-3 border-t border-pp-border mt-3">
                        <span className="text-sm text-pp-fg-muted">
                          {t('common.pageOf', { page: itemCosts.pagination.page, totalPages: itemCosts.pagination.totalPages })}
                        </span>
                        <div className="flex gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setItemCostPage(p => Math.max(1, p - 1))}
                            disabled={itemCostPage === 1}
                            className="h-auto min-h-[44px] xl:h-7 xl:min-h-0 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
                          >
                            {t('common.previous')}
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setItemCostPage(p => Math.min(itemCosts.pagination.totalPages, p + 1))}
                            disabled={itemCostPage === itemCosts.pagination.totalPages}
                            className="h-auto min-h-[44px] xl:h-7 xl:min-h-0 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
                          >
                            {t('common.next')}
                          </Button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </SectionCard>
            </div>
          </div>
        )}
      </div>

      <SupplierFormModal
        isOpen={showModal}
        onClose={handleCloseModal}
        onSaved={() => {
          fetchSuppliers()
          handleCloseModal()
        }}
        editSupplier={editingSupplier}
      />

      <ConfirmModal
        isOpen={deleteConfirm.open}
        onClose={() => setDeleteConfirm({ open: false, id: null, name: '' })}
        onConfirm={handleDelete}
        title={t('suppliers.deleteTitle')}
        message={t('suppliers.deleteConfirmMessage', { name: deleteConfirm.name })}
        confirmText={tCommon('delete')}
        variant="danger"
      />

      <ExportDialog
        isOpen={showExportDialog}
        onClose={closeExport}
        entity="suppliers"
        currentFilters={{ search }}
      />

      <ImportWizard
        isOpen={showImportWizard}
        onClose={closeImport}
        defaultEntity="suppliers"
        onComplete={() => fetchSuppliers()}
      />
    </ListPageLayout>
    </PermissionGuard>
  )
}
