'use client'

import { useTranslations } from 'next-intl'
import { useState, useEffect } from 'react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { FormInput, FormSelect, FormLabel } from '@/components/ui/form-elements'
import { toast } from '@/components/ui/toast'

interface FinancingOption {
  id: string
  lenderName: string
  contactInfo: string | null
  loanType: string
  minAmount: string | null
  maxAmount: string | null
  minTermMonths: number | null
  maxTermMonths: number | null
  interestRateMin: string | null
  interestRateMax: string | null
  isActive: boolean
  notes: string | null
}

interface FinancingOptionFormModalProps {
  isOpen: boolean
  onClose: () => void
  onSuccess: () => void
  editItem?: FinancingOption | null
}

const initialFormData = {
  lenderName: '',
  contactInfo: '',
  loanType: 'new_vehicle',
  minAmount: '',
  maxAmount: '',
  minTermMonths: '',
  maxTermMonths: '',
  interestRateMin: '',
  interestRateMax: '',
  isActive: true,
  notes: '',
}

export function FinancingOptionFormModal({ isOpen, onClose, onSuccess, editItem }: FinancingOptionFormModalProps) {
  const t = useTranslations('dealership')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [formData, setFormData] = useState(initialFormData)

  useEffect(() => {
    if (isOpen) {
      if (editItem) {
        setFormData({
          lenderName: editItem.lenderName || '',
          contactInfo: editItem.contactInfo || '',
          loanType: editItem.loanType || 'new_vehicle',
          minAmount: editItem.minAmount || '',
          maxAmount: editItem.maxAmount || '',
          minTermMonths: editItem.minTermMonths != null ? String(editItem.minTermMonths) : '',
          maxTermMonths: editItem.maxTermMonths != null ? String(editItem.maxTermMonths) : '',
          interestRateMin: editItem.interestRateMin || '',
          interestRateMax: editItem.interestRateMax || '',
          isActive: editItem.isActive,
          notes: editItem.notes || '',
        })
      } else {
        resetForm()
      }
    }
  }, [isOpen, editItem])

  function resetForm() {
    setFormData(initialFormData)
    setError('')
  }

  function handleClose() {
    resetForm()
    onClose()
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    if (!formData.lenderName.trim()) {
      setError(t('financingOptionFormModal.lenderRequired'))
      return
    }

    setSaving(true)
    setError('')

    try {
      const isEdit = editItem?.id
      const url = isEdit ? `/api/financing-options/${editItem.id}` : '/api/financing-options'
      const method = isEdit ? 'PUT' : 'POST'

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lenderName: formData.lenderName.trim(),
          contactInfo: formData.contactInfo || null,
          loanType: formData.loanType,
          minAmount: formData.minAmount ? parseFloat(formData.minAmount) : null,
          maxAmount: formData.maxAmount ? parseFloat(formData.maxAmount) : null,
          minTermMonths: formData.minTermMonths ? parseInt(formData.minTermMonths) : null,
          maxTermMonths: formData.maxTermMonths ? parseInt(formData.maxTermMonths) : null,
          interestRateMin: formData.interestRateMin ? parseFloat(formData.interestRateMin) : null,
          interestRateMax: formData.interestRateMax ? parseFloat(formData.interestRateMax) : null,
          isActive: formData.isActive,
          notes: formData.notes || null,
        }),
      })

      if (res.ok) {
        toast.success(isEdit ? t('financingOptionFormModal.updated') : t('financingOptionFormModal.added'))
        onSuccess()
        handleClose()
      } else {
        const data = await res.json()
        setError(data.error || t('financingOptionFormModal.saveFailed'))
      }
    } catch {
      setError(t('financingOptionFormModal.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={editItem ? t('financingOptionFormModal.editTitle') : t('financingOptionFormModal.addTitle')}
      size="lg"
      footer={
        <div className="flex items-center justify-end gap-3">
          <Button
            type="button"
            variant="default"
            onClick={handleClose}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-fg-soft bg-pp-surface border border-pp-border-strong rounded hover:bg-pp-surface-2 active:bg-pp-surface-3 shadow-none"
          >
            {t('financingOptionFormModal.cancel')}
          </Button>
          <Button
            type="submit"
            form="financing-option-form"
            variant="default"
            disabled={saving}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm font-medium bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover active:bg-pp-primary-hover"
          >
            {saving ? t('financingOptionFormModal.saving') : editItem ? t('financingOptionFormModal.update') : t('financingOptionFormModal.addLender')}
          </Button>
        </div>
      }
    >
      <form id="financing-option-form" onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div className="p-3 bg-pp-danger-soft text-pp-danger rounded text-sm">
            {error}
          </div>
        )}

        {/* Lender Info */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <FormLabel htmlFor="lenderName">{t('financingOptionFormModal.lender')}</FormLabel>
            <FormInput
              id="lenderName"
              value={formData.lenderName}
              onChange={(e) => setFormData(prev => ({ ...prev, lenderName: e.target.value }))}
              placeholder={t('financingOptionFormModal.lenderExample')}
              required
            />
          </div>
          <div>
            <FormLabel htmlFor="loanType">{t('financingOptionFormModal.loanType')}</FormLabel>
            <FormSelect
              id="loanType"
              value={formData.loanType}
              onChange={(e) => setFormData(prev => ({ ...prev, loanType: e.target.value }))}
            >
              <option value="new_vehicle">{t('financingOptionFormModal.newVehicle')}</option>
              <option value="used_vehicle">{t('financingOptionFormModal.usedVehicle')}</option>
              <option value="refinance">{t('financingOptionFormModal.refinance')}</option>
              <option value="lease">{t('financingOptionFormModal.lease')}</option>
              <option value="balloon">{t('financingOptionFormModal.balloon')}</option>
            </FormSelect>
          </div>
        </div>

        <div>
          <FormLabel htmlFor="contactInfo">{t('financingOptionFormModal.contact')}</FormLabel>
          <FormInput
            id="contactInfo"
            value={formData.contactInfo}
            onChange={(e) => setFormData(prev => ({ ...prev, contactInfo: e.target.value }))}
            placeholder={t('financingOptionFormModal.contactPlaceholder')}
          />
        </div>

        {/* Rate Range */}
        <div className="border-t border-pp-border pt-4">
          <h3 className="text-sm font-semibold text-pp-fg mb-3">{t('financingOptionFormModal.rate')}</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <FormLabel htmlFor="interestRateMin">{t('financingOptionFormModal.minRate')}</FormLabel>
              <FormInput
                id="interestRateMin"
                type="number"
                value={formData.interestRateMin}
                onChange={(e) => setFormData(prev => ({ ...prev, interestRateMin: e.target.value }))}
                placeholder={t('financingOptionFormModal.example', { value: '3.5' })}
                min="0"
                max="100"
                step="0.01"
              />
            </div>
            <div>
              <FormLabel htmlFor="interestRateMax">{t('financingOptionFormModal.maxRate')}</FormLabel>
              <FormInput
                id="interestRateMax"
                type="number"
                value={formData.interestRateMax}
                onChange={(e) => setFormData(prev => ({ ...prev, interestRateMax: e.target.value }))}
                placeholder={t('financingOptionFormModal.example', { value: '8.0' })}
                min="0"
                max="100"
                step="0.01"
              />
            </div>
          </div>
        </div>

        {/* Term Range */}
        <div className="border-t border-pp-border pt-4">
          <h3 className="text-sm font-semibold text-pp-fg mb-3">{t('financingOptionFormModal.loanTerms')}</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <FormLabel htmlFor="minTermMonths">{t('financingOptionFormModal.minTerm')}</FormLabel>
              <FormInput
                id="minTermMonths"
                type="number"
                value={formData.minTermMonths}
                onChange={(e) => setFormData(prev => ({ ...prev, minTermMonths: e.target.value }))}
                placeholder={t('financingOptionFormModal.example', { value: '12' })}
                min="1"
              />
            </div>
            <div>
              <FormLabel htmlFor="maxTermMonths">{t('financingOptionFormModal.maxTerm')}</FormLabel>
              <FormInput
                id="maxTermMonths"
                type="number"
                value={formData.maxTermMonths}
                onChange={(e) => setFormData(prev => ({ ...prev, maxTermMonths: e.target.value }))}
                placeholder={t('financingOptionFormModal.example', { value: '84' })}
                min="1"
              />
            </div>
          </div>
        </div>

        {/* Amount Range */}
        <div className="border-t border-pp-border pt-4">
          <h3 className="text-sm font-semibold text-pp-fg mb-3">{t('financingOptionFormModal.amount')}</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <FormLabel htmlFor="minAmount">{t('financingOptionFormModal.minAmount')}</FormLabel>
              <FormInput
                id="minAmount"
                type="number"
                value={formData.minAmount}
                onChange={(e) => setFormData(prev => ({ ...prev, minAmount: e.target.value }))}
                placeholder={t('financingOptionFormModal.example', { value: '5000' })}
                min="0"
                step="0.01"
              />
            </div>
            <div>
              <FormLabel htmlFor="maxAmount">{t('financingOptionFormModal.maxAmount')}</FormLabel>
              <FormInput
                id="maxAmount"
                type="number"
                value={formData.maxAmount}
                onChange={(e) => setFormData(prev => ({ ...prev, maxAmount: e.target.value }))}
                placeholder={t('financingOptionFormModal.example', { value: '100000' })}
                min="0"
                step="0.01"
              />
            </div>
          </div>
        </div>

        {/* Status & Notes */}
        <div className="border-t border-pp-border pt-4">
          <div className="flex items-center gap-2 mb-4">
            <input
              type="checkbox"
              id="isActive"
              checked={formData.isActive}
              onChange={(e) => setFormData(prev => ({ ...prev, isActive: e.target.checked }))}
              className="w-4 h-4 rounded border-pp-border-strong text-pp-accent focus:ring-pp-ring"
            />
            <FormLabel htmlFor="isActive" className="mb-0">{t('financingOptionFormModal.active')}</FormLabel>
          </div>

          <div>
            <FormLabel htmlFor="financingNotes">{t('financingOptionFormModal.notes')}</FormLabel>
            <textarea
              id="financingNotes"
              value={formData.notes}
              onChange={(e) => setFormData(prev => ({ ...prev, notes: e.target.value }))}
              placeholder={t('financingOptionFormModal.notesPlaceholder')}
              rows={3}
              className="w-full rounded-md border border-pp-border-strong bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-pp-ring focus:border-pp-ring"
            />
          </div>
        </div>
      </form>
    </Modal>
  )
}
