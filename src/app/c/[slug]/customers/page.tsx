'use client'

import { useState, useEffect, useCallback } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { Plus, Pencil, Trash2, Car, ShoppingCart, Wrench, FileText, X, ExternalLink, Download, Upload } from 'lucide-react'
import { usePaginatedData, useTerminology, useDateFormat } from '@/hooks'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { CustomerFormModal } from '@/components/modals'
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
} from '@/components/ui'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { useCompany } from '@/components/providers/CompanyContextProvider'

interface Customer {
  id: string
  name: string
  firstName: string | null
  lastName: string | null
  companyName: string | null
  email: string | null
  phone: string | null
  mobilePhone: string | null
  alternatePhone: string | null
  addressLine1: string | null
  addressLine2: string | null
  city: string | null
  state: string | null
  postalCode: string | null
  country: string | null
  useSameBillingAddress: boolean
  billingAddressLine1: string | null
  billingAddressLine2: string | null
  billingCity: string | null
  billingState: string | null
  billingPostalCode: string | null
  billingCountry: string | null
  taxId: string | null
  taxExempt: boolean
  businessType: 'individual' | 'company'
  creditLimit: string | null
  paymentTerms: string | null
  defaultPaymentMethod: string | null
  customerType: 'retail' | 'wholesale' | 'vip'
  referralSource: string | null
  marketingOptIn: boolean
  birthday: string | null
  notes: string | null
  specialInstructions: string | null
  driverLicenseNumber: string | null
  paymentTermsTemplateId: string | null
  createdAt: string
}

interface Vehicle {
  id: string
  make: string | null
  model: string | null
  year: number | null
  licensePlate: string | null
  vin: string | null
  color: string | null
}

interface Sale {
  id: string
  invoiceNo: string
  total: string
  status: string
  createdAt: string
}

interface WorkOrder {
  id: string
  orderNo: string
  status: string
  grandTotal: string
  createdAt: string
  vehiclePlate: string | null
}

interface Estimate {
  id: string
  estimateNo: string
  status: string
  grandTotal: string
  createdAt: string
}

// Customer type badge colors
const customerTypeColors: Record<string, 'gray' | 'blue' | 'purple'> = {
  retail: 'gray',
  wholesale: 'blue',
  vip: 'purple',
}

