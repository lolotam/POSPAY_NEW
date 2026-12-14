'use client'

import { useState, useCallback, useMemo } from 'react'
import { useTranslations } from 'next-intl'
import { useCurrency } from '@/hooks/useCurrency'
import { currencyDecimals, moneyInputStep } from '@/lib/money'
import { displayMoney } from '@/lib/utils/money-values'
import { EditableGrid, ColumnDef } from '@/components/ui/editable-grid'
import { LinkFieldOption } from '@/components/ui/link-field'
import { AlertModal } from '@/components/ui/alert-modal'
import { toast } from '@/components/ui/toast'

interface ServiceType {
  id: string
  name: string
  defaultHours: string | null
  defaultRate: string | null
}

interface UserInfo {
  id: string
  fullName: string
}

interface WorkOrderService {
  id: string
  serviceTypeId: string | null
  description: string | null
  hours: string
  rate: string
  amount: string
  serviceType: ServiceType | null
  technician: UserInfo | null
}

interface Technician {
  id: string
  fullName: string
}

// Grid row type - flattened for editing
interface ServiceGridRow {
  [key: string]: unknown
  id: string
  serviceTypeId: string
  serviceName: string
  technicianId: string
  technicianName: string
  hours: number
  rate: number
  amount: number
  isNew?: boolean
}

interface WorkOrderServicesGridProps {
  workOrderId: string
  services: WorkOrderService[]
  technicians: Technician[]
  canModify: boolean
  onRefresh: () => void
  onSaved?: () => void
  searchServiceTypes: (search: string) => Promise<LinkFieldOption[]>
  onCreateServiceType?: (name: string) => void
  expectedUpdatedAt?: string | null
  onConflict?: () => void
}

