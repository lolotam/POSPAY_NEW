'use client'

import { useTranslations } from 'next-intl'
import { useState, useEffect, useCallback } from 'react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { CreatableSelect } from '@/components/ui/creatable-select'
import { CustomerFormModal, VehicleMakeModal, VehicleModelModal } from '@/components/modals'
import { Timeline, TimelineItemData } from '@/components/ui/timeline'
import { toast } from '@/components/ui/toast'
import { isValidPositiveInteger } from '@/lib/utils/validation'
import { Car, CreditCard, User, History, Loader2 } from 'lucide-react'

type TabType = 'basic' | 'identification' | 'owner' | 'history'

interface OwnershipHistoryEntry {
  id: string
  customerName: string | null
  previousCustomerName: string | null
  changedAt: string
  changedByName: string | null
  notes: string | null
}

interface Customer {
  id: string
  name: string
  phone: string | null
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

interface VehicleType {
  id: string
  name: string
  bodyType: string
}

interface Vehicle {
  id: string
  make: string
  model: string
  year: number | null
  vin: string | null
  licensePlate: string | null
  color: string | null
  currentMileage: number | null
  notes: string | null
  customerId: string | null
  vehicleTypeId: string | null
  customer: Customer | null
  vehicleType: VehicleType | null
}

interface VehicleFormModalProps {
  isOpen: boolean
  onClose: () => void
  onSaved: () => void
  editVehicle?: Vehicle | null
}

const initialFormData = {
  customerId: '',
  vehicleTypeId: '',
  makeId: '',
  make: '',
  modelId: '',
  model: '',
  year: '',
  vin: '',
  licensePlate: '',
  color: '',
  notes: '',
}

const bodyTypeLabelKeys = {
  motorcycle: 'shared.bodyType.motorcycle',
  scooter: 'shared.bodyType.scooter',
  three_wheeler: 'shared.bodyType.three_wheeler',
  sedan: 'shared.bodyType.sedan',
  hatchback: 'shared.bodyType.hatchback',
  suv: 'shared.bodyType.suv',
  pickup: 'shared.bodyType.pickup',
  van: 'shared.bodyType.van',
  coupe: 'shared.bodyType.coupe',
  wagon: 'shared.bodyType.wagon',
  convertible: 'shared.bodyType.convertible',
  mini_truck: 'shared.bodyType.mini_truck',
  lorry: 'shared.bodyType.lorry',
  bus: 'shared.bodyType.bus',
  other: 'shared.bodyType.other',
} as const

export function VehicleFormModal({ isOpen, onClose, onSaved, editVehicle }: VehicleFormModalProps) {
  const t = useTranslations('autoService')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [activeTab, setActiveTab] = useState<TabType>('basic')
  const [formData, setFormData] = useState(initialFormData)

  // Dropdown data
  const [customers, setCustomers] = useState<Customer[]>([])
  const [makes, setMakes] = useState<VehicleMake[]>([])
  const [models, setModels] = useState<VehicleModel[]>([])
  const [vehicleTypes, setVehicleTypes] = useState<VehicleType[]>([])

  // Ownership history
  const [ownershipHistory, setOwnershipHistory] = useState<OwnershipHistoryEntry[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)

  // Sub-modal states
  const [showCustomerModal, setShowCustomerModal] = useState(false)
  const [showMakeModal, setShowMakeModal] = useState(false)
  const [showModelModal, setShowModelModal] = useState(false)
  const [pendingNewName, setPendingNewName] = useState('')

  const fetchCustomers = useCallback(async () => {
    try {
      const res = await fetch('/api/customers?all=true')
      if (res.ok) {
        const data = await res.json()
        setCustomers(Array.isArray(data) ? data : [])
      }
    } catch (error) {
      console.error('Error fetching customers:', error)
    }
  }, [])

  const fetchMakes = useCallback(async () => {
    try {
      const res = await fetch('/api/vehicle-makes?all=true')
      if (res.ok) {
        const data = await res.json()
        setMakes(Array.isArray(data) ? data : [])
      }
    } catch (error) {
      console.error('Error fetching vehicle makes:', error)
    }
  }, [])

  const fetchVehicleTypes = useCallback(async () => {
    try {
      const res = await fetch('/api/vehicle-types?all=true')
      if (res.ok) {
        const data = await res.json()
        setVehicleTypes(Array.isArray(data) ? data : [])
      }
    } catch (error) {
      console.error('Error fetching vehicle types:', error)
    }
  }, [])

  const fetchOwnershipHistory = useCallback(async (vehicleId: string) => {
    setHistoryLoading(true)
    try {
      const res = await fetch(`/api/vehicles/${vehicleId}/ownership-history`)
      if (res.ok) {
        const data = await res.json()
        setOwnershipHistory(data)
      }
    } catch (error) {
      console.error('Error fetching ownership history:', error)
    } finally {
      setHistoryLoading(false)
    }
  }, [])

  async function fetchModels(makeId: string, existingModelName?: string) {
    try {
      const res = await fetch(`/api/vehicle-models?makeId=${makeId}`)
      if (res.ok) {
        const data = await res.json()
        const modelsArray = Array.isArray(data) ? data : []
        setModels(modelsArray)
        // If editing and we have an existing model name, find and set the modelId
        if (existingModelName) {
          const matchingModel = modelsArray.find((m: VehicleModel) => m.name === existingModelName)
          if (matchingModel) {
            setFormData(prev => ({ ...prev, modelId: matchingModel.id }))
          }
        }
      }
    } catch (error) {
      console.error('Error fetching vehicle models:', error)
    }
  }

  useEffect(() => {
    if (isOpen) {
      Promise.all([fetchCustomers(), fetchMakes(), fetchVehicleTypes()])

      if (editVehicle) {
        // Find the make to get makeId
        fetchMakes().then(() => {
          const vehicleMake = makes.find(m => m.name === editVehicle.make)
          setFormData({
            customerId: editVehicle.customerId || '',
            vehicleTypeId: editVehicle.vehicleTypeId || '',
            makeId: vehicleMake?.id || '',
            make: editVehicle.make,
            modelId: '',
            model: editVehicle.model,
            year: editVehicle.year?.toString() || '',
            vin: editVehicle.vin || '',
            licensePlate: editVehicle.licensePlate || '',
            color: editVehicle.color || '',
            notes: editVehicle.notes || '',
          })
          if (vehicleMake) {
            fetchModels(vehicleMake.id, editVehicle.model)
          }
        })
      } else {
        setFormData(initialFormData)
        setModels([])
      }
      setError('')
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, editVehicle, fetchCustomers, fetchMakes, fetchVehicleTypes])

  // Sync makeId when makes load and we're editing
  useEffect(() => {
    if (editVehicle && makes.length > 0 && !formData.makeId) {
      const vehicleMake = makes.find(m => m.name === editVehicle.make)
      if (vehicleMake) {
        setFormData(prev => ({ ...prev, makeId: vehicleMake.id }))
        fetchModels(vehicleMake.id, editVehicle.model)
      }
    }
  }, [editVehicle, makes, formData.makeId])

  function handleClose() {
    setFormData(initialFormData)
    setModels([])
    setActiveTab('basic')
    setError('')
    setOwnershipHistory([])
    onClose()
  }

  const tabs: { key: TabType; label: string; icon: React.ReactNode; editOnly?: boolean }[] = [
    { key: 'basic', label: t('modals.vehicle.tabs.basic'), icon: <Car size={16} /> },
    { key: 'identification', label: t('modals.vehicle.tabs.identification'), icon: <CreditCard size={16} /> },
    { key: 'owner', label: t('modals.vehicle.tabs.owner'), icon: <User size={16} /> },
    { key: 'history', label: t('modals.vehicle.tabs.history'), icon: <History size={16} />, editOnly: true },
  ]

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

    // Validate year if provided
    if (formData.year && !isValidPositiveInteger(formData.year)) {
      setError(t('modals.vehicle.invalidYear'))
      return
    }

    const yearNum = formData.year ? parseInt(formData.year) : null
    if (yearNum !== null && (yearNum < 1900 || yearNum > 2100)) {
      setError(t('modals.vehicle.yearRange', { min: 1900, max: 2100 }))
      return
    }

    if (!formData.make || !formData.model) {
      setError(t('modals.vehicle.makeModelRequired'))
      return
    }

    setSaving(true)
    setError('')

    try {
      const url = editVehicle ? `/api/vehicles/${editVehicle.id}` : '/api/vehicles'
      const method = editVehicle ? 'PUT' : 'POST'

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerId: formData.customerId || null,
          vehicleTypeId: formData.vehicleTypeId || null,
          make: formData.make,
          model: formData.model,
          year: yearNum,
          vin: formData.vin || null,
          licensePlate: formData.licensePlate || null,
          color: formData.color || null,
          notes: formData.notes || null,
        }),
      })

      if (res.ok) {
        toast.success(editVehicle ? t('modals.vehicle.updated') : t('modals.vehicle.created'))
        onSaved()
        handleClose()
      } else {
        const data = await res.json()
        setError(data.error || t('modals.vehicle.saveFailed'))
      }
    } catch {
      setError(t('modals.vehicle.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={handleClose}
        title={editVehicle ? t('modals.vehicle.edit') : t('modals.vehicle.new')}
        size="lg"
        footer={
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={handleClose}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg-soft shadow-none hover:bg-pp-surface-2 active:bg-pp-surface-3"
            >
              {t('shared.cancel')}
            </Button>
            <Button
              type="submit"
              form="vehicle-form"
              disabled={saving || !formData.make || !formData.model}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50"
            >
              {saving ? t('shared.saving') : editVehicle ? t('modals.vehicle.update') : t('modals.vehicle.create')}
            </Button>
          </div>
        }
      >
        <form id="vehicle-form" onSubmit={handleSubmit} className="flex flex-col h-full">
          {error && (
            <div className="p-3 mb-4 bg-pp-danger-soft text-pp-danger rounded text-sm">
              {error}
            </div>
          )}

          {/* Tabs */}
          <div className="flex gap-1 mb-4 border-b border-pp-border overflow-x-auto">
            {tabs.filter(tab => !tab.editOnly || editVehicle).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => {
                  setActiveTab(tab.key)
                  if (tab.key === 'history' && editVehicle && ownershipHistory.length === 0 && !historyLoading) {
                    fetchOwnershipHistory(editVehicle.id)
                  }
                }}
                className={`min-h-[44px] xl:min-h-0 flex items-center gap-2 px-4 py-2 text-sm font-medium border-b-2 whitespace-nowrap transition ${
                  activeTab === tab.key
                    ? 'border-pp-accent text-pp-accent'
                    : 'border-transparent text-pp-fg-muted hover:text-pp-fg-soft'
                }`}
              >
                {tab.icon}
                {tab.label}
              </button>
            ))}
          </div>

          {/* Tab Content */}
          <div className="flex-1 overflow-y-auto min-h-[200px] space-y-4">
            {/* Basic Info Tab */}
            {activeTab === 'basic' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium mb-1 text-pp-fg-soft">{t('modals.vehicle.fields.make')}</label>
                  <CreatableSelect
                    options={makes.map(m => ({ value: m.id, label: m.name }))}
                    value={formData.makeId}
                    onChange={handleMakeChange}
                    onCreateNew={(name) => {
                      setPendingNewName(name)
                      setShowMakeModal(true)
                    }}
                    placeholder={t('modals.vehicle.selectMake')}
                    createLabel={t('modals.vehicle.addMake')}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1 text-pp-fg-soft">{t('modals.vehicle.fields.model')}</label>
                  <CreatableSelect
                    options={models.map(m => ({ value: m.id, label: m.name }))}
                    value={formData.modelId}
                    onChange={handleModelChange}
                    onCreateNew={(name) => {
                      setPendingNewName(name)
                      setShowModelModal(true)
                    }}
                    placeholder={t('modals.vehicle.selectModel')}
                    createLabel={t('modals.vehicle.addModel')}
                    disabled={!formData.makeId}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1 text-pp-fg-soft">{t('modals.vehicle.fields.year')}</label>
                  <Input
                    type="number"
                    min="1900"
                    max="2100"
                    value={formData.year}
                    onChange={(e) => setFormData({ ...formData, year: e.target.value })}
                    className="h-auto min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-accent placeholder:text-pp-fg-muted"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1 text-pp-fg-soft">{t('modals.vehicle.fields.type')}</label>
                  <select
                    value={formData.vehicleTypeId}
                    onChange={(e) => setFormData({ ...formData, vehicleTypeId: e.target.value })}
                    className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring"
                  >
                    <option value="">{t('modals.vehicle.selectType')}</option>
                    {vehicleTypes.map(vt => {
                      const bodyTypeLabelKey = bodyTypeLabelKeys[vt.bodyType as keyof typeof bodyTypeLabelKeys]
                      return (
                        <option key={vt.id} value={vt.id}>
                          {t('modals.vehicle.typeOption', {
                            name: vt.name,
                            bodyType: bodyTypeLabelKey ? t(bodyTypeLabelKey) : vt.bodyType,
                          })}
                        </option>
                      )
                    })}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1 text-pp-fg-soft">{t('modals.vehicle.fields.color')}</label>
                  <Input
                    type="text"
                    value={formData.color}
                    onChange={(e) => setFormData({ ...formData, color: e.target.value })}
                    className="h-auto min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-accent placeholder:text-pp-fg-muted"
                  />
                </div>
              </div>
            )}

            {/* Identification Tab */}
            {activeTab === 'identification' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium mb-1 text-pp-fg-soft">{t('shared.columns.plate')}</label>
                  <Input
                    type="text"
                    value={formData.licensePlate}
                    onChange={(e) => setFormData({ ...formData, licensePlate: e.target.value.toUpperCase() })}
                    className="h-auto min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-accent placeholder:text-pp-fg-muted"
                    placeholder={t('modals.vehicle.plateExample')}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1 text-pp-fg-soft">{t('modals.vehicle.fields.vin')}</label>
                  <Input
                    type="text"
                    value={formData.vin}
                    onChange={(e) => setFormData({ ...formData, vin: e.target.value.toUpperCase() })}
                    className="h-auto min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-accent placeholder:text-pp-fg-muted"
                    placeholder={t('modals.vehicle.vinPlaceholder')}
                  />
                </div>
              </div>
            )}

            {/* Owner Tab */}
            {activeTab === 'owner' && (
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium mb-1 text-pp-fg-soft">{t('shared.columns.customer')}</label>
                  <CreatableSelect
                    options={customers.map(c => ({ value: c.id, label: c.name }))}
                    value={formData.customerId}
                    onChange={(value) => setFormData({ ...formData, customerId: value })}
                    onCreateNew={(name) => {
                      setPendingNewName(name)
                      setShowCustomerModal(true)
                    }}
                    placeholder={t('modals.vehicle.selectCustomer')}
                    createLabel={t('modals.vehicle.addCustomer')}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1 text-pp-fg-soft">{t('modals.vehicle.fields.notes')}</label>
                  <textarea
                    value={formData.notes}
                    onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                    rows={3}
                    className="w-full px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring placeholder:text-pp-fg-muted"
                    placeholder={t('modals.vehicle.notesPlaceholder')}
                  />
                </div>
              </div>
            )}

            {/* History Tab */}
            {activeTab === 'history' && editVehicle && (
              <div>
                {historyLoading ? (
                  <div className="flex items-center justify-center py-8">
                    <Loader2 size={20} className="animate-spin text-pp-fg-muted me-2" />
                    <span className="text-sm text-pp-fg-muted">{t('modals.vehicle.history.loading')}</span>
                  </div>
                ) : (
                  <Timeline
                    items={ownershipHistory.map((entry): TimelineItemData => ({
                      id: entry.id,
                      type: 'status_change',
                      title: entry.customerName
                        ? t('modals.vehicle.history.ownerChanged', { name: entry.customerName })
                        : t('modals.vehicle.history.ownerRemoved'),
                      description: entry.notes || undefined,
                      timestamp: entry.changedAt,
                      user: entry.changedByName ? { name: entry.changedByName } : undefined,
                      metadata: {
                        fromStatus: entry.previousCustomerName || t('modals.vehicle.history.unassigned'),
                        toStatus: entry.customerName || t('modals.vehicle.history.unassigned'),
                      },
                    }))}
                    emptyMessage={t('modals.vehicle.history.empty')}
                  />
                )}
              </div>
            )}
          </div>
        </form>
      </Modal>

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

      <VehicleMakeModal
        isOpen={showMakeModal}
        onClose={() => {
          setShowMakeModal(false)
          setPendingNewName('')
        }}
        onCreated={(make) => {
          setMakes([...makes, make])
          setFormData({
            ...formData,
            makeId: make.id,
            make: make.name,
            modelId: '',
            model: '',
          })
          fetchModels(make.id)
        }}
        initialName={pendingNewName}
      />

      <VehicleModelModal
        isOpen={showModelModal}
        onClose={() => {
          setShowModelModal(false)
          setPendingNewName('')
        }}
        onCreated={(model) => {
          setModels([...models, model])
          setFormData({
            ...formData,
            modelId: model.id,
            model: model.name,
          })
        }}
        makes={makes}
        selectedMakeId={formData.makeId}
        initialName={pendingNewName}
      />
    </>
  )
}