export default function CustomersPage() {
  const t = useTerminology()
  const { tenantSlug, currency } = useCompany()
  const { fDate } = useDateFormat()
  const { showExportDialog, openExport, closeExport } = useExport()
  const { showImportWizard, openImport, closeImport } = useImport()
  const [showModal, setShowModal] = useState(false)
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null)
  const [deleteConfirm, setDeleteConfirm] = useState<{ open: boolean; id: string | null; name: string }>({ open: false, id: null, name: '' })
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null)

  // Related data for selected customer
  const [vehicles, setVehicles] = useState<Vehicle[]>([])
  const [sales, setSales] = useState<Sale[]>([])
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([])
  const [estimates, setEstimates] = useState<Estimate[]>([])
  const [loadingRelated, setLoadingRelated] = useState(false)

  const {
    data: customers,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<Customer>({
    endpoint: '/api/customers',
    entityType: 'customer',
    storageKey: 'customers-page-size',
  })

  // Fetch related data when customer is selected
  const fetchRelatedData = useCallback(async (customerId: string) => {
    setLoadingRelated(true)
    try {
      const [vehiclesRes, salesRes, workOrdersRes, estimatesRes] = await Promise.all([
        fetch(`/api/vehicles?customerId=${customerId}&all=true`),
        fetch(`/api/sales?customerId=${customerId}&all=true`),
        fetch(`/api/work-orders?customerId=${customerId}&all=true`),
        fetch(`/api/insurance-estimates?customerId=${customerId}&all=true`),
      ])

      if (vehiclesRes.ok) {
        const data = await vehiclesRes.json()
        setVehicles(Array.isArray(data) ? data : data.data || [])
      }
      if (salesRes.ok) {
        const data = await salesRes.json()
        setSales(Array.isArray(data) ? data : data.data || [])
      }
      if (workOrdersRes.ok) {
        const data = await workOrdersRes.json()
        setWorkOrders(Array.isArray(data) ? data : data.data || [])
      }
      if (estimatesRes.ok) {
        const data = await estimatesRes.json()
        setEstimates(Array.isArray(data) ? data : data.data || [])
      }
    } catch (error) {
      console.error('Error fetching related data:', error)
    } finally {
      setLoadingRelated(false)
    }
  }, [])

  useEffect(() => {
    if (selectedCustomer) {
      fetchRelatedData(selectedCustomer.id)
    }
  }, [selectedCustomer, fetchRelatedData])

  async function handleDelete() {
    if (!deleteConfirm.id) return

    try {
      const res = await fetch(`/api/customers/${deleteConfirm.id}`, { method: 'DELETE' })
      if (res.ok) {
        refresh()
        if (selectedCustomer?.id === deleteConfirm.id) {
          setSelectedCustomer(null)
        }
        toast.success('Customer deleted')
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to delete customer')
      }
    } catch (error) {
      console.error('Error deleting customer:', error)
      toast.error('Failed to delete customer')
    } finally {
      setDeleteConfirm({ open: false, id: null, name: '' })
    }
  }

  function handleEdit(customer: Customer) {
    setEditingCustomer(customer)
    setShowModal(true)
  }

  function handleCloseModal() {
    setShowModal(false)
    setEditingCustomer(null)
  }

  function handleSelectCustomer(customer: Customer) {
    setSelectedCustomer(customer)
  }

  if (loading && customers.length === 0) {
    return <PageLoading text="Loading customers..." />
  }

  return (
    <ListPageLayout
      module={t.sellingModule}
      moduleHref="/selling"
      title={t.customer}
      actionContent={
        <div className="flex items-center gap-2">
          <button
            onClick={openImport}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-fg-soft bg-pp-surface border border-pp-border rounded-pp-sm hover:bg-pp-surface-2"
          >
            <Upload size={16} />
            Import
          </button>
          <button
            onClick={openExport}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-fg-soft bg-pp-surface border border-pp-border rounded-pp-sm hover:bg-pp-surface-2"
          >
            <Download size={16} />
            Export
          </button>
          <button
            onClick={() => setShowModal(true)}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded-pp-sm hover:bg-pp-primary-hover transition-colors"
          >
            <Plus size={16} />
            {t.newCustomer}
          </button>
        </div>
      }
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder="Name, email, phone..."
    >
      <div className="flex gap-6 h-full p-4">
      {/* Left Column - Customer List */}
      <div className={`${selectedCustomer ? 'w-1/2' : 'w-full'} flex flex-col transition-all duration-300`}>
        <div className="bg-pp-surface rounded-pp-sm border border-pp-border flex-1 overflow-hidden flex flex-col">
          <div className="overflow-x-auto flex-1">
            <table className="w-full">
              <caption className="sr-only">List of customers</caption>
              <thead className="bg-pp-surface-2 table-sticky-header">
                <tr>
                  <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">Name</th>
                  <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">Type</th>
                  <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">Phone</th>
                  <th scope="col" className="px-4 py-3 text-start text-xs font-medium text-pp-fg-muted uppercase tracking-wider">City</th>
                  <th scope="col" className="px-4 py-3 text-end text-xs font-medium text-pp-fg-muted uppercase tracking-wider">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pp-border">
                {customers.length === 0 ? (
                  <tr>
                    <td colSpan={5}>
                      <EmptyState
                        title={search ? `No ${t.customers.toLowerCase()} match your search` : `No ${t.customers.toLowerCase()} yet`}
                        description={search ? 'Try adjusting your search terms' : 'Add your first customer to get started'}
                        action={
                          !search && (
                            <Button onClick={() => setShowModal(true)} size="sm">
                              <Plus size={16} className="me-1" />
                              {t.newCustomer}
                            </Button>
                          )
                        }
                      />
                    </td>
                  </tr>
                ) : (
                  customers.map((customer) => (
                    <tr
                      key={customer.id}
                      className={`hover:bg-pp-surface-2 cursor-pointer transition-colors ${selectedCustomer?.id === customer.id ? 'bg-pp-info-soft' : ''}`}
                      onClick={() => handleSelectCustomer(customer)}
                    >
                      <td className="px-4 py-3">
                        <span className="font-medium text-pp-fg">{customer.name}</span>
                      </td>
                      <td className="px-4 py-3">
                        <LabelBadge color={customerTypeColors[customer.customerType || 'retail']}>
                          {customer.customerType || 'retail'}
                        </LabelBadge>
                      </td>
                      <td className="px-4 py-3 text-sm text-pp-fg-soft">{customer.phone || '-'}</td>
                      <td className="px-4 py-3 text-sm text-pp-fg-soft">{customer.city || '-'}</td>
                      <td className="px-4 py-3 text-end" onClick={(e) => e.stopPropagation()}>
                        <button
                          onClick={() => handleEdit(customer)}
                          aria-label={`Edit ${customer.name}`}
                          className="p-1.5 text-pp-fg-muted hover:text-pp-primary hover:bg-pp-info-soft rounded-pp-sm transition-colors"
                        >
                          <Pencil size={16} />
                        </button>
                        <button
                          onClick={() => setDeleteConfirm({ open: true, id: customer.id, name: customer.name })}
                          aria-label={`Delete ${customer.name}`}
                          className="p-1.5 text-pp-fg-muted hover:text-pp-danger hover:bg-pp-danger-soft rounded-pp-sm ms-1 transition-colors"
                        >
                          <Trash2 size={16} />
                        </button>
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

      {/* Right Column - Customer Details */}
      {selectedCustomer && (
        <div className="w-1/2 flex flex-col bg-pp-surface rounded-pp-sm border border-pp-border overflow-hidden">
          {/* Header */}
          <div className="p-4 border-b border-pp-border bg-pp-surface-2 flex justify-between items-start">
            <div>
              <div className="flex items-center gap-3">
                <h2 className="text-lg font-semibold text-pp-fg">{selectedCustomer.name}</h2>
                <LabelBadge color={customerTypeColors[selectedCustomer.customerType || 'retail']}>
                  {selectedCustomer.customerType || 'retail'}
                </LabelBadge>
              </div>
              <div className="mt-1 text-sm text-pp-fg-muted">
                {selectedCustomer.email && <span className="me-4">{selectedCustomer.email}</span>}
                {selectedCustomer.phone && <span>{selectedCustomer.phone}</span>}
              </div>
            </div>
            <button
              onClick={() => setSelectedCustomer(null)}
              className="p-1.5 hover:bg-pp-surface-3 rounded-pp-sm transition-colors text-pp-fg-muted"
            >
              <X size={18} />
            </button>
          </div>

          {/* Content */}
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {loadingRelated ? (
              <div className="flex items-center justify-center py-8">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-pp-primary"></div>
              </div>
            ) : (
              <>
                {/* Customer Info */}
                <SectionCard title="Contact Information" icon={<Car size={16} />} collapsible defaultCollapsed>
                  <FieldGrid columns={2}>
                    <Field label="Email" value={selectedCustomer.email} copyable />
                    <Field label="Phone" value={selectedCustomer.phone} copyable />
                    <Field label="Mobile" value={selectedCustomer.mobilePhone} />
                    <Field label="City" value={selectedCustomer.city} />
                    <Field label="Tax ID" value={selectedCustomer.taxId} />
                    <Field label="Credit Limit" value={selectedCustomer.creditLimit ? displayMoney(parseFloat(selectedCustomer.creditLimit), currency, { symbol: true }) : null} />
                  </FieldGrid>
                </SectionCard>

                {/* Vehicles */}
                <SectionCard
                  title="Vehicles"
                  icon={<Car size={16} />}
                  actions={<span className="text-sm text-pp-fg-muted">{vehicles.length}</span>}
                >
                  {vehicles.length === 0 ? (
                    <p className="text-sm text-pp-fg-muted py-2">No vehicles registered</p>
                  ) : (
                    <div className="space-y-2">
                      {vehicles.map((vehicle) => (
                        <a
                          key={vehicle.id}
                          href={`/c/${tenantSlug}/vehicles?search=${vehicle.licensePlate || vehicle.vin || ''}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-between p-3 bg-pp-surface-2 rounded-pp-sm hover:bg-pp-surface-3 group transition-colors"
                        >
                          <div>
                            <span className="font-medium text-pp-fg">
                              {[vehicle.year, vehicle.make, vehicle.model].filter(Boolean).join(' ') || 'Unknown Vehicle'}
                            </span>
                            {vehicle.licensePlate && (
                              <span className="ms-2 text-sm text-pp-fg-muted">{vehicle.licensePlate}</span>
                            )}
                            {vehicle.color && (
                              <span className="ms-2 text-sm text-pp-fg-muted">({vehicle.color})</span>
                            )}
                          </div>
                          <ExternalLink size={14} className="text-pp-fg-muted opacity-0 group-hover:opacity-100 transition-opacity" />
                        </a>
                      ))}
                    </div>
                  )}
                </SectionCard>

                {/* POS Sales */}
                <SectionCard
                  title="POS Sales"
                  icon={<ShoppingCart size={16} />}
                  actions={<span className="text-sm text-pp-fg-muted">{sales.length}</span>}
                >
                  {sales.length === 0 ? (
                    <p className="text-sm text-pp-fg-muted py-2">No sales recorded</p>
                  ) : (
                    <div className="space-y-2">
                      {sales.slice(0, 10).map((sale) => (
                        <a
                          key={sale.id}
                          href={`/c/${tenantSlug}/sales?search=${sale.invoiceNo}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-between p-3 bg-pp-surface-2 rounded-pp-sm hover:bg-pp-surface-3 group transition-colors"
                        >
                          <div className="flex items-center gap-3">
                            <span className="font-medium text-pp-fg">{sale.invoiceNo}</span>
                            <StatusBadge status={sale.status} size="sm" />
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="font-medium text-pp-fg">{displayMoney(parseFloat(sale.total), currency, { symbol: true })}</span>
                            <span className="text-xs text-pp-fg-muted">
                              {fDate(sale.createdAt)}
                            </span>
                            <ExternalLink size={14} className="text-pp-fg-muted opacity-0 group-hover:opacity-100 transition-opacity" />
                          </div>
                        </a>
                      ))}
                      {sales.length > 10 && (
                        <p className="text-sm text-pp-fg-muted text-center py-2">
                          +{sales.length - 10} more sales
                        </p>
                      )}
                    </div>
                  )}
                </SectionCard>

                {/* Work Orders */}
                <SectionCard
                  title="Work Orders"
                  icon={<Wrench size={16} />}
                  actions={<span className="text-sm text-pp-fg-muted">{workOrders.length}</span>}
                >
                  {workOrders.length === 0 ? (
                    <p className="text-sm text-pp-fg-muted py-2">No work orders</p>
                  ) : (
                    <div className="space-y-2">
                      {workOrders.slice(0, 10).map((wo) => (
                        <a
                          key={wo.id}
                          href={`/c/${tenantSlug}/work-orders/${wo.id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-between p-3 bg-pp-surface-2 rounded-pp-sm hover:bg-pp-surface-3 group transition-colors"
                        >
                          <div className="flex items-center gap-3">
                            <span className="font-medium text-pp-fg">{wo.orderNo}</span>
                            {wo.vehiclePlate && (
                              <span className="text-sm text-pp-fg-muted">{wo.vehiclePlate}</span>
                            )}
                            <StatusBadge status={wo.status} size="sm" />
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="font-medium text-pp-fg">{displayMoney(parseFloat(wo.grandTotal || '0'), currency, { symbol: true })}</span>
                            <span className="text-xs text-pp-fg-muted">
                              {fDate(wo.createdAt)}
                            </span>
                            <ExternalLink size={14} className="text-pp-fg-muted opacity-0 group-hover:opacity-100 transition-opacity" />
                          </div>
                        </a>
                      ))}
                      {workOrders.length > 10 && (
                        <p className="text-sm text-pp-fg-muted text-center py-2">
                          +{workOrders.length - 10} more work orders
                        </p>
                      )}
                    </div>
                  )}
                </SectionCard>

                {/* Insurance Estimates */}
                <SectionCard
                  title="Insurance Estimates"
                  icon={<FileText size={16} />}
                  actions={<span className="text-sm text-pp-fg-muted">{estimates.length}</span>}
                >
                  {estimates.length === 0 ? (
                    <p className="text-sm text-pp-fg-muted py-2">No insurance estimates</p>
                  ) : (
                    <div className="space-y-2">
                      {estimates.slice(0, 10).map((est) => (
                        <a
                          key={est.id}
                          href={`/c/${tenantSlug}/insurance-estimates/${est.id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-between p-3 bg-pp-surface-2 rounded-pp-sm hover:bg-pp-surface-3 group transition-colors"
                        >
                          <div className="flex items-center gap-3">
                            <span className="font-medium text-pp-fg">{est.estimateNo}</span>
                            <StatusBadge status={est.status} size="sm" />
                          </div>
                          <div className="flex items-center gap-3">
                            <span className="font-medium text-pp-fg">{displayMoney(parseFloat(est.grandTotal || '0'), currency, { symbol: true })}</span>
                            <span className="text-xs text-pp-fg-muted">
                              {fDate(est.createdAt)}
                            </span>
                            <ExternalLink size={14} className="text-pp-fg-muted opacity-0 group-hover:opacity-100 transition-opacity" />
                          </div>
                        </a>
                      ))}
                      {estimates.length > 10 && (
                        <p className="text-sm text-pp-fg-muted text-center py-2">
                          +{estimates.length - 10} more estimates
                        </p>
                      )}
                    </div>
                  )}
                </SectionCard>
              </>
            )}
          </div>
        </div>
      )}

      {/* Customer Form Modal */}
      <CustomerFormModal
        isOpen={showModal}
        onClose={handleCloseModal}
        onSaved={() => {
          refresh()
          handleCloseModal()
        }}
        editCustomer={editingCustomer}
      />

      <ConfirmModal
        isOpen={deleteConfirm.open}
        onClose={() => setDeleteConfirm({ open: false, id: null, name: '' })}
        onConfirm={handleDelete}
        title={`Delete ${t.customer}`}
        message={`Are you sure you want to delete "${deleteConfirm.name}"? This action cannot be undone.`}
        confirmText="Delete"
        variant="danger"
      />

      <ExportDialog
        isOpen={showExportDialog}
        onClose={closeExport}
        entity="customers"
        currentFilters={{ search }}
      />

      <ImportWizard
        isOpen={showImportWizard}
        onClose={closeImport}
        defaultEntity="customers"
        onComplete={() => refresh()}
      />
      </div>
    </ListPageLayout>
  )
}