function generateTempId(): string {
  return `temp-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
}

export function WorkOrderServicesGrid({
  workOrderId,
  services,
  technicians,
  canModify,
  onRefresh,
  onSaved,
  searchServiceTypes,
  onCreateServiceType,
  expectedUpdatedAt,
  onConflict,
}: WorkOrderServicesGridProps) {
  const t = useTranslations('autoService')
  const [updating, setUpdating] = useState(false)
  const [localData, setLocalData] = useState<ServiceGridRow[]>([])
  const [alertModal, setAlertModal] = useState<{ open: boolean; title: string; message: string; variant: 'info' | 'warning' | 'error' | 'success' }>({
    open: false,
    title: '',
    message: '',
    variant: 'info',
  })

  // Convert services to grid rows (source of truth from server)
  const { currency } = useCurrency()
  const serverData = useMemo((): ServiceGridRow[] => {
    return services.map(service => ({
      id: service.id,
      serviceTypeId: service.serviceTypeId || '',
      serviceName: service.serviceType?.name || service.description || t('workOrder.detail.labels.labor'),
      technicianId: service.technician?.id || '',
      technicianName: service.technician?.fullName || '',
      hours: parseFloat(service.hours) || 0,
      rate: parseFloat(service.rate) || 0,
      amount: parseFloat(service.amount) || 0,
    }))
  }, [services, t])

  // Use local data if we have pending edits, otherwise use server data
  const gridData = localData.length > 0 ? localData : serverData

  // Handle local data changes (for manual save mode)
  const handleDataChange = useCallback((newData: ServiceGridRow[]) => {
    setLocalData(newData)
  }, [])

  // Technician options for select
  const technicianOptions = useMemo(() => [
    { value: '', label: t('workOrder.detail.empty.notAssigned') },
    ...technicians.map(t => ({ value: t.id, label: t.fullName }))
  ], [technicians, t])

  // Column definitions
  const columns = useMemo((): ColumnDef<ServiceGridRow>[] => [
    {
      key: 'serviceName',
      label: t('workOrder.detail.labels.service'),
      type: 'link',
      width: '35%',
      editable: canModify,
      fetchOptions: searchServiceTypes,
      onCreateNew: onCreateServiceType,
      createLabel: t('workOrder.detail.actions.addServiceType'),
      placeholder: t('workOrder.detail.placeholders.searchServiceTypes'),
      onChange: (value, _row, _index, option) => {
        // Use option data to populate serviceName and rate
        return {
          serviceTypeId: value as string,
          serviceName: option?.label || '',
          rate: parseFloat(option?.data?.defaultRate as string || '0'),
        }
      },
    },
    {
      key: 'technicianId',
      label: t('workOrder.detail.labels.technician'),
      type: 'select',
      width: '20%',
      editable: canModify,
      options: technicianOptions,
    },
    {
      key: 'hours',
      label: t('workOrder.detail.labels.hours'),
      type: 'number',
      width: '12%',
      align: 'right',
      editable: canModify,
      min: 0,
      step: 0.25,
      precision: 2,
    },
    {
      key: 'rate',
      label: t('workOrder.detail.labels.rate'),
      type: 'currency',
      width: '15%',
      align: 'right',
      editable: canModify,
      min: 0,
      step: Number(moneyInputStep(currency)),
      precision: currencyDecimals(currency),
    },
    {
      key: 'amount',
      label: t('workOrder.detail.labels.amount'),
      type: 'readonly',
      width: '18%',
      align: 'right',
      calculate: (row) => row.hours * row.rate,
      render: (value) => {
        const num = typeof value === 'number' ? value : 0
        return displayMoney(num, currency)
      },
    },
  ], [canModify, technicianOptions, searchServiceTypes, onCreateServiceType, currency, t])

  // Handle batch saving of dirty rows (manual save mode)
  const handleSaveChanges = useCallback(async (
    dirtyRows: { row: ServiceGridRow; index: number; changes: Record<string, unknown> }[],
    deletedRows?: ServiceGridRow[]
  ) => {
    setUpdating(true)
    let hasErrors = false
    let latestUpdatedAt = expectedUpdatedAt

    try {
      // Process deletions first
      if (deletedRows && deletedRows.length > 0) {
        for (const row of deletedRows) {
          if (row.id.startsWith('temp-')) continue // Skip temp rows

          const res = await fetch(`/api/work-orders/${workOrderId}/services?serviceId=${row.id}`, {
            method: 'DELETE',
          })

          if (!res.ok) {
            const data = await res.json()
            setAlertModal({ open: true, title: t('workOrder.detail.errors.title'), message: data.error || t('workOrder.detail.errors.deleteService'), variant: 'error' })
            hasErrors = true
            break
          }
          const data = await res.json()
          if (data?.workOrderUpdatedAt) latestUpdatedAt = data.workOrderUpdatedAt
        }
      }

      // Process updates
      if (!hasErrors) {
        for (const { row, changes } of dirtyRows) {
          // Skip temp rows (new rows handled separately)
          if (row.id.startsWith('temp-')) continue

          // Validate hours
          if ('hours' in changes) {
            const hours = changes.hours as number
            if (hours <= 0) {
              setAlertModal({ open: true, title: t('workOrder.detail.validation.title'), message: t('workOrder.detail.validation.hours'), variant: 'error' })
              hasErrors = true
              break
            }
          }

          // Build update payload
          const updatePayload: Record<string, unknown> = { serviceId: row.id }
          if ('technicianId' in changes) updatePayload.technicianId = changes.technicianId || null
          if ('hours' in changes) updatePayload.hours = changes.hours
          if ('rate' in changes) updatePayload.rate = changes.rate
          if (latestUpdatedAt) updatePayload.expectedUpdatedAt = latestUpdatedAt

          const res = await fetch(`/api/work-orders/${workOrderId}/services`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(updatePayload),
          })

          if (res.status === 409) {
            onConflict?.()
            setAlertModal({
              open: true,
              title: t('workOrder.detail.errors.conflictTitle'),
              message: t('workOrder.detail.errors.gridConflict'),
              variant: 'warning'
            })
            hasErrors = true
            break
          }

          if (!res.ok) {
            const data = await res.json()
            setAlertModal({ open: true, title: t('workOrder.detail.errors.title'), message: data.error || t('workOrder.detail.errors.updateService'), variant: 'error' })
            hasErrors = true
            break
          }
          const data = await res.json()
          if (data?.workOrderUpdatedAt) latestUpdatedAt = data.workOrderUpdatedAt
        }
      }

      if (!hasErrors) {
        toast.success(t('workOrder.detail.state.servicesUpdated'))
        setLocalData([]) // Clear local changes
        onRefresh()
        onSaved?.()
      } else {
        // Refresh to sync UI with server state after partial save
        onRefresh()
      }
    } catch (error) {
      console.error('Error saving services:', error)
      setAlertModal({ open: true, title: t('workOrder.detail.errors.title'), message: t('workOrder.detail.errors.saveChanges'), variant: 'error' })
    } finally {
      setUpdating(false)
    }
  }, [workOrderId, expectedUpdatedAt, onRefresh, onSaved, onConflict, t])

  // Handle adding new row
  const handleRowAdd = useCallback((): ServiceGridRow => {
    return {
      id: generateTempId(),
      serviceTypeId: '',
      serviceName: '',
      technicianId: '',
      technicianName: '',
      hours: 1,
      rate: 0,
      amount: 0,
      isNew: true,
    }
  }, [])

  // Handle deleting row
  const handleRowDelete = useCallback(async (row: ServiceGridRow) => {
    if (row.id.startsWith('temp-')) {
      // Just remove from local state - it's not saved yet
      return
    }

    setUpdating(true)
    try {
      const res = await fetch(`/api/work-orders/${workOrderId}/services?serviceId=${row.id}`, {
        method: 'DELETE',
      })
      if (res.ok) {
        onRefresh()
        onSaved?.()
      } else {
        const data = await res.json()
        setAlertModal({ open: true, title: t('workOrder.detail.errors.title'), message: data.error || t('workOrder.detail.errors.deleteService'), variant: 'error' })
      }
    } catch (error) {
      console.error('Error deleting service:', error)
      setAlertModal({ open: true, title: t('workOrder.detail.errors.title'), message: t('workOrder.detail.errors.deleteService'), variant: 'error' })
    } finally {
      setUpdating(false)
    }
  }, [workOrderId, onRefresh, onSaved, t])

  // Handle grid data changes (for new rows being saved)
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const handleGridChange = useCallback(async (newData: ServiceGridRow[]) => {
    // Find new rows that need to be saved
    const newRows = newData.filter(row => row.isNew && row.serviceTypeId && row.hours > 0)

    for (const row of newRows) {
      setUpdating(true)
      try {
        const res = await fetch(`/api/work-orders/${workOrderId}/services`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            serviceTypeId: row.serviceTypeId || null,
            hours: row.hours,
            rate: row.rate,
            technicianId: row.technicianId || null,
          }),
        })
        if (res.ok) {
          onRefresh()
          onSaved?.()
        } else {
          const data = await res.json()
          setAlertModal({ open: true, title: t('workOrder.detail.errors.title'), message: data.error || t('workOrder.detail.errors.addService'), variant: 'error' })
        }
      } catch (error) {
        console.error('Error adding service:', error)
        setAlertModal({ open: true, title: t('workOrder.detail.errors.title'), message: t('workOrder.detail.errors.addService'), variant: 'error' })
      } finally {
        setUpdating(false)
      }
    }
  }, [workOrderId, onRefresh, onSaved, t])

  return (
    <>
      <EditableGrid
        columns={columns}
        data={gridData}
        onChange={handleDataChange}
        onRowAdd={canModify ? handleRowAdd : undefined}
        onRowDelete={canModify ? handleRowDelete : undefined}
        manualSave={canModify}
        onSaveChanges={handleSaveChanges}
        showRowNumbers
        showDeleteButton={canModify}
        showAddButton={canModify}
        addButtonLabel={t('workOrder.detail.actions.addService')}
        emptyMessage={t('workOrder.detail.empty.services')}
        disabled={!canModify}
        loading={updating}
        footerTotals={[
          { key: 'serviceName', label: t('workOrder.detail.labels.totalFooter') },
          { key: 'amount' },
        ]}
        highlightNewRows
      />

      <AlertModal
        isOpen={alertModal.open}
        onClose={() => setAlertModal({ ...alertModal, open: false })}
        title={alertModal.title}
        message={alertModal.message}
        variant={alertModal.variant}
      />
    </>
  )
}
