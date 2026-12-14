'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import { useRouter, useParams } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, Calendar, Clock, Car, User, Wrench, FileText, Save, CheckCircle, XCircle, Loader2, AlertTriangle } from 'lucide-react'
import { CancellationReasonModal, CustomerFormModal, VehicleModal, ServiceTypeModal } from '@/components/modals'
import { ConfirmModal } from '@/components/ui/confirm-modal'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { CreatableSelect } from '@/components/ui/creatable-select'
import { FormInput, FormSelect, FormTextarea, FormLabel } from '@/components/ui/form-elements'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { useRealtimeData } from '@/hooks'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { DocumentCommentsAndActivity } from '@/components/ui/document-comments'
import { useFormatting } from '@/hooks/useFormatting'
import { appointmentDetailPath, readCreatedAppointmentId } from '@/lib/appointments/created-appointment'

interface Customer {
  id: string
  name: string
  phone: string | null
  email: string | null
}

interface VehicleMake {
  id: string
  name: string
}

interface Vehicle {
  id: string
  make: string
  model: string
  year: number | null
  licensePlate: string | null
  customerId: string | null
}

interface ServiceType {
  id: string
  name: string
}

interface WorkOrder {
  id: string
  orderNo: string
}

interface Appointment {
  id: string
  scheduledDate: string
  scheduledTime: string
  durationMinutes: number
  status: 'scheduled' | 'confirmed' | 'arrived' | 'completed' | 'cancelled' | 'no_show'
  notes: string | null
  customerId: string | null
  vehicleId: string | null
  serviceTypeId: string | null
  workOrderId: string | null
  cancellationReason: string | null
  recurrencePattern: string | null
  customer: Customer | null
  vehicle: Vehicle | null
  serviceType: ServiceType | null
  workOrder: WorkOrder | null
  createdAt: string
  updatedAt: string | null
}

interface Conflict {
  id: string
  customerName: string | null
  serviceName: string | null
  scheduledTime: string
  endTime: string
}

const statusColors: Record<string, string> = {
  scheduled: 'bg-pp-info-soft text-pp-info',
  confirmed: 'bg-pp-success-soft text-pp-success',
  arrived: 'bg-pp-warning-soft text-pp-warning',
  completed: 'bg-pp-primary text-pp-primary-fg',
  cancelled: 'bg-pp-danger-soft text-pp-danger',
  no_show: 'bg-pp-surface-2 text-pp-fg-soft',
}

const statusLabels: Record<string, string> = {
  scheduled: 'Scheduled',
  confirmed: 'Confirmed',
  arrived: 'Arrived',
  completed: 'Completed',
  cancelled: 'Cancelled',
  no_show: 'No Show',
}

const initialFormData = {
  customerId: '',
  vehicleId: '',
  serviceTypeId: '',
  scheduledDate: '',
  scheduledTime: '',
  durationMinutes: '60',
  notes: '',
  recurrencePattern: 'none',
  recurrenceEndDate: '',
}

