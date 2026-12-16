'use client'

import { useTranslations } from 'next-intl'
import { useState, useEffect, useId } from 'react'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/toast'
import { Building2, Phone, Mail, AlertTriangle, Shield, DollarSign } from 'lucide-react'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money/currencies'

type TabType = 'basic' | 'contact' | 'settings'

interface InsuranceCompany {
  id: string
  name: string
  shortName: string | null
  phone: string | null
  email: string | null
  claimHotline: string | null
  isPartnerGarage: boolean
  estimateThreshold: string | null
  isActive: boolean
}

interface InsuranceCompanyFormModalProps {
  isOpen: boolean
  onClose: () => void
  onSaved: (company: InsuranceCompany) => void
  editCompany?: InsuranceCompany | null
  initialName?: string
}

export function InsuranceCompanyFormModal({
  isOpen,
  onClose,
  onSaved,
  editCompany = null,
  initialName = '',
}: InsuranceCompanyFormModalProps) {
  const t = useTranslations('autoService')
  const company = useCompanyOptional()
  const currency = company?.currency ?? DEFAULT_CURRENCY_CODE
  const formId = useId()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [activeTab, setActiveTab] = useState<TabType>('basic')
  const [formData, setFormData] = useState({
    name: '',
    shortName: '',
    phone: '',
    email: '',
    claimHotline: '',
    isPartnerGarage: false,
    estimateThreshold: '',
    isActive: true,
  })

  const tabs: { key: TabType; label: string; icon: React.ReactNode }[] = [
    { key: 'basic', label: t('modals.insuranceCompany.tabs.basic'), icon: <Building2 size={16} /> },
    { key: 'contact', label: t('modals.insuranceCompany.tabs.contact'), icon: <Phone size={16} /> },
    { key: 'settings', label: t('modals.insuranceCompany.tabs.settings'), icon: <Shield size={16} /> },
  ]

  // Initialize form when modal opens
  useEffect(() => {
    if (isOpen) {
      if (editCompany) {
        setFormData({
          name: editCompany.name,
          shortName: editCompany.shortName || '',
          phone: editCompany.phone || '',
          email: editCompany.email || '',
          claimHotline: editCompany.claimHotline || '',
          isPartnerGarage: editCompany.isPartnerGarage,
          estimateThreshold: editCompany.estimateThreshold || '',
          isActive: editCompany.isActive,
        })
      } else {
        setFormData({
          name: initialName,
          shortName: '',
          phone: '',
          email: '',
          claimHotline: '',
          isPartnerGarage: false,
          estimateThreshold: '',
          isActive: true,
        })
      }
      setError('')
    }
  }, [isOpen, editCompany, initialName])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    if (!formData.name.trim()) {
      setError(t('modals.insuranceCompany.nameRequired'))
      return
    }

    setSaving(true)
    setError('')

    try {
      const url = editCompany ? `/api/insurance-companies/${editCompany.id}` : '/api/insurance-companies'
      const method = editCompany ? 'PUT' : 'POST'

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...formData,
          estimateThreshold: formData.estimateThreshold ? parseFloat(formData.estimateThreshold) : null,
        }),
      })

      if (res.ok) {
        const company = await res.json()
        toast.success(editCompany ? t('modals.insuranceCompany.updated') : t('modals.insuranceCompany.created'))
        onSaved(company)
        handleClose()
      } else {
        const data = await res.json()
        setError(data.error || (editCompany
          ? t('modals.insuranceCompany.updateFailed')
          : t('modals.insuranceCompany.createFailed')))
      }
    } catch (err) {
      console.error('Error saving insurance company:', err)
      setError(editCompany ? t('modals.insuranceCompany.updateFailed') : t('modals.insuranceCompany.createFailed'))
    } finally {
      setSaving(false)
    }
  }

  function handleClose() {
    setFormData({
      name: '',
      shortName: '',
      phone: '',
      email: '',
      claimHotline: '',
      isPartnerGarage: false,
      estimateThreshold: '',
      isActive: true,
    })
    setActiveTab('basic')
    setError('')
    onClose()
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={editCompany ? t('modals.insuranceCompany.edit') : t('modals.insuranceCompany.new')}
      size="lg"
      footer={
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={handleClose}
            disabled={saving}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 border border-pp-border-strong bg-pp-surface text-pp-fg-soft shadow-none hover:bg-pp-surface-2 active:bg-pp-surface-3 disabled:opacity-50"
          >
            {t('shared.cancel')}
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="default"
            disabled={saving}
            className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50"
          >
            {saving ? t('shared.saving') : editCompany ? t('modals.insuranceCompany.update') : t('modals.insuranceCompany.create')}
          </Button>
        </div>
      }
    >
      <form id={formId} onSubmit={handleSubmit} className="flex flex-col h-full">
        {error && (
          <div className="p-3 mb-4 bg-pp-danger-soft text-pp-danger rounded text-sm flex items-center gap-2">
            <AlertTriangle size={16} />
            {error}
          </div>
        )}

        {/* Tabs */}
        <div className="flex gap-1 mb-4 border-b border-pp-border overflow-x-auto">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`min-h-[44px] xl:min-h-0 flex items-center gap-2 px-4 py-2 text-sm font-medium border-b-2 transition whitespace-nowrap ${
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
          {/* Company Info Tab */}
          {activeTab === 'basic' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium mb-1 text-pp-fg-soft">
                    {t('modals.insuranceCompany.fields.companyName')} <span className="text-pp-danger">*</span>
                  </label>
                  <Input
                    type="text"
                    value={formData.name}
                    onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))}
                    className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-accent placeholder:text-pp-fg-muted"
                    placeholder={t('modals.insuranceCompany.companyExample')}
                    autoFocus
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium mb-1 text-pp-fg-soft">
                    {t('modals.insuranceCompany.fields.shortName')}
                  </label>
                  <Input
                    type="text"
                    value={formData.shortName}
                    onChange={(e) => setFormData(prev => ({ ...prev, shortName: e.target.value }))}
                    className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-accent placeholder:text-pp-fg-muted"
                    placeholder={t('modals.insuranceCompany.shortNameExample')}
                  />
                  <p className="text-xs text-pp-fg-muted mt-1">
                    {t('modals.insuranceCompany.shortNameHelp')}
                  </p>
                </div>
              </div>

              {/* Status (only in edit mode) */}
              {editCompany && (
                <div className="flex items-center justify-between p-4 border border-pp-border rounded">
                  <div>
                    <label className="block text-sm font-medium text-pp-fg-soft">{t('modals.insuranceCompany.fields.status')}</label>
                    <p className="text-xs text-pp-fg-muted">
                      {t('modals.insuranceCompany.statusHelp')}
                    </p>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formData.isActive}
                      onChange={(e) => setFormData(prev => ({ ...prev, isActive: e.target.checked }))}
                      className="sr-only peer"
                    />
                    <div className="w-11 h-6 bg-pp-surface-3 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-pp-ring/30 rounded-full peer peer-checked:after:translate-x-full rtl:peer-checked:after:-translate-x-full peer-checked:after:border-pp-surface after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-pp-surface after:border-pp-border-strong after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-pp-accent"></div>
                    <span className="ms-3 text-sm font-medium text-pp-fg-soft">
                      {formData.isActive ? t('shared.companyStatus.active') : t('shared.companyStatus.inactive')}
                    </span>
                  </label>
                </div>
              )}
            </div>
          )}

          {/* Contact Tab */}
          {activeTab === 'contact' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-1 text-pp-fg-soft">
                  <Phone size={14} className="inline me-1" />
                  {t('modals.insuranceCompany.fields.phone')}
                </label>
                <Input
                  type="tel"
                  value={formData.phone}
                  onChange={(e) => setFormData(prev => ({ ...prev, phone: e.target.value }))}
                  className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-accent placeholder:text-pp-fg-muted"
                  placeholder={t('insuranceCompanyFormModal.contactExample', { example: '+965 XXXX XXXX' })}
                />
              </div>

              <div>
                <label className="block text-sm font-medium mb-1 text-pp-fg-soft">
                  <Mail size={14} className="inline me-1" />
                  {t('modals.insuranceCompany.fields.email')}
                </label>
                <Input
                  type="email"
                  value={formData.email}
                  onChange={(e) => setFormData(prev => ({ ...prev, email: e.target.value }))}
                  className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-accent placeholder:text-pp-fg-muted"
                  placeholder={t('insuranceCompanyFormModal.contactExample', { example: 'claims@insurance.com' })}
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-sm font-medium mb-1 text-pp-fg-soft">
                  <Phone size={14} className="inline me-1" />
                  {t('modals.insuranceCompany.fields.hotline')}
                </label>
                <Input
                  type="tel"
                  value={formData.claimHotline}
                  onChange={(e) => setFormData(prev => ({ ...prev, claimHotline: e.target.value }))}
                  className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-accent placeholder:text-pp-fg-muted"
                  placeholder={t('modals.insuranceCompany.hotlineExample')}
                />
              </div>
            </div>
          )}

          {/* Settings Tab */}
          {activeTab === 'settings' && (
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium mb-1 text-pp-fg-soft">
                  <DollarSign size={14} className="inline me-1" />
                  {t('modals.insuranceCompany.fields.threshold', { currency })}
                </label>
                <Input
                  type="number"
                  min="0"
                  step="1000"
                  value={formData.estimateThreshold}
                  onChange={(e) => setFormData(prev => ({ ...prev, estimateThreshold: e.target.value }))}
                  className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-2 border border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg rounded focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:border-pp-accent placeholder:text-pp-fg-muted"
                  placeholder={t('modals.insuranceCompany.thresholdExample')}
                />
                <p className="text-xs text-pp-fg-muted mt-1">
                  {t('modals.insuranceCompany.thresholdHelp')}
                </p>
              </div>

              <div className="flex items-start">
                <label className="min-h-[44px] flex items-center gap-3 cursor-pointer p-4 border border-pp-border-strong rounded hover:bg-pp-surface-2 w-full">
                  <input
                    type="checkbox"
                    checked={formData.isPartnerGarage}
                    onChange={(e) => setFormData(prev => ({ ...prev, isPartnerGarage: e.target.checked }))}
                    className="w-5 h-5 rounded border-pp-border-strong text-pp-accent focus:ring-pp-ring"
                  />
                  <div>
                    <span className="text-sm font-medium text-pp-fg-soft">{t('modals.insuranceCompany.partnerGarage')}</span>
                    <p className="text-xs text-pp-fg-muted">
                      {t('modals.insuranceCompany.partnerGarageHelp')}
                    </p>
                  </div>
                </label>
              </div>

              {formData.isPartnerGarage && (
                <div className="p-3 bg-pp-success-soft rounded">
                  <p className="text-sm text-pp-success">
                    {t('modals.insuranceCompany.partnerBenefits')}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      </form>
    </Modal>
  )
}
