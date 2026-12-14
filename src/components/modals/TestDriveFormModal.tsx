'use client'

import { useState, useEffect, useCallback } from 'react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { FormInput, FormSelect, FormLabel } from '@/components/ui/form-elements'
import { LinkField, type LinkFieldOption } from '@/components/ui/link-field'
import { toast } from '@/components/ui/toast'
import { vehicleListLabel } from '@/lib/dealership/vehicle-names'

interface VehicleOption {
  id: string
  stockNo: string | null
  make: string | null
  model: string | null
  makeName?: string | null
  modelName?: string | null
  year: number | null
}

interface StaffMember {
  id: string
  name: string
}

interface TestDrive {
  id: string
  vehicleInventoryId: string | null
  customerName: string
  customerPhone: string | null
  customerEmail: string | null
  scheduledDate: string
  scheduledTime: string | null
  durationMinutes: number | null
  salesperson: string | null
  status: string
  notes: string | null
}

interface TestDriveFormModalProps {
  isOpen: boolean
  onClose: () => void
  onSuccess: () => void
  editItem?: TestDrive | null
}

const initialFormData = {
  vehicleInventoryId: '',
  customerName: '',
  customerPhone: '',
  customerEmail: '',
  scheduledDate: '',
  scheduledTime: '',
  durationMinutes: '30',
  salespersonId: '',
  salesperson: '',
  notes: '',
  status: 'scheduled',
}

