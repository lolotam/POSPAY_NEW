'use client'

import { useState, useEffect } from 'react'
import { toast } from '@/components/ui/toast'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { CreatableSelect } from '@/components/ui/creatable-select'
import { VehicleMakeModal } from './VehicleMakeModal'
import { VehicleModelModal } from './VehicleModelModal'
import { CustomerFormModal } from './CustomerFormModal'
import { useTranslations } from 'next-intl'

interface Customer {
  id: string
  name: string
}

interface VehicleMake {
  id: string
  name: string
}

interface VehicleModel {
  id: string
  name: string
  makeId: string
}

interface VehicleModalProps {
  isOpen: boolean
  onClose: () => void
  onCreated: (vehicle: {
    id: string
    make: string
    model: string
    year: number | null
    licensePlate: string | null
    customerId: string | null
  }) => void
  customers: Customer[]
  makes: VehicleMake[]
  onMakesUpdated: () => void
  onCustomersUpdated?: () => void
  selectedCustomerId?: string
}

export function VehicleModal({
  isOpen,
  onClose,
  onCreated,
  customers,
  makes,
  onMakesUpdated,
  onCustomersUpdated,
  selectedCustomerId = ''
}: VehicleModalProps) {
  const t = useTranslations('pos')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [models, setModels] = useState<VehicleModel[]>([])
  const [formData, setFormData] = useState({
    customerId: selectedCustomerId,
    makeId: '',
    make: '',
    modelId: '',
    model: '',
    year: '',
    vin: '',
    licensePlate: '',
    color: '',
    notes: '',
  })

  // Modal states for inline creation
  const [showCustomerModal, setShowCustomerModal] = useState(false)
  const [pendingCustomerName, setPendingCustomerName] = useState('')
  const [showMakeModal, setShowMakeModal] = useState(false)
  const [pendingMakeName, setPendingMakeName] = useState('')
  const [showModelModal, setShowModelModal] = useState(false)
  const [pendingModelName, setPendingModelName] = useState('')

  useEffect(() => {
    if (isOpen) {
      setFormData(prev => ({ ...prev, customerId: selectedCustomerId }))
      setError('')
    }
  }, [isOpen, selectedCustomerId])

  async function fetchModels(makeId: string) {
    try {
      const res = await fetch(`/api/vehicle-models?makeId=${makeId}`)
      if (res.ok) {
        const data = await res.json()
        setModels(Array.isArray(data) ? data : [])
      } else {
        toast.error(t('vehicle.errors.loadModelsFailed'))
      }
    } catch (error) {
      console.error('Error fetching models:', error)
      toast.error(t('vehicle.errors.loadModelsFailed'))
    }
  }

  function handleMakeChange(makeId: string) {
    const selectedMake = makes.find(m => m.id === makeId)
    setFormData({
      ...formData,
      makeId,
      make: selectedMake?.name || '',
      modelId: '',
      model: '',
    })
    if (makeId) {
      fetchModels(makeId)
    } else {
      setModels([])
    }
  }

  function handleModelChange(modelId: string) {
    const selectedModel = models.find(m => m.id === modelId)
    setFormData({
      ...formData,
      modelId,
      model: selectedModel?.name || '',
    })
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError('')

    if (!formData.make || !formData.model) {
      setError(t('vehicle.errors.requiredFields'))
      setSaving(false)
      return
    }

    try {
      const res = await fetch('/api/vehicles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerId: formData.customerId || null,
          make: formData.make,
          model: formData.model,
          year: formData.year ? parseInt(formData.year) : null,
          vin: formData.vin || null,
          licensePlate: formData.licensePlate || null,
          color: formData.color || null,
          notes: formData.notes || null,
        }),
      })

      if (res.ok) {
        const vehicle = await res.json()
        onCreated(vehicle)
        handleClose()
      } else {
        const data = await res.json()
        setError(data.error || t('vehicle.errors.createFailed'))
      }
    } catch {
      setError(t('vehicle.errors.createFailed'))
    } finally {
      setSaving(false)
    }
  }

  function handleClose() {
    setFormData({
      customerId: '',
      makeId: '',
      make: '',
      modelId: '',
      model: '',
      year: '',
      vin: '',
      licensePlate: '',
      color: '',
      notes: '',
    })
    setModels([])
    setError('')
    onClose()
  }

  function handleCustomerCreated(customer: { id: string; name: string }) {
    onCustomersUpdated?.()
    setFormData({ ...formData, customerId: customer.id })
  }

  function handleMakeCreated(make: { id: string; name: string }) {
    onMakesUpdated()
    setFormData({
      ...formData,
      makeId: make.id,
      make: make.name,
      modelId: '',
      model: '',
    })
    fetchModels(make.id)
  }

  function handleModelCreated(model: { id: string; name: string; makeId: string }) {
    fetchModels(model.makeId)
    setFormData({
      ...formData,
      modelId: model.id,
      model: model.name,
    })
  }

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={handleClose}
        title={t('vehicle.title')}
        size="lg"
        footer={
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={handleClose}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg-soft shadow-none hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-pp-surface dark:text-pp-fg-soft dark:border-pp-border-strong dark:hover:bg-pp-surface-2"
            >
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              form="vehicle-modal-form"
              disabled={saving}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
            >
              {saving ? t('common.creating') : t('vehicle.create')}
            </Button>
          </div>
        }
      >
        <form id="vehicle-modal-form" onSubmit={handleSubmit} className="space-y-4">
          {error && (
            <div className="p-3 bg-pp-danger-soft text-pp-danger rounded text-sm">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('vehicle.customer')}</label>
              <CreatableSelect
                options={customers.map(c => ({ value: c.id, label: c.name }))}
                value={formData.customerId}
                onChange={(value) => setFormData({ ...formData, customerId: value })}
                onCreateNew={(name) => {
                  setPendingCustomerName(name)
                  setShowCustomerModal(true)
                }}
                placeholder={t('vehicle.selectOrAddCustomer')}
                createLabel={t('vehicle.addCustomer')}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('vehicle.make')}</label>
              <CreatableSelect
                options={makes.map(m => ({ value: m.id, label: m.name }))}
                value={formData.makeId}
                onChange={handleMakeChange}
                onCreateNew={(name) => {
                  setPendingMakeName(name)
                  setShowMakeModal(true)
                }}
                placeholder={t('vehicle.selectOrAddMake')}
                createLabel={t('vehicle.addMake')}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('vehicle.model')}</label>
              <CreatableSelect
                options={models.map(m => ({ value: m.id, label: m.name }))}
                value={formData.modelId}
                onChange={handleModelChange}
                onCreateNew={(name) => {
                  setPendingModelName(name)
                  setShowModelModal(true)
                }}
                placeholder={formData.makeId ? t('vehicle.selectOrAddModel') : t('vehicle.selectMakeFirst')}
                createLabel={t('vehicle.addModel')}
                disabled={!formData.makeId}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('vehicle.year')}</label>
              <Input
                type="number"
                min="1900"
                max="2100"
                value={formData.year}
                onChange={(e) => setFormData({ ...formData, year: e.target.value })}
                className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded placeholder:text-pp-fg-muted focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-accent"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('vehicle.licensePlate')}</label>
              <Input
                type="text"
                value={formData.licensePlate}
                onChange={(e) => setFormData({ ...formData, licensePlate: e.target.value.toUpperCase() })}
                className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded placeholder:text-pp-fg-muted focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-accent"
                placeholder={t('vehicle.licensePlatePlaceholder', { example: 'ABC-1234' })}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('vehicle.vin')}</label>
              <Input
                type="text"
                value={formData.vin}
                onChange={(e) => setFormData({ ...formData, vin: e.target.value.toUpperCase() })}
                className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded placeholder:text-pp-fg-muted focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-accent"
              />
            </div>


            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('vehicle.color')}</label>
              <Input
                type="text"
                value={formData.color}
                onChange={(e) => setFormData({ ...formData, color: e.target.value })}
                className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded placeholder:text-pp-fg-muted focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-accent"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('vehicle.notes')}</label>
              <textarea
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                className="w-full px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded placeholder:text-pp-fg-muted focus:outline-none focus:ring-2 focus:ring-pp-ring"
                rows={2}
              />
            </div>
          </div>
        </form>
      </Modal>

      {/* Inline creation modals */}
      <CustomerFormModal
        isOpen={showCustomerModal}
        onClose={() => {
          setShowCustomerModal(false)
          setPendingCustomerName('')
        }}
        onSaved={handleCustomerCreated}
        initialName={pendingCustomerName}
      />

      <VehicleMakeModal
        isOpen={showMakeModal}
        onClose={() => {
          setShowMakeModal(false)
          setPendingMakeName('')
        }}
        onCreated={handleMakeCreated}
        initialName={pendingMakeName}
      />

      <VehicleModelModal
        isOpen={showModelModal}
        onClose={() => {
          setShowModelModal(false)
          setPendingModelName('')
        }}
        onCreated={handleModelCreated}
        initialName={pendingModelName}
        makes={makes}
        selectedMakeId={formData.makeId}
      />
    </>
  )
}