export default function AppointmentDetailPage() {
  // The formatting of the screen: the day of an appointment is the civil
  // day it names, and the time of an appointment is the wall time it
  // carries, read in the clock of the tenant.
  const formatting = useFormatting()
  const router = useRouter()
  const params = useParams()
  const appointmentId = params.id as string
  const isCreateMode = appointmentId === 'new'
  const { tenantSlug } = useCompany()

  const [appointment, setAppointment] = useState<Appointment | null>(null)
  const [loading, setLoading] = useState(!isCreateMode)
  const [saving, setSaving] = useState(false)
  const [showCancelModal, setShowCancelModal] = useState(false)
  const [showStatusConfirm, setShowStatusConfirm] = useState<string | null>(null)
  const [showCreateWorkOrderModal, setShowCreateWorkOrderModal] = useState(false)
  const [warehouses, setWarehouses] = useState<Array<{ id: string; name: string }>>([])
  const [selectedWarehouseId, setSelectedWarehouseId] = useState('')

  // Editable fields for existing appointments
  const [notes, setNotes] = useState('')
  const [isDirty, setIsDirty] = useState(false)

  // Create mode state
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState('')
  const [formData, setFormData] = useState(initialFormData)

  // Dropdown data
  const [customers, setCustomers] = useState<Customer[]>([])
  const [vehicles, setVehicles] = useState<Vehicle[]>([])
  const [makes, setMakes] = useState<VehicleMake[]>([])
  const [serviceTypes, setServiceTypes] = useState<ServiceType[]>([])

  // Sub-modal states
  const [showCustomerModal, setShowCustomerModal] = useState(false)
  const [showVehicleModal, setShowVehicleModal] = useState(false)
  const [showServiceTypeModal, setShowServiceTypeModal] = useState(false)
  const [pendingNewName, setPendingNewName] = useState('')

  // Conflict detection
  const [conflicts, setConflicts] = useState<Conflict[]>([])
  const [checkingConflicts, setCheckingConflicts] = useState(false)

  // Navigation helper
  const appointmentsPath = tenantSlug ? `/c/${tenantSlug}/appointments` : '/appointments'

  const fetchCustomers = useCallback(async () => {
    try {
      const res = await fetch('/api/customers?all=true')
      if (res.ok) {
        const data = await res.json()
        setCustomers(data)
      } else {
        console.error(`Error fetching customers (${res.status})`)
      }
    } catch (error) {
      console.error('Error fetching customers:', error)
    }
  }, [])

  const fetchVehicles = useCallback(async () => {
    try {
      const res = await fetch('/api/vehicles?all=true')
      if (res.ok) {
        const data = await res.json()
        setVehicles(data)
      } else {
        console.error(`Error fetching vehicles (${res.status})`)
      }
    } catch (error) {
      console.error('Error fetching vehicles:', error)
    }
  }, [])

  const fetchServiceTypes = useCallback(async () => {
    try {
      const res = await fetch('/api/service-types?all=true')
      if (res.ok) {
        const data = await res.json()
        setServiceTypes(data)
      } else {
        console.error(`Error fetching service types (${res.status})`)
      }
    } catch (error) {
      console.error('Error fetching service types:', error)
    }
  }, [])

  const fetchMakes = useCallback(async () => {
    try {
      const res = await fetch('/api/vehicle-makes')
      if (res.ok) {
        const data = await res.json()
        setMakes(data)
      } else {
        console.error(`Error fetching makes (${res.status})`)
      }
    } catch (error) {
      console.error('Error fetching makes:', error)
    }
  }, [])

  // Fetch dropdown data for create mode
  useEffect(() => {
    if (isCreateMode) {
      Promise.all([fetchCustomers(), fetchVehicles(), fetchServiceTypes(), fetchMakes()])
    }
  }, [isCreateMode, fetchCustomers, fetchVehicles, fetchServiceTypes, fetchMakes])

  const fetchAppointment = useCallback(async () => {
    if (isCreateMode) return
    try {
      const res = await fetch(`/api/appointments/${appointmentId}`)
      if (!res.ok) throw new Error('Failed to fetch appointment')
      const data = await res.json()
      setAppointment(data)
      setNotes(data.notes || '')
      setIsDirty(false)
    } catch (error) {
      console.error('Error fetching appointment:', error)
      toast.error('Failed to load appointment')
    } finally {
      setLoading(false)
    }
  }, [appointmentId, isCreateMode])

  // Real-time updates (disabled for create mode)
  useRealtimeData(fetchAppointment, { entityType: 'appointment', enabled: !isCreateMode })

  useEffect(() => {
    if (!isCreateMode) {
      fetchAppointment()
    }
  }, [fetchAppointment, isCreateMode])

  // Check for time slot conflicts
  async function checkConflicts(date: string, time: string, duration: string) {
    if (!date || !time) {
      setConflicts([])
      return
    }

    setCheckingConflicts(true)
    try {
      const res = await fetch('/api/appointments/check-conflicts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scheduledDate: date,
          scheduledTime: time,
          durationMinutes: parseInt(duration) || 60,
        }),
      })

      if (res.ok) {
        const data = await res.json()
        setConflicts(data.conflicts || [])
      }
    } catch (error) {
      console.error('Error checking conflicts:', error)
    } finally {
      setCheckingConflicts(false)
    }
  }

  // Check conflicts when date/time/duration changes
  useEffect(() => {
    if (!isCreateMode) return
    const timer = setTimeout(() => {
      if (formData.scheduledDate && formData.scheduledTime) {
        checkConflicts(formData.scheduledDate, formData.scheduledTime, formData.durationMinutes)
      }
    }, 300)
    return () => clearTimeout(timer)
  }, [formData.scheduledDate, formData.scheduledTime, formData.durationMinutes, isCreateMode])

  // Filter vehicles by selected customer
  const filteredVehicles = useMemo(() => {
    if (!formData.customerId) return vehicles
    const customerVehicles = vehicles.filter(v => v.customerId === formData.customerId)
    const otherVehicles = vehicles.filter(v => v.customerId !== formData.customerId)
    return [...customerVehicles, ...otherVehicles]
  }, [vehicles, formData.customerId])

  // Filter customers by selected vehicle
  const filteredCustomers = useMemo(() => {
    if (!formData.vehicleId) return customers
    const selectedVehicle = vehicles.find(v => v.id === formData.vehicleId)
    if (!selectedVehicle?.customerId) return customers
    const ownerCustomer = customers.filter(c => c.id === selectedVehicle.customerId)
    const otherCustomers = customers.filter(c => c.id !== selectedVehicle.customerId)
    return [...ownerCustomer, ...otherCustomers]
  }, [customers, vehicles, formData.vehicleId])

  const handleNotesChange = (value: string) => {
    setNotes(value)
    setIsDirty(value !== (appointment?.notes || ''))
  }

  const handleSave = async () => {
    if (!appointment) return
    setSaving(true)
    try {
      const res = await fetch(`/api/appointments/${appointmentId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes, expectedUpdatedAt: appointment.updatedAt }),
      })
      if (res.status === 409) {
        toast.error('This appointment was modified by another user. Refreshing...')
        fetchAppointment()
        return
      }
      if (!res.ok) throw new Error('Failed to save')
      const updated = await res.json()
      setAppointment(updated)
      setIsDirty(false)
      toast.success('Appointment updated')
    } catch (error) {
      console.error('Error saving:', error)
      toast.error('Failed to save')
    } finally {
      setSaving(false)
    }
  }

  const handleStatusChange = async (newStatus: string) => {
    if (!appointment) return
    setSaving(true)
    try {
      const res = await fetch(`/api/appointments/${appointmentId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus, expectedUpdatedAt: appointment.updatedAt }),
      })
      if (res.status === 409) {
        toast.error('This appointment was modified by another user. Refreshing...')
        fetchAppointment()
        return
      }
      if (!res.ok) throw new Error('Failed to update status')
      const updated = await res.json()
      setAppointment(updated)
      toast.success(`Status changed to ${statusLabels[newStatus]}`)
    } catch (error) {
      console.error('Error updating status:', error)
      toast.error('Failed to update status')
    } finally {
      setSaving(false)
    }
  }

  const handleCancel = async (reason: string) => {
    if (!appointment) return
    setSaving(true)
    try {
      const res = await fetch(`/api/appointments/${appointmentId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'cancelled', cancellationReason: reason, expectedUpdatedAt: appointment.updatedAt }),
      })
      if (res.status === 409) {
        toast.error('This appointment was modified by another user. Refreshing...')
        fetchAppointment()
        return
      }
      if (!res.ok) throw new Error('Failed to cancel')
      const updated = await res.json()
      setAppointment(updated)
      setShowCancelModal(false)
      toast.success('Appointment cancelled')
    } catch (error) {
      console.error('Error cancelling:', error)
      toast.error('Failed to cancel appointment')
    } finally {
      setSaving(false)
    }
  }

  const openCreateWorkOrderModal = async () => {
    // Fetch warehouses for selection
    try {
      const res = await fetch('/api/warehouses?all=true')
      if (res.ok) {
        const data = await res.json()
        const active = (Array.isArray(data) ? data : data.data || []).filter((w: { isActive?: boolean }) => w.isActive !== false)
        setWarehouses(active)
        if (active.length === 1) {
          setSelectedWarehouseId(active[0].id)
        } else {
          setSelectedWarehouseId('')
        }
      }
    } catch {
      // ignore
    }
    setShowCreateWorkOrderModal(true)
  }

  const handleCreateWorkOrder = async () => {
    if (!appointment) return
    if (!selectedWarehouseId && warehouses.length > 0) {
      toast.error('Please select a warehouse')
      return
    }
    setSaving(true)
    try {
      const res = await fetch(`/api/appointments/${appointment.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ createWorkOrder: true, warehouseId: selectedWarehouseId || undefined }),
      })
      if (!res.ok) {
        const err = await res.json()
        throw new Error(err.error || 'Failed to create work order')
      }
      const data = await res.json()
      setShowCreateWorkOrderModal(false)
      toast.success('Work order created')
      if (data.workOrder) {
        const workOrderPath = tenantSlug ? `/c/${tenantSlug}/work-orders/${data.workOrder.id}` : `/work-orders/${data.workOrder.id}`
        router.push(workOrderPath)
      } else {
        fetchAppointment()
      }
    } catch (error) {
      console.error('Error creating work order:', error)
      toast.error(error instanceof Error ? error.message : 'Failed to create work order')
    } finally {
      setSaving(false)
    }
  }

  const handleCreateAppointment = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!formData.scheduledDate || !formData.scheduledTime) {
      setCreateError('Date and time are required')
      return
    }

    setCreating(true)
    setCreateError('')

    try {
      const res = await fetch('/api/appointments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...formData,
          customerId: formData.customerId || null,
          vehicleId: formData.vehicleId || null,
          serviceTypeId: formData.serviceTypeId || null,
          recurrencePattern: formData.recurrencePattern,
          recurrenceEndDate: formData.recurrencePattern !== 'none' ? formData.recurrenceEndDate : undefined,
        }),
      })

      if (res.ok) {
        const data = await res.json()
        if (data.totalCreated && data.totalCreated > 1) {
          toast.success(`Created ${data.totalCreated} recurring appointments`)
        } else {
          toast.success('Appointment created')
        }
        // The route answers the parent appointment under `appointment`, so the
        // id of the new appointment is read from there and not from the root
        // of the answer: a reader that asks the root finds nothing and builds
        // the address of an appointment that does not exist.
        const createdId = readCreatedAppointmentId(data)
        if (!createdId) {
          setCreateError('Failed to create appointment')
          return
        }
        router.replace(appointmentDetailPath(tenantSlug, createdId))
      } else {
        const data = await res.json()
        setCreateError(data.error || 'Failed to create appointment')
      }
    } catch {
      setCreateError('Failed to create appointment')
    } finally {
      setCreating(false)
    }
  }

  // Create Mode UI
  if (isCreateMode) {
    return (
      <div className="max-w-4xl mx-auto">
        {/* Header */}
        <div className="flex items-center gap-4 mb-6">
          <Link
            href={appointmentsPath}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-fg hover:bg-pp-surface-2 rounded"
          >
            <ArrowLeft size={20} className="rtl:-scale-x-100" />
          </Link>
          <div>
            <h1 className="text-2xl font-bold text-pp-fg">New Appointment</h1>
            <p className="text-pp-fg-muted">Schedule a new appointment</p>
          </div>
        </div>

        {/* Create Form */}
        <form onSubmit={handleCreateAppointment} className="bg-pp-surface rounded border border-pp-border p-4 sm:p-6">
          {createError && (
            <div className="mb-4 p-3 bg-pp-danger-soft border border-pp-danger rounded flex items-center gap-2">
              <AlertTriangle className="text-pp-danger" size={18} />
              <span className="text-pp-danger">{createError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <FormLabel>Vehicle</FormLabel>
              <CreatableSelect
                options={filteredVehicles.map(v => ({
                  value: v.id,
                  label: `${v.licensePlate ? `[${v.licensePlate}] ` : ''}${v.year ? `${v.year} ` : ''}${v.make} ${v.model}${formData.customerId && v.customerId !== formData.customerId ? ' (Other Owner)' : ''}`
                }))}
                value={formData.vehicleId}
                onChange={(value) => {
                  const vehicle = vehicles.find(v => v.id === value)
                  setFormData({
                    ...formData,
                    vehicleId: value,
                    customerId: vehicle?.customerId || formData.customerId
                  })
                }}
                onCreateNew={() => setShowVehicleModal(true)}
                placeholder="Select Vehicle"
                createLabel="Add vehicle"
              />
            </div>
            <div>
              <FormLabel required>Customer</FormLabel>
              <CreatableSelect
                options={filteredCustomers.map(c => {
                  const selectedVehicle = vehicles.find(v => v.id === formData.vehicleId)
                  const isNotOwner = formData.vehicleId && selectedVehicle?.customerId && selectedVehicle.customerId !== c.id
                  return { value: c.id, label: `${c.name}${isNotOwner ? ' (Not Owner)' : ''}` }
                })}
                value={formData.customerId}
                onChange={(value) => setFormData({ ...formData, customerId: value })}
                onCreateNew={(name) => {
                  setPendingNewName(name)
                  setShowCustomerModal(true)
                }}
                placeholder="Select Customer"
                createLabel="Add customer"
              />
            </div>
            <div>
              <FormLabel>Service Type</FormLabel>
              <CreatableSelect
                options={serviceTypes.map(st => ({ value: st.id, label: st.name }))}
                value={formData.serviceTypeId}
                onChange={(value) => setFormData({ ...formData, serviceTypeId: value })}
                onCreateNew={(name) => {
                  setPendingNewName(name)
                  setShowServiceTypeModal(true)
                }}
                placeholder="Select Service"
                createLabel="Add service type"
              />
            </div>
            <div>
              <FormLabel required>Date</FormLabel>
              <FormInput
                type="date"
                value={formData.scheduledDate}
                onChange={(e) => setFormData({ ...formData, scheduledDate: e.target.value })}
                required
              />
            </div>
            <div>
              <FormLabel required>Time</FormLabel>
              <FormInput
                type="time"
                value={formData.scheduledTime}
                onChange={(e) => setFormData({ ...formData, scheduledTime: e.target.value })}
                required
              />
            </div>
            <div>
              <FormLabel>Duration</FormLabel>
              <FormSelect
                value={formData.durationMinutes}
                onChange={(e) => setFormData({ ...formData, durationMinutes: e.target.value })}
              >
                <option value="30">30 minutes</option>
                <option value="60">1 hour</option>
                <option value="90">1.5 hours</option>
                <option value="120">2 hours</option>
                <option value="180">3 hours</option>
                <option value="240">4 hours</option>
              </FormSelect>
            </div>

            {/* Recurring appointment fields */}
            <div>
              <FormLabel>Repeat</FormLabel>
              <FormSelect
                value={formData.recurrencePattern}
                onChange={(e) => setFormData({ ...formData, recurrencePattern: e.target.value })}
              >
                <option value="none">Does not repeat</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="biweekly">Every 2 weeks</option>
                <option value="monthly">Monthly</option>
              </FormSelect>
            </div>
            {formData.recurrencePattern !== 'none' && (
              <div>
                <FormLabel required>Repeat Until</FormLabel>
                <FormInput
                  type="date"
                  value={formData.recurrenceEndDate}
                  onChange={(e) => setFormData({ ...formData, recurrenceEndDate: e.target.value })}
                  min={formData.scheduledDate || undefined}
                  required={formData.recurrencePattern !== 'none'}
                />
              </div>
            )}

            <div className="md:col-span-3">
              <FormLabel>Notes</FormLabel>
              <FormTextarea
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                rows={2}
              />
            </div>

            {/* Conflict Warning */}
            {conflicts.length > 0 && (
              <div className="md:col-span-3 p-3 bg-pp-warning-soft border border-pp-warning rounded">
                <p className="text-sm font-medium text-pp-warning mb-2">
                  Time Slot Conflict Detected
                </p>
                <p className="text-sm text-pp-warning mb-2">
                  The selected time overlaps with {conflicts.length} existing appointment{conflicts.length > 1 ? 's' : ''}:
                </p>
                <ul className="text-sm text-pp-warning space-y-1">
                  {conflicts.map((c) => (
                    <li key={c.id} className="flex items-center gap-2">
                      <span className="font-medium">
          {formatting.formatWallTime(c.scheduledTime)} - {formatting.formatWallTime(c.endTime)}
        </span>
                      {c.customerName && <span>• {c.customerName}</span>}
                      {c.serviceName && <span>• {c.serviceName}</span>}
                    </li>
                  ))}
                </ul>
                <p className="text-xs text-pp-warning mt-2">
                  You can still create this appointment, but consider adjusting the time.
                </p>
              </div>
            )}
            {checkingConflicts && (
              <div className="md:col-span-3 text-sm text-pp-fg-muted">
                Checking for conflicts...
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-4 mt-4 border-t border-pp-border">
            <Link
              href={appointmentsPath}
              className="min-h-[44px] xl:min-h-0 inline-flex items-center justify-center px-4 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg-soft rounded hover:bg-pp-surface-2"
            >
              Cancel
            </Link>
            <button
              type="submit"
              disabled={creating}
              className="min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 flex items-center gap-2"
            >
              {creating && <Loader2 className="animate-spin" size={16} />}
              Create Appointment
            </button>
          </div>
        </form>

        {/* Sub-modals */}
        <CustomerFormModal
          isOpen={showCustomerModal}
          onClose={() => {
            setShowCustomerModal(false)
            setPendingNewName('')
          }}
          onSaved={(customer) => {
            setCustomers([...customers, customer])
            setFormData({ ...formData, customerId: customer.id })
          }}
          initialName={pendingNewName}
        />

        <VehicleModal
          isOpen={showVehicleModal}
          onClose={() => setShowVehicleModal(false)}
          onCreated={(vehicle) => {
            fetchVehicles()
            setFormData({ ...formData, vehicleId: vehicle.id })
          }}
          customers={customers}
          makes={makes}
          onMakesUpdated={fetchMakes}
          onCustomersUpdated={fetchCustomers}
          selectedCustomerId={formData.customerId}
        />

        <ServiceTypeModal
          isOpen={showServiceTypeModal}
          onClose={() => {
            setShowServiceTypeModal(false)
            setPendingNewName('')
          }}
          onCreated={(serviceType) => {
            setServiceTypes([...serviceTypes, serviceType])
            setFormData({ ...formData, serviceTypeId: serviceType.id })
          }}
          initialName={pendingNewName}
        />
      </div>
    )
  }

  // Loading state for existing appointment
  if (loading) {
    return <PageLoading text="Loading appointment..." />
  }

  if (!appointment) {
    return (
      <div className="text-center py-12">
        <p className="text-pp-fg-muted">Appointment not found</p>
        <Link href={appointmentsPath} className="text-pp-accent hover:text-pp-accent-hover hover:underline mt-2 inline-block">
          Back to Appointments
        </Link>
      </div>
    )
  }

  const canModify = !['completed', 'cancelled', 'no_show'].includes(appointment.status)
  const canCreateWorkOrder = ['scheduled', 'confirmed', 'arrived'].includes(appointment.status) && !appointment.workOrderId

  return (
    <div className="max-w-4xl mx-auto">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div className="flex items-center gap-4">
          <Link
            href={appointmentsPath}
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-2 text-pp-fg hover:bg-pp-surface-2 rounded"
          >
            <ArrowLeft size={20} className="rtl:-scale-x-100" />
          </Link>
          <div>
            <h1 className="text-2xl font-bold text-pp-fg">Appointment Details</h1>
            <p className="text-pp-fg-muted">
              {formatting.formatCivilDate(appointment.scheduledDate, { style: 'full' })}
            </p>
          </div>
        </div>
        <span className={`px-3 py-1 rounded-full text-sm font-medium ${statusColors[appointment.status]}`}>
          {statusLabels[appointment.status]}
        </span>
      </div>

      {/* Main Content */}
      <div className="bg-pp-surface rounded border border-pp-border p-4 sm:p-6 space-y-6">
        {/* Date & Time */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-pp-info-soft rounded">
              <Calendar className="text-pp-info" size={20} />
            </div>
            <div>
              <p className="text-sm text-pp-fg-muted">Date</p>
              <p className="font-medium text-pp-fg">
                {formatting.formatCivilDate(appointment.scheduledDate)}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <div className="p-2 bg-pp-success-soft rounded">
              <Clock className="text-pp-success" size={20} />
            </div>
            <div>
              <p className="text-sm text-pp-fg-muted">Time</p>
              <p className="font-medium text-pp-fg">{formatting.formatWallTime(appointment.scheduledTime)}</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <div className="p-2 bg-pp-info-soft rounded">
              <Clock className="text-pp-info" size={20} />
            </div>
            <div>
              <p className="text-sm text-pp-fg-muted">Duration</p>
              <p className="font-medium text-pp-fg">{appointment.durationMinutes} minutes</p>
            </div>
          </div>
        </div>

        {/* Customer & Vehicle */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t border-pp-border">
          <div className="flex items-start gap-3">
            <div className="p-2 bg-pp-surface-2 rounded">
              <User className="text-pp-fg-muted" size={20} />
            </div>
            <div>
              <p className="text-sm text-pp-fg-muted">Customer</p>
              {appointment.customer ? (
                <>
                  <p className="font-medium text-pp-fg">{appointment.customer.name}</p>
                  {appointment.customer.phone && (
                    <p className="text-sm text-pp-fg-muted"><bdi dir="ltr">{appointment.customer.phone}</bdi></p>
                  )}
                </>
              ) : (
                <p className="text-pp-fg-muted">-</p>
              )}
            </div>
          </div>
          <div className="flex items-start gap-3">
            <div className="p-2 bg-pp-surface-2 rounded">
              <Car className="text-pp-fg-muted" size={20} />
            </div>
            <div>
              <p className="text-sm text-pp-fg-muted">Vehicle</p>
              {appointment.vehicle ? (
                <>
                  <p className="font-medium text-pp-fg">
                    {appointment.vehicle.year} {appointment.vehicle.make} {appointment.vehicle.model}
                  </p>
                  {appointment.vehicle.licensePlate && (
                    <p className="text-sm text-pp-fg-muted"><bdi dir="ltr">{appointment.vehicle.licensePlate}</bdi></p>
                  )}
                </>
              ) : (
                <p className="text-pp-fg-muted">-</p>
              )}
            </div>
          </div>
        </div>

        {/* Service & Work Order */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t border-pp-border">
          <div className="flex items-start gap-3">
            <div className="p-2 bg-pp-surface-2 rounded">
              <Wrench className="text-pp-fg-muted" size={20} />
            </div>
            <div>
              <p className="text-sm text-pp-fg-muted">Service Type</p>
              <p className="font-medium text-pp-fg">
                {appointment.serviceType?.name || '-'}
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <div className="p-2 bg-pp-surface-2 rounded">
              <FileText className="text-pp-fg-muted" size={20} />
            </div>
            <div>
              <p className="text-sm text-pp-fg-muted">Work Order</p>
              {appointment.workOrder ? (
                <Link
                  href={tenantSlug ? `/c/${tenantSlug}/work-orders/${appointment.workOrder.id}` : `/work-orders/${appointment.workOrder.id}`}
                  className="font-medium text-pp-accent hover:text-pp-accent-hover hover:underline"
                >
                  <bdi dir="ltr">{appointment.workOrder.orderNo}</bdi>
                </Link>
              ) : (
                <p className="text-pp-fg-muted">-</p>
              )}
            </div>
          </div>
        </div>

        {/* Notes */}
        <div className="pt-4 border-t border-pp-border">
          <label className="block text-sm font-medium text-pp-fg-soft mb-2">
            Notes
          </label>
          <textarea
            value={notes}
            onChange={(e) => handleNotesChange(e.target.value)}
            disabled={!canModify}
            rows={3}
            className="w-full px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring disabled:opacity-50 disabled:cursor-not-allowed"
            placeholder="Add notes..."
          />
        </div>

        {/* Cancellation Reason */}
        {appointment.status === 'cancelled' && appointment.cancellationReason && (
          <div className="p-4 bg-pp-danger-soft border border-pp-danger rounded">
            <p className="text-sm font-medium text-pp-danger">Cancellation Reason:</p>
            <p className="text-pp-danger">{appointment.cancellationReason}</p>
          </div>
        )}

        {/* Actions */}
        {canModify && (
          <div className="pt-4 border-t border-pp-border flex flex-wrap gap-3">
            {isDirty && (
              <button
                onClick={handleSave}
                disabled={saving}
                className="min-h-[44px] xl:min-h-0 flex items-center gap-2 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50"
              >
                {saving ? <Loader2 className="animate-spin" size={16} /> : <Save size={16} />}
                Save Changes
              </button>
            )}

            {appointment.status === 'scheduled' && (
              <button
                onClick={() => setShowStatusConfirm('confirmed')}
                disabled={saving}
                className="min-h-[44px] xl:min-h-0 flex items-center gap-2 px-4 py-2 bg-pp-success text-pp-primary-fg rounded hover:bg-pp-success/90 disabled:opacity-50"
              >
                <CheckCircle size={16} />
                Confirm
              </button>
            )}

            {appointment.status === 'confirmed' && (
              <button
                onClick={() => setShowStatusConfirm('arrived')}
                disabled={saving}
                className="min-h-[44px] xl:min-h-0 flex items-center gap-2 px-4 py-2 bg-pp-warning text-pp-primary-fg rounded hover:bg-pp-warning/90 disabled:opacity-50"
              >
                <CheckCircle size={16} />
                Mark Arrived
              </button>
            )}

            {canCreateWorkOrder && (
              <button
                onClick={openCreateWorkOrderModal}
                disabled={saving}
                className="min-h-[44px] xl:min-h-0 flex items-center gap-2 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50"
              >
                <FileText size={16} />
                Create Work Order
              </button>
            )}

            <button
              onClick={() => setShowCancelModal(true)}
              disabled={saving}
              className="min-h-[44px] xl:min-h-0 flex items-center gap-2 px-4 py-2 border border-pp-danger text-pp-danger rounded hover:bg-pp-danger-soft disabled:opacity-50"
            >
              <XCircle size={16} />
              Cancel Appointment
            </button>
          </div>
        )}
      </div>

      {/* Comments & Activity */}
      <DocumentCommentsAndActivity
        documentType="appointment"
        documentId={appointmentId}
        entityType="appointment"
      />

      {/* Cancel Modal */}
      <ConfirmModal
        isOpen={!!showStatusConfirm}
        onClose={() => setShowStatusConfirm(null)}
        onConfirm={() => { const s = showStatusConfirm; setShowStatusConfirm(null); if (s) handleStatusChange(s) }}
        title={`${showStatusConfirm === 'confirmed' ? 'Confirm' : showStatusConfirm === 'arrived' ? 'Mark Arrived' : statusLabels[showStatusConfirm || ''] || 'Update'} Appointment`}
        message={`Are you sure you want to ${showStatusConfirm === 'confirmed' ? 'confirm' : showStatusConfirm === 'arrived' ? 'mark as arrived' : `change the status to "${statusLabels[showStatusConfirm || ''] || showStatusConfirm}"`} this appointment?`}
        confirmText={showStatusConfirm === 'confirmed' ? 'Confirm' : showStatusConfirm === 'arrived' ? 'Mark Arrived' : 'Confirm'}
        variant="info"
        processing={saving}
      />

      <CancellationReasonModal
        isOpen={showCancelModal}
        onClose={() => setShowCancelModal(false)}
        onConfirm={handleCancel}
        title="Cancel Appointment"
        itemName={`Appointment on ${formatting.formatCivilDate(appointment.scheduledDate)}`}
        processing={saving}
        documentType="work_order"
      />

      {/* Create Work Order Modal */}
      <Modal
        isOpen={showCreateWorkOrderModal}
        onClose={() => { if (!saving) setShowCreateWorkOrderModal(false) }}
        title="Create Work Order"
        size="sm"
        footer={
          <div className="flex justify-end gap-3">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setShowCreateWorkOrderModal(false)}
              disabled={saving}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm border border-pp-border-strong bg-pp-surface text-pp-fg-soft shadow-none hover:bg-pp-surface-2 active:bg-pp-surface-3"
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleCreateWorkOrder}
              disabled={saving || (warehouses.length > 1 && !selectedWarehouseId)}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50"
            >
              {saving ? 'Creating...' : 'Create Work Order'}
            </Button>
          </div>
        }
      >
        <p className="text-sm text-pp-fg-soft mb-4">
          This will create a new work order for this appointment and link them together.
        </p>
        {warehouses.length > 1 && (
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">Warehouse</label>
            <select
              value={selectedWarehouseId}
              onChange={(e) => setSelectedWarehouseId(e.target.value)}
              className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded text-sm focus:outline-none focus:ring-2 focus:ring-pp-ring"
            >
              <option value="">Select warehouse...</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
          </div>
        )}
      </Modal>
    </div>
  )
}
