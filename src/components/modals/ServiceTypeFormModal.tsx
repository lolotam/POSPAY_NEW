'use client'

import { useTranslations } from 'next-intl'
import { useState, useEffect, useCallback } from 'react'
import { moneyInputStep } from '@/lib/money'
import { useCurrency } from '@/hooks/useCurrency'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { CreatableSelect } from '@/components/ui/creatable-select'
import { toast } from '@/components/ui/toast'
import { isValidPositiveNumber } from '@/lib/utils/validation'

interface ServiceTypeGroup {
  id: string
  name: string
  description: string | null
}

interface ServiceType {
  id: string
  name: string
  description: string | null
  defaultHours: string | null
  defaultRate: string | null
  groupId: string | null
  isActive: boolean
}

interface ServiceTypeFormModalProps {
  isOpen: boolean
  onClose: () => void
  onSaved: (serviceType: { id: string }) => void
  editServiceType?: ServiceType | null
}

export function ServiceTypeFormModal({ isOpen, onClose, onSaved, editServiceType }: ServiceTypeFormModalProps) {
  const t = useTranslations('autoService')
  const { currency } = useCurrency()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [groups, setGroups] = useState<ServiceTypeGroup[]>([])
  const [showGroupModal, setShowGroupModal] = useState(false)
  const [_pendingGroupName, setPendingGroupName] = useState('')
  const [groupFormData, setGroupFormData] = useState({ name: '', description: '' })
  const [savingGroup, setSavingGroup] = useState(false)

  const [formData, setFormData] = useState({
    name: '',
    description: '',
    defaultHours: '',
    defaultRate: '',
    groupId: '',
  })

  const fetchGroups = useCallback(async () => {
    try {
      const res = await fetch('/api/service-type-groups')
      if (res.ok) {
        const data = await res.json()
        setGroups(data)
      }
    } catch (error) {
      console.error('Error fetching groups:', error)
    }
  }, [])

  useEffect(() => {
    if (isOpen) {
      fetchGroups()
      if (editServiceType) {
        setFormData({
          name: editServiceType.name,
          description: editServiceType.description || '',
          defaultHours: editServiceType.defaultHours || '',
          defaultRate: editServiceType.defaultRate || '',
          groupId: editServiceType.groupId || '',
        })
      } else {
        resetForm()
      }
    }
  }, [isOpen, editServiceType, fetchGroups])

  function resetForm() {
    setFormData({
      name: '',
      description: '',
      defaultHours: '',
      defaultRate: '',
      groupId: '',
    })
    setError('')
  }

  function handleClose() {
    resetForm()
    onClose()
  }

  async function handleGroupSubmit(e: React.FormEvent) {
    e.preventDefault()
    setSavingGroup(true)

    try {
      const res = await fetch('/api/service-type-groups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(groupFormData),
      })

      if (res.ok) {
        const newGroup = await res.json()
        setGroups([...groups, newGroup])
        setFormData({ ...formData, groupId: newGroup.id })
        setShowGroupModal(false)
        setGroupFormData({ name: '', description: '' })
        setPendingGroupName('')
        toast.success(t('shared.groups.created'))
      } else {
        const data = await res.json()
        toast.error(data.error || t('modals.serviceType.groupCreateFailed'))
      }
    } catch (error) {
      console.error('Error creating group:', error)
      toast.error(t('modals.serviceType.groupCreateFailed'))
    } finally {
      setSavingGroup(false)
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    // Validate numeric fields
    if (formData.defaultHours && !isValidPositiveNumber(formData.defaultHours)) {
      setError(t('modals.serviceType.invalidHours'))
      return
    }
    if (formData.defaultRate && !isValidPositiveNumber(formData.defaultRate)) {
      setError(t('modals.serviceType.invalidRate'))
      return
    }

    setSaving(true)
    setError('')

    try {
      const url = editServiceType ? `/api/service-types/${editServiceType.id}` : '/api/service-types'
      const method = editServiceType ? 'PUT' : 'POST'

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...formData,
          defaultHours: formData.defaultHours ? parseFloat(formData.defaultHours) : null,
          defaultRate: formData.defaultRate ? parseFloat(formData.defaultRate) : null,
          groupId: formData.groupId || null,
        }),
      })

      if (res.ok) {
        const serviceType = await res.json()
        toast.success(editServiceType ? t('modals.serviceType.updated') : t('modals.serviceType.created'))
        onSaved(serviceType)
        handleClose()
      } else {
        const data = await res.json()
        setError(data.error || t('modals.serviceType.saveFailed'))
      }
    } catch {
      setError(t('modals.serviceType.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={handleClose}
        title={editServiceType ? t('modals.serviceType.edit') : t('shared.serviceType.new')}
        size="xl"
        footer={
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="default"
              onClick={handleClose}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg-soft shadow-none hover:bg-pp-surface-2 active:bg-pp-surface-3"
            >
              {t('shared.cancel')}
            </Button>
            <Button
              type="submit"
              form="service-type-form"
              variant="default"
              disabled={saving}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50"
            >
              {saving ? t('shared.saving') : editServiceType ? t('shared.update') : t('shared.create')}
            </Button>
          </div>
        }
      >
        <form id="service-type-form" onSubmit={handleSubmit} className="space-y-6">
          {error && (
            <div className="p-3 bg-pp-danger-soft text-pp-danger rounded text-sm">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('shared.requiredName')}</label>
              <Input
                type="text"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring placeholder:text-pp-fg-muted"
                required
                autoFocus
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('modals.serviceType.group')}</label>
              <CreatableSelect
                options={groups.map(g => ({ value: g.id, label: g.name }))}
                value={formData.groupId}
                onChange={(value) => setFormData({ ...formData, groupId: value })}
                onCreateNew={(name) => {
                  setPendingGroupName(name)
                  setGroupFormData({ name, description: '' })
                  setShowGroupModal(true)
                }}
                placeholder={t('modals.serviceType.selectGroup')}
                createLabel={t('modals.serviceType.createGroupLabel')}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('shared.serviceType.hours')}</label>
              <Input
                type="number"
                step="0.25"
                min="0"
                onInvalid={(e) => { if (e.currentTarget.validity.stepMismatch) e.currentTarget.setCustomValidity(t('shared.serviceType.hoursInvalid')) }}
                onInput={(e) => e.currentTarget.setCustomValidity('')}
                value={formData.defaultHours}
                onChange={(e) => setFormData({ ...formData, defaultHours: e.target.value })}
                className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring placeholder:text-pp-fg-muted"
                placeholder={t('shared.serviceType.hoursExample')}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('modals.serviceType.hourlyRate')}</label>
              <Input
                type="number"
                step={moneyInputStep(currency)}
                min="0"
                value={formData.defaultRate}
                onChange={(e) => setFormData({ ...formData, defaultRate: e.target.value })}
                className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring placeholder:text-pp-fg-muted"
                placeholder={t('modals.serviceType.rateExample')}
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('shared.description')}</label>
              <textarea
                value={formData.description}
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                className="w-full px-3 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg rounded focus:outline-none focus:ring-2 focus:ring-pp-ring placeholder:text-pp-fg-muted"
                rows={2}
              />
            </div>
          </div>
        </form>
      </Modal>

      {/* Group Creation Modal */}
      <Modal
        isOpen={showGroupModal}
        onClose={() => { setShowGroupModal(false); setPendingGroupName(''); setGroupFormData({ name: '', description: '' }) }}
        title={t('shared.groups.new')}
        size="md"
        footer={
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="default"
              onClick={() => { setShowGroupModal(false); setPendingGroupName(''); setGroupFormData({ name: '', description: '' }) }}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg-soft shadow-none hover:bg-pp-surface-2 active:bg-pp-surface-3"
            >
              {t('shared.cancel')}
            </Button>
            <Button
              type="submit"
              form="service-type-group-form"
              variant="default"
              disabled={savingGroup}
              className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50"
            >
              {savingGroup ? t('shared.creating') : t('shared.groups.create')}
            </Button>
          </div>
        }
      >
        <form id="service-type-group-form" onSubmit={handleGroupSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('shared.groups.requiredName')}</label>
            <Input
              type="text"
              value={groupFormData.name}
              onChange={(e) => setGroupFormData({ ...groupFormData, name: e.target.value })}
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring placeholder:text-pp-fg-muted"
              placeholder={t('shared.groups.example')}
              required
              autoFocus
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('shared.description')}</label>
            <Input
              type="text"
              value={groupFormData.description}
              onChange={(e) => setGroupFormData({ ...groupFormData, description: e.target.value })}
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring placeholder:text-pp-fg-muted"
              placeholder={t('shared.optionalDescription')}
            />
          </div>
        </form>
      </Modal>
    </>
  )
}