export function TestDriveFormModal({ isOpen, onClose, onSuccess, editItem }: TestDriveFormModalProps) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [formData, setFormData] = useState(initialFormData)
  const [vehicles, setVehicles] = useState<VehicleOption[]>([])
  const [staff, setStaff] = useState<StaffMember[]>([])
  // Whether a person picked or cleared the salesperson in this form. Until then
  // a record that is edited keeps the member it was saved with.
  const [salespersonTouched, setSalespersonTouched] = useState(false)

  const fetchVehicles = useCallback(async () => {
    try {
      const res = await fetch('/api/vehicle-inventory?all=true&status=available')
      if (res.ok) {
        const data = await res.json()
        const items = Array.isArray(data) ? data : (data.data || [])
        setVehicles(items)
      }
    } catch (error) {
      console.error('Error fetching vehicles:', error)
    }
  }, [])

  // The staff of the company: the salesperson is one of them, so the field
  // offers the names of the company.
  const fetchStaff = useCallback(async () => {
    try {
      const res = await fetch('/api/users/directory')
      if (res.ok) {
        const data = await res.json()
        const items = Array.isArray(data) ? data : (data.data || [])
        setStaff(items.map((member: { id: string; name?: string; fullName?: string }) => ({
          id: member.id,
          name: member.name ?? member.fullName ?? '',
        })))
      }
    } catch (error) {
      console.error('Error fetching staff:', error)
    }
  }, [])

  // The staff member of a saved record is found by the name the record shows,
  // when one member of the company carries it: the picker then holds an id, and
  // clearing the field is a change the form can see.
  const savedMember = !salespersonTouched && editItem?.salesperson
    ? staff.filter((member) => member.name.toLowerCase() === editItem.salesperson!.trim().toLowerCase())
    : []
  const salespersonId = salespersonTouched
    ? formData.salespersonId
    : savedMember.length === 1 ? savedMember[0].id : ''

  const searchStaff = useCallback(async (search: string): Promise<LinkFieldOption[]> => {
    const needle = search.trim().toLowerCase()
    return staff
      .filter((member) => member.name && member.name.toLowerCase().includes(needle))
      .map((member) => ({ value: member.id, label: member.name }))
  }, [staff])

  useEffect(() => {
    if (isOpen) {
      fetchVehicles()
      fetchStaff()
      if (editItem) {
        setSalespersonTouched(false)
        setFormData({
          vehicleInventoryId: editItem.vehicleInventoryId || '',
          customerName: editItem.customerName || '',
          customerPhone: editItem.customerPhone || '',
          customerEmail: editItem.customerEmail || '',
          scheduledDate: editItem.scheduledDate ? editItem.scheduledDate.split('T')[0] : '',
          scheduledTime: editItem.scheduledTime || '',
          durationMinutes: editItem.durationMinutes ? String(editItem.durationMinutes) : '30',
          salespersonId: '',
          salesperson: editItem.salesperson || '',
          notes: editItem.notes || '',
          status: editItem.status || 'scheduled',
        })
      } else {
        resetForm()
      }
    }
  }, [isOpen, editItem, fetchVehicles, fetchStaff])

  function resetForm() {
    setSalespersonTouched(false)
    setFormData(initialFormData)
    setError('')
  }

  function handleClose() {
    resetForm()
    onClose()
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    if (!formData.customerName.trim()) {
      setError('Customer name is required')
      return
    }
    if (!formData.scheduledDate) {
      setError('Scheduled date is required')
      return
    }

    setSaving(true)
    setError('')

    try {
      const isEdit = editItem?.id
      const url = isEdit ? `/api/test-drives/${editItem.id}` : '/api/test-drives'
      const method = isEdit ? 'PUT' : 'POST'

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vehicleInventoryId: formData.vehicleInventoryId || null,
          customerName: formData.customerName.trim(),
          customerPhone: formData.customerPhone || null,
          customerEmail: formData.customerEmail || null,
          scheduledDate: formData.scheduledDate,
          scheduledTime: formData.scheduledTime || null,
          durationMinutes: formData.durationMinutes ? parseInt(formData.durationMinutes) : 30,
          // The salesperson is a staff member of the company: the picker sends
          // the id. A record that nobody changed sends nothing, so the server
          // keeps the member it has, even when the name of that member moved.
          ...(salespersonId
            ? { salespersonId }
            : salespersonTouched
              ? { salespersonId: null }
              : {}),
          notes: formData.notes || null,
          status: formData.status,
        }),
      })

      if (res.ok) {
        toast.success(isEdit ? 'Test drive updated' : 'Test drive scheduled')
        onSuccess()
        handleClose()
      } else {
        const data = await res.json()
        const message = data.error || 'Failed to save test drive'
        setError(message)
        if (res.status === 400) toast.error(message)
      }
    } catch {
      setError('Failed to save test drive')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={editItem ? 'Edit Test Drive' : 'Schedule Test Drive'}
      size="lg"
      footer={
        <div className="flex items-center justify-end gap-3">
          <Button
            type="button"
            variant="secondary"
            onClick={handleClose}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-normal text-pp-fg-soft bg-pp-surface border border-pp-border-strong rounded shadow-none hover:bg-pp-surface-2 active:bg-pp-surface-3"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            form="test-drive-form"
            disabled={saving}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50"
          >
            {saving ? 'Saving...' : editItem ? 'Update' : 'Schedule Test Drive'}
          </Button>
        </div>
      }
    >
      <form id="test-drive-form" onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="p-3 bg-pp-danger-soft text-pp-danger rounded text-sm">
            {error}
          </div>
        )}

        {/* Vehicle Selection */}
        <div>
          <FormLabel htmlFor="vehicleInventoryId">Vehicle</FormLabel>
          <FormSelect
            id="vehicleInventoryId"
            value={formData.vehicleInventoryId}
            onChange={(e) => setFormData(prev => ({ ...prev, vehicleInventoryId: e.target.value }))}
          >
            <option value="">Select vehicle</option>
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {`${v.stockNo ? `${v.stockNo} - ` : ''}${vehicleListLabel(v)}`}
              </option>
            ))}
          </FormSelect>
        </div>

        {/* Customer Info */}
        <div className="border-t border-pp-border pt-4">
          <h3 className="text-sm font-semibold text-pp-fg mb-3">Customer Information</h3>
          <div className="space-y-3">
            <div>
              <FormLabel htmlFor="customerName">Customer Name *</FormLabel>
              <FormInput
                id="customerName"
                value={formData.customerName}
                onChange={(e) => setFormData(prev => ({ ...prev, customerName: e.target.value }))}
                placeholder="Full name"
                required
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <FormLabel htmlFor="customerPhone">Phone</FormLabel>
                <FormInput
                  id="customerPhone"
                  type="tel"
                  value={formData.customerPhone}
                  onChange={(e) => setFormData(prev => ({ ...prev, customerPhone: e.target.value }))}
                  placeholder="Phone number"
                />
              </div>
              <div>
                <FormLabel htmlFor="customerEmail">Email</FormLabel>
                <FormInput
                  id="customerEmail"
                  type="email"
                  value={formData.customerEmail}
                  onChange={(e) => setFormData(prev => ({ ...prev, customerEmail: e.target.value }))}
                  placeholder="Email address"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Scheduling */}
        <div className="border-t border-pp-border pt-4">
          <h3 className="text-sm font-semibold text-pp-fg mb-3">Schedule</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <FormLabel htmlFor="scheduledDate">Date *</FormLabel>
              <FormInput
                id="scheduledDate"
                type="date"
                value={formData.scheduledDate}
                onChange={(e) => setFormData(prev => ({ ...prev, scheduledDate: e.target.value }))}
                required
              />
            </div>
            <div>
              <FormLabel htmlFor="scheduledTime">Time</FormLabel>
              <FormInput
                id="scheduledTime"
                type="time"
                value={formData.scheduledTime}
                onChange={(e) => setFormData(prev => ({ ...prev, scheduledTime: e.target.value }))}
              />
            </div>
            <div>
              <FormLabel htmlFor="durationMinutes">Duration (min)</FormLabel>
              <FormSelect
                id="durationMinutes"
                value={formData.durationMinutes}
                onChange={(e) => setFormData(prev => ({ ...prev, durationMinutes: e.target.value }))}
              >
                <option value="15">15 min</option>
                <option value="30">30 min</option>
                <option value="45">45 min</option>
                <option value="60">60 min</option>
                <option value="90">90 min</option>
              </FormSelect>
            </div>
          </div>
        </div>

        {/* Salesperson & Notes */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <FormLabel id="test-drive-salesperson-label">Salesperson</FormLabel>
            <div role="group" aria-labelledby="test-drive-salesperson-label">
              <LinkField
                value={salespersonId}
                displayValue={formData.salesperson}
                placeholder="Select a sales rep"
                fetchOptions={searchStaff}
                onChange={(value, option) => {
                  setSalespersonTouched(true)
                  setFormData(prev => ({
                    ...prev,
                    salespersonId: value,
                    salesperson: option?.label ?? '',
                  }))
                }}
              />
            </div>
          </div>
          <div>
            <FormLabel htmlFor="testDriveStatus">Status</FormLabel>
            <FormSelect
              id="testDriveStatus"
              value={formData.status}
              onChange={(e) => setFormData(prev => ({ ...prev, status: e.target.value }))}
            >
              <option value="scheduled">Scheduled</option>
              <option value="in_progress">In Progress</option>
              <option value="completed">Completed</option>
              <option value="no_show">No Show</option>
            </FormSelect>
          </div>
        </div>

        <div>
          <FormLabel htmlFor="notes">Notes</FormLabel>
          <textarea
            id="notes"
            value={formData.notes}
            onChange={(e) => setFormData(prev => ({ ...prev, notes: e.target.value }))}
            placeholder="Additional notes..."
            rows={3}
            className="w-full rounded-md border border-pp-border-strong bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
          />
        </div>
      </form>
    </Modal>
  )
}
