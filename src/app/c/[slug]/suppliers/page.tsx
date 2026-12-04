'use client'

import { useState, useEffect, useCallback } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { Plus, Pencil, Trash2, Phone, Mail, Building2, X, History, ArrowRight, ExternalLink, Download, Upload, Package } from 'lucide-react'
import { usePaginatedData, useRealtimeData, useCurrency } from '@/hooks'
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
  const { currency } = useCurrency()
  const { showExportDialog, openExport, closeExport } = useExport()
  const { showImportWizard, openImport, closeImport } = useImport()
  const [showModal, setShowModal] = useState(false)
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState<{ open: boolean; id: string | null; name: string }>({ open: false, id: null, name: '' })
  const [selectedSupplier, setSelectedSupplier] = useState<Supplier | null>(null)

  // Balance history state
  const [balanceHistory, setBalanceHistory] = useState<BalanceHistoryResponse | null>(null)
  const [historyPage, setHistoryPage] = useState(1)
  const [historyPageSize] = useState(10)
  const [loadingHistory, setLoadingHistory] = useState(false)

  // Item pricing state
  interface ItemCostRow { id: string; itemId: string; itemName: string; itemSku: string | null; lastCostPrice: string; totalPurchasedQty: string; lastPurchaseDate: string | null; lastPurchaseNo: string | null }
  const [itemCosts, setItemCosts] = useState<{ data: ItemCostRow[]; pagination: { page: number; pageSize: number; total: number; totalPages: number } } | null>(null)
  const [itemCostPage, setItemCostPage] = useState(1)
  const [loadingItemCosts, setLoadingItemCosts] = useState(false)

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

  // Fetch balance history for selected supplier
  const fetchBalanceHistory = useCallback(async () => {
    if (!selectedSupplier) return

    setLoadingHistory(true)
    try {
      const res = await fetch(
        `/api/suppliers/${selectedSupplier.id}/balance-history?page=${historyPage}&pageSize=${historyPageSize}`
      )
      if (res.ok) {
        const data = await res.json()
        setBalanceHistory(data)
      } else {
        console.error('Failed to fetch balance history')
      }
    } catch (error) {
      console.error('Error fetching balance history:', error)
    } finally {
      setLoadingHistory(false)
    }
  }, [selectedSupplier, historyPage, historyPageSize])

  // Fetch item costs for selected supplier
  const fetchItemCosts = useCallback(async () => {
    if (!selectedSupplier) return
    setLoadingItemCosts(true)
    try {
      const res = await fetch(`/api/suppliers/${selectedSupplier.id}/item-costs?page=${itemCostPage}&pageSize=10`)
      if (res.ok) setItemCosts(await res.json())
    } catch { /* ignore */ }
    setLoadingItemCosts(false)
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
          setSelectedSupplier(null)
          setBalanceHistory(null)
        }
        toast.success('Supplier deleted')
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to delete supplier')
      }
    } catch (error) {
      console.error('Error deleting supplier:', error)
      toast.error('Failed to delete supplier')
    } finally {
      setDeleteConfirm({ open: false, id: null, name: '' })
    }
  }

  function handleSelectSupplier(supplier: Supplier) {
    setSelectedSupplier(supplier)
  }

  function formatDate(dateString: string) {
    return new Date(dateString).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    })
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
    return <PageLoading text="Loading suppliers..." />
  }

  return (
    <PermissionGuard permission="managePurchases">
    <ListPageLayout
      module="Buying"
      moduleHref="/buying"
      title="Supplier"
      actionContent={
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={openImport}
            className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
          >
            <Upload size={16} />
            Import
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={openExport}
            className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
          >
            <Download size={16} />
            Export
          </Button>
          <Button
            type="button"
            onClick={() => setShowModal(true)}
            className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
          >
            <Plus size={16} />
            Add Supplier
          </Button>
        </div>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={fetchSuppliers}
      searchPlaceholder="Search suppliers..."
    >
      <div className="flex flex-col lg:flex-row gap-6 h-full p-4">
        {/* Left Column - Supplier List */}
        <div className={`${selectedSupplier ? 'w-full lg:w-1/2' : 'w-full'} min-w-0 flex flex-col transition-all duration-300`}>
          <div className="bg-pp-surface rounded border border-pp-border flex-1 overflow-hidden flex flex-col">
            <div className="overflow-x-auto flex-1">
              <table className="w-full text-xs md:text-sm">
                <caption className="sr-only">List of suppliers</caption>
                <thead className="bg-pp-surface-2 table-sticky-header">
                  <tr>
                    <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">Supplier</th>
                    <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">Contact</th>
                    <th scope="col" className="px-4 py-3 text-end text-xs font-medium text-pp-fg-muted uppercase tracking-wider">Balance</th>
                    <th scope="col" className="px-4 py-3 text-center text-xs font-medium text-pp-fg-muted uppercase tracking-wider">Status</th>
                    <th scope="col" className="px-4 py-3 text-end text-xs font-medium text-pp-fg-muted uppercase tracking-wider">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pp-border">
                  {suppliers.length === 0 ? (
                    <tr>
                      <td colSpan={5}>
                        <EmptyState
                          icon={<Building2 size={24} />}
                          title={search ? 'No suppliers found' : 'No suppliers yet'}
                          description={search ? 'Try adjusting your search terms' : 'Add your first supplier to get started'}
                          action={
                            !search && (
                              <Button
                                type="button"
                                onClick={() => setShowModal(true)}
                                size="sm"
                                className="h-auto min-h-[44px] xl:h-7 xl:min-h-0 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
                              >
                                <Plus size={16} className="me-1" />
                                Add Supplier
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
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 bg-pp-info-soft rounded-full flex items-center justify-center flex-shrink-0">
                              <Building2 className="w-5 h-5 text-pp-primary" />
                            </div>
                            <div>
                              <div className="font-medium text-pp-fg">{supplier.name}</div>
                              {supplier.taxId && (
                                <div className="text-xs text-pp-fg-muted">Tax ID: <bdi dir="ltr">{supplier.taxId}</bdi></div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3">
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
                              <span className="text-xs md:text-sm text-pp-fg-muted">No contact info</span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-end">
                          <span className={`font-medium ${parseFloat(supplier.balance) < 0 ? 'text-pp-danger' : 'text-pp-fg'}`}>
                            <bdi>{displayMoney(parseFloat(supplier.balance), currency, { symbol: true })}</bdi>
                          </span>
                        </td>
                        <td className="px-4 py-3 text-center">
                          <StatusBadge status={supplier.isActive ? 'active' : 'inactive'} size="sm" />
                        </td>
                        <td className="px-4 py-3 text-end whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => handleEdit(supplier)}
                            aria-label={`Edit ${supplier.name}`}
                            className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 text-pp-fg-muted hover:text-pp-primary hover:bg-pp-info-soft dark:hover:bg-pp-surface-2 dark:hover:text-pp-primary"
                          >
                            <Pencil size={16} />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => setDeleteConfirm({ open: true, id: supplier.id, name: supplier.name })}
                            aria-label={`Delete ${supplier.name}`}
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
              className="border-t px-4"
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
                onClick={() => setSelectedSupplier(null)}
                aria-label="Close supplier details"
                className="h-auto w-auto min-h-[44px] min-w-[44px] xl:h-8 xl:w-8 xl:min-h-0 xl:min-w-0 text-pp-fg-muted hover:bg-pp-surface-3 hover:text-pp-fg dark:hover:bg-pp-surface-3 dark:hover:text-pp-fg"
              >
                <X size={18} />
              </Button>
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {/* Supplier Info */}
              <SectionCard title="Supplier Information" icon={<Building2 size={16} />} collapsible defaultCollapsed>
                <FieldGrid columns={2}>
                  <Field label="Email" value={selectedSupplier.email} copyable />
                  <Field label="Phone" value={selectedSupplier.phone} copyable />
                  <Field label="Tax ID" value={selectedSupplier.taxId} />
                  <Field label="Tax Inclusive" value={selectedSupplier.taxInclusive ? 'Yes' : 'No'} />
                  <Field label="Address" value={selectedSupplier.address} />
                </FieldGrid>
              </SectionCard>

              {/* Current Balance */}
              <div className="bg-gradient-to-r from-pp-info-soft to-pp-info-soft rounded p-4 border border-pp-primary">
                <div className="text-sm font-medium text-pp-primary mb-1">Current Balance</div>
                <div className={`text-3xl font-bold ${parseFloat(balanceHistory?.supplier?.currentBalance || selectedSupplier.balance) < 0 ? 'text-pp-danger' : 'text-pp-fg'}`}>
                  {displayMoney(parseFloat(balanceHistory?.supplier?.currentBalance || selectedSupplier.balance), currency, { symbol: true })}
                </div>
                <div className="text-xs text-pp-fg-muted mt-1">
                  {parseFloat(selectedSupplier.balance) > 0 ? 'Amount owed to supplier' : parseFloat(selectedSupplier.balance) < 0 ? 'Credit with supplier' : 'No outstanding balance'}
                </div>
              </div>

              {/* Balance History */}
              <SectionCard
                title="Balance History"
                icon={<History size={16} />}
                actions={
                  balanceHistory && (
                    <span className="text-sm text-pp-fg-muted">
                      {balanceHistory.pagination.total} records
                    </span>
                  )
                }
              >
                {loadingHistory ? (
                  <div className="flex items-center justify-center py-8">
                    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-pp-primary"></div>
                  </div>
                ) : !balanceHistory || balanceHistory.records.length === 0 ? (
                  <p className="text-sm text-pp-fg-muted py-4 text-center">
                    No balance history yet
                  </p>
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs md:text-sm">
                        <thead className="bg-pp-surface-2">
                          <tr>
                            <th className="px-3 py-2 text-start text-xs font-medium text-pp-fg-muted uppercase">Date</th>
                            <th className="px-3 py-2 text-start text-xs font-medium text-pp-fg-muted uppercase">Type</th>
                            <th className="px-3 py-2 text-end text-xs font-medium text-pp-fg-muted uppercase">Amount</th>
                            <th className="px-3 py-2 text-center text-xs font-medium text-pp-fg-muted uppercase">Balance Change</th>
                            <th className="px-3 py-2 text-start text-xs font-medium text-pp-fg-muted uppercase">Reference</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-pp-border">
                          {balanceHistory.records.map((record) => {
                            const amount = parseFloat(record.amount)
                            const isIncrease = amount > 0
                            return (
                              <tr key={record.id} className="hover:bg-pp-surface-2">
                                <td className="px-3 py-2 text-pp-fg-soft whitespace-nowrap">
                                  <div>{formatDate(record.createdAt)}</div>
                                  {record.createdByName && (
                                    <div className="text-xs text-pp-fg-muted">{record.createdByName}</div>
                                  )}
                                </td>
                                <td className="px-3 py-2">
                                  <LabelBadge color={balanceTypeColors[record.type] || 'gray'}>
                                    {record.type}
                                  </LabelBadge>
                                </td>
                                <td className={`px-3 py-2 text-end font-medium ${isIncrease ? 'text-pp-success' : 'text-pp-danger'}`}>
                                  <bdi>{isIncrease ? '+' : ''}{displayMoney(amount, currency, { symbol: true })}</bdi>
                                </td>
                                <td className="px-3 py-2">
                                  <div className="flex items-center justify-center gap-1 text-xs text-pp-fg-muted">
                                    <bdi>{displayMoney(parseFloat(record.previousBalance), currency, { symbol: true })}</bdi>
                                    <ArrowRight size={12} className="rtl:-scale-x-100" />
                                    <span className="font-medium text-pp-fg-soft">
                                      <bdi>{displayMoney(parseFloat(record.newBalance), currency, { symbol: true })}</bdi>
                                    </span>
                                  </div>
                                </td>
                                <td className="px-3 py-2">
                                  {record.referenceDetails?.purchaseNo ? (
                                    <a
                                      href={`/purchases?search=${record.referenceDetails.purchaseNo}`}
                                      className="text-pp-primary hover:text-pp-primary hover:underline flex items-center gap-1"
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      <bdi dir="ltr">{record.referenceDetails.purchaseNo}</bdi>
                                      <ExternalLink size={12} className="rtl:-scale-x-100" />
                                    </a>
                                  ) : record.notes ? (
                                    <span className="text-pp-fg-muted text-xs">{record.notes}</span>
                                  ) : (
                                    <span className="text-pp-fg-muted">-</span>
                                  )}
                                  {record.referenceDetails?.paymentMethod && (
                                    <div className="text-xs text-pp-fg-muted capitalize">
                                      {record.referenceDetails.paymentMethod.replace('_', ' ')}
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
                      <div className="flex items-center justify-between pt-3 border-t mt-3">
                        <span className="text-sm text-pp-fg-muted">
                          Page {balanceHistory.pagination.page} of {balanceHistory.pagination.totalPages}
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
                            Previous
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setHistoryPage((p) => Math.min(balanceHistory.pagination.totalPages, p + 1))}
                            disabled={historyPage === balanceHistory.pagination.totalPages}
                            className="h-auto min-h-[44px] xl:h-7 xl:min-h-0 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
                          >
                            Next
                          </Button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </SectionCard>

              {/* Item Pricing */}
              <SectionCard title="Item Pricing" icon={<Package size={16} />} collapsible defaultCollapsed
                actions={itemCosts && <span className="text-sm text-pp-fg-muted">{itemCosts.pagination.total} items</span>}
              >
                {loadingItemCosts ? (
                  <div className="flex items-center justify-center py-8">
                    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-pp-primary"></div>
                  </div>
                ) : !itemCosts || itemCosts.data.length === 0 ? (
                  <p className="text-sm text-pp-fg-muted py-4 text-center">
                    No items purchased from this supplier yet
                  </p>
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs md:text-sm">
                        <thead className="bg-pp-surface-2">
                          <tr>
                            <th className="px-3 py-2 text-start text-xs font-medium text-pp-fg-muted uppercase">Item</th>
                            <th className="px-3 py-2 text-end text-xs font-medium text-pp-fg-muted uppercase">Last Cost</th>
                            <th className="px-3 py-2 text-end text-xs font-medium text-pp-fg-muted uppercase">Total Qty</th>
                            <th className="px-3 py-2 text-start text-xs font-medium text-pp-fg-muted uppercase">Last Purchase</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-pp-border">
                          {itemCosts.data.map((ic) => (
                            <tr key={ic.id} className="hover:bg-pp-surface-2">
                              <td className="px-3 py-2">
                                <div className="text-pp-fg">{ic.itemName}</div>
                                {ic.itemSku && <div className="text-xs text-pp-fg-muted"><bdi dir="ltr">{ic.itemSku}</bdi></div>}
                              </td>
                              <td className="px-3 py-2 text-end font-mono text-pp-fg">
                                <bdi>{displayMoney(parseFloat(ic.lastCostPrice), currency, { symbol: true })}</bdi>
                              </td>
                              <td className="px-3 py-2 text-end text-pp-fg-soft">
                                {parseFloat(ic.totalPurchasedQty).toFixed(0)}
                              </td>
                              <td className="px-3 py-2 text-pp-fg-soft">
                                {ic.lastPurchaseDate ? new Date(ic.lastPurchaseDate).toLocaleDateString() : '-'}
                                {ic.lastPurchaseNo && <div className="text-xs text-pp-fg-muted"><bdi dir="ltr">{ic.lastPurchaseNo}</bdi></div>}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    {itemCosts.pagination.totalPages > 1 && (
                      <div className="flex items-center justify-between pt-3 border-t mt-3">
                        <span className="text-sm text-pp-fg-muted">
                          Page {itemCosts.pagination.page} of {itemCosts.pagination.totalPages}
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
                            Previous
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setItemCostPage(p => Math.min(itemCosts.pagination.totalPages, p + 1))}
                            disabled={itemCostPage === itemCosts.pagination.totalPages}
                            className="h-auto min-h-[44px] xl:h-7 xl:min-h-0 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
                          >
                            Next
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
        title="Delete Supplier"
        message={`Are you sure you want to delete "${deleteConfirm.name}"? This action cannot be undone.`}
        confirmText="Delete"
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
