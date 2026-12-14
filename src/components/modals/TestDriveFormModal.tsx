'use client'

import { useTranslations } from 'next-intl'
import { dealershipVehicleListLabel, localizeApiError } from '@/app/c/[slug]/dealership/_components/dealership-labels'
import { useFormatting } from '@/hooks/useFormatting'

import { useState, useEffect, useCallback } from 'react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { FormInput, FormSelect, FormLabel } from '@/components/ui/form-elements'
import { LinkField, type LinkFieldOption } from '@/components/ui/link-field'
import { toast } from '@/components/ui/toast'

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
  const t = useTranslations('dealership')
  const formatting = useFormatting()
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
      setError(t('testDriveForm.customerNameIsRequired'))
      return
    }
    if (!formData.scheduledDate) {
      setError(t('testDriveForm.scheduledDateIsRequired'))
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
        toast.success(isEdit ? t('testDriveForm.testDriveUpdated') : t('testDriveForm.testDriveScheduled'))
        onSuccess()
        handleClose()
      } else {
        const data = await res.json()
        const message = localizeApiError(formatting.context.locale, data.error, t) || t('testDriveForm.failedToSaveTestDrive')
        setError(message)
        if (res.status === 400) toast.error(message)
      }
    } catch {
      setError(t('testDriveForm.failedToSaveTestDrive'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={editItem ? t('testDriveForm.editTestDrive') : t('testDriveForm.scheduleTestDrive')}
      size="lg"
      footer={
        <div className="flex items-center justify-end gap-3">
          <Button
            type="button"
            variant="secondary"
            onClick={handleClose}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-normal text-pp-fg-soft bg-pp-surface border border-pp-border-strong rounded shadow-none hover:bg-pp-surface-2 active:bg-pp-surface-3"
          >
            {t('shared.cancel')}
          </Button>
          <Button
            type="submit"
            form="test-drive-form"
            disabled={saving}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50"
          >
            {saving ? t('shared.saving') : editItem ? t('testDriveForm.update') : t('testDriveForm.scheduleTestDrive')}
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
          <FormLabel htmlFor="vehicleInventoryId">{t('shared.vehicle')}</FormLabel>
          <FormSelect
            id="vehicleInventoryId"
            value={formData.vehicleInventoryId}
            onChange={(e) => setFormData(prev => ({ ...prev, vehicleInventoryId: e.target.value }))}
          >
            <option value="">{t('testDriveForm.selectVehicle')}</option>
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {t('testDriveForm.vehicleOption', {
                  hasStock: v.stockNo ? 'yes' : 'no',
                  stockNo: v.stockNo ?? '',
                  name: dealershipVehicleListLabel(v, t('shared.vehicle')),
                })}
              </option>
            ))}
          </FormSelect>
        </div>

        {/* Customer Info */}
        <div className="border-t border-pp-border pt-4">
          <h3 className="text-sm font-semibold text-pp-fg mb-3">{t('testDriveForm.customerInformation')}</h3>
          <div className="space-y-3">
            <div>
              <FormLabel htmlFor="customerName">{t('testDriveForm.customerName')}</FormLabel>
              <FormInput
                id="customerName"
                value={formData.customerName}
                onChange={(e) => setFormData(prev => ({ ...prev, customerName: e.target.value }))}
                placeholder={t('testDriveForm.fullName')}
                required
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <FormLabel htmlFor="customerPhone">{t('shared.phone')}</FormLabel>
                <FormInput
                  id="customerPhone"
                  type="tel"
                  value={formData.customerPhone}
                  onChange={(e) => setFormData(prev => ({ ...prev, customerPhone: e.target.value }))}
                  placeholder={t('testDriveForm.phoneNumber')}
                />
              </div>
              <div>
                <FormLabel htmlFor="customerEmail">{t('shared.email')}</FormLabel>
                <FormInput
                  id="customerEmail"
                  type="email"
                  value={formData.customerEmail}
                  onChange={(e) => setFormData(prev => ({ ...prev, customerEmail: e.target.value }))}
                  placeholder={t('testDriveForm.emailAddress')}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Scheduling */}
        <div className="border-t border-pp-border pt-4">
          <h3 className="text-sm font-semibold text-pp-fg mb-3">{t('testDriveForm.schedule')}</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <FormLabel htmlFor="scheduledDate">{t('testDriveForm.dateRequiredLabel')}</FormLabel>
              <FormInput
                id="scheduledDate"
                type="date"
                value={formData.scheduledDate}
                onChange={(e) => setFormData(prev => ({ ...prev, scheduledDate: e.target.value }))}
                required
              />
            </div>
            <div>
              <FormLabel htmlFor="scheduledTime">{t('testDriveForm.time')}</FormLabel>
              <FormInput
                id="scheduledTime"
                type="time"
                value={formData.scheduledTime}
                onChange={(e) => setFormData(prev => ({ ...prev, scheduledTime: e.target.value }))}
              />
            </div>
            <div>
              <FormLabel htmlFor="durationMinutes">{t('testDriveForm.durationMin')}</FormLabel>
              <FormSelect
                id="durationMinutes"
                value={formData.durationMinutes}
                onChange={(e) => setFormData(prev => ({ ...prev, durationMinutes: e.target.value }))}
              >
                <option value="15">{t('shared.durationMinutes', { count: 15, number: formatting.formatCount(15) })}</option>
                <option value="30">{t('shared.durationMinutes', { count: 30, number: formatting.formatCount(30) })}</option>
                <option value="45">{t('shared.durationMinutes', { count: 45, number: formatting.formatCount(45) })}</option>
                <option value="60">{t('shared.durationMinutes', { count: 60, number: formatting.formatCount(60) })}</option>
                <option value="90">{t('shared.durationMinutes', { count: 90, number: formatting.formatCount(90) })}</option>
              </FormSelect>
            </div>
          </div>
        </div>

        {/* Salesperson & Notes */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <FormLabel id="test-drive-salesperson-label">{t('shared.salesperson')}</FormLabel>
            <div role="group" aria-labelledby="test-drive-salesperson-label">
              <LinkField
                value={salespersonId}
                displayValue={formData.salesperson}
                placeholder={t('testDriveForm.selectASalesRep')}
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
            <FormLabel htmlFor="testDriveStatus">{t('shared.status')}</FormLabel>
            <FormSelect
              id="testDriveStatus"
              value={formData.status}
              onChange={(e) => setFormData(prev => ({ ...prev, status: e.target.value }))}
            >
              <option value="scheduled">{t('testDriveForm.scheduled')}</option>
              <option value="in_progress">{t('testDriveForm.inProgress')}</option>
              <option value="completed">{t('shared.completed')}</option>
              <option value="no_show">{t('testDriveForm.noShow')}</option>
            </FormSelect>
          </div>
        </div>

        <div>
          <FormLabel htmlFor="notes">{t('shared.notes')}</FormLabel>
          <textarea
            id="notes"
            value={formData.notes}
            onChange={(e) => setFormData(prev => ({ ...prev, notes: e.target.value }))}
            placeholder={t('testDriveForm.additionalNotes')}
            rows={3}
            className="w-full rounded-md border border-pp-border-strong bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-accent"
          />
        </div>
      </form>
    </Modal>
  )
}
