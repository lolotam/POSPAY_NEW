'use client'

import { useState, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { Modal } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/toast'
import { Building2, Mail, Phone, MapPin, FileText, AlertTriangle } from 'lucide-react'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money/currencies'

type TabType = 'basic' | 'contact' | 'billing'

interface Supplier {
  id: string
  name: string
  email: string | null
  phone: string | null
  address: string | null
  taxId: string | null
  balance: string
  taxInclusive: boolean
  isActive: boolean
}

interface SupplierFormModalProps {
  isOpen: boolean
  onClose: () => void
  onSaved: (supplier: Supplier) => void
  editSupplier?: Supplier | null
  initialName?: string
}

export function SupplierFormModal({
  isOpen,
  onClose,
  onSaved,
  editSupplier = null,
  initialName = '',
}: SupplierFormModalProps) {
  const t = useTranslations('purchasing')
  const tCommon = useTranslations('common')
  const tUi = useTranslations('ui')
  const company = useCompanyOptional()
  const currency = company?.currency ?? DEFAULT_CURRENCY_CODE
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [activeTab, setActiveTab] = useState<TabType>('basic')
  const [paymentTemplates, setPaymentTemplates] = useState<{ id: string; name: string }[]>([])
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    phone: '',
    address: '',
    taxId: '',
    taxInclusive: false,
    isActive: true,
    paymentTermsTemplateId: '',
  })

  const tabs: { key: TabType; label: string; icon: React.ReactNode }[] = [
    { key: 'basic', label: t('suppliers.tabBasic'), icon: <Building2 size={16} /> },
    { key: 'contact', label: t('suppliers.tabContact'), icon: <Phone size={16} /> },
    { key: 'billing', label: t('suppliers.tabBilling'), icon: <FileText size={16} /> },
  ]

  // Fetch payment templates
  useEffect(() => {
    if (isOpen) {
      fetch('/api/accounting/payment-terms-templates?all=true')
        .then((r) => r.json())
        .then((data) => setPaymentTemplates(Array.isArray(data) ? data : data.data || []))
        .catch(() => {})
    }
  }, [isOpen])

  // Initialize form when modal opens or editSupplier changes
  useEffect(() => {
    if (isOpen) {
      if (editSupplier) {
        const sup = editSupplier as Supplier & { paymentTermsTemplateId?: string | null }
        setFormData({
          name: sup.name,
          email: sup.email || '',
          phone: sup.phone || '',
          address: sup.address || '',
          taxId: sup.taxId || '',
          taxInclusive: sup.taxInclusive,
          isActive: sup.isActive,
          paymentTermsTemplateId: sup.paymentTermsTemplateId || '',
        })
      } else {
        setFormData({
          name: initialName,
          email: '',
          phone: '',
          address: '',
          taxId: '',
          taxInclusive: false,
          isActive: true,
          paymentTermsTemplateId: '',
        })
      }
      setError('')
    }
  }, [isOpen, editSupplier, initialName])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!isOpen) return

    if (!formData.name.trim()) {
      setError(t('suppliers.nameRequired'))
      return
    }

    setSaving(true)
    setError('')

    try {
      const url = editSupplier ? `/api/suppliers/${editSupplier.id}` : '/api/suppliers'
      const method = editSupplier ? 'PUT' : 'POST'

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: formData.name,
          email: formData.email || null,
          phone: formData.phone || null,
          address: formData.address || null,
          taxId: formData.taxId || null,
          taxInclusive: formData.taxInclusive,
          isActive: formData.isActive,
          paymentTermsTemplateId: formData.paymentTermsTemplateId || null,
        }),
      })

      if (res.ok) {
        const supplier = await res.json()
        toast.success(editSupplier ? t('suppliers.updatedSuccess') : t('suppliers.createdSuccess'))
        onSaved(supplier)
        handleClose()
      } else {
        const data = await res.json()
        setError(data.error || (editSupplier ? t('suppliers.updateFailed') : t('suppliers.createFailed')))
      }
    } catch (err) {
      console.error('Error saving supplier:', err)
      setError(editSupplier ? t('suppliers.updateFailed') : t('suppliers.createFailed'))
    } finally {
      setSaving(false)
    }
  }

  function handleClose() {
    setFormData({
      name: '',
      email: '',
      phone: '',
      address: '',
      taxId: '',
      taxInclusive: false,
      isActive: true,
      paymentTermsTemplateId: '',
    })
    setActiveTab('basic')
    setError('')
    onClose()
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={editSupplier ? t('suppliers.editTitle') : t('suppliers.newTitle')}
      size="lg"
    >
      <form onSubmit={handleSubmit} className="flex flex-col h-full">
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
              className={`flex items-center gap-2 px-4 py-2 min-h-[44px] xl:min-h-0 whitespace-nowrap text-sm font-medium border-b-2 transition ${
                activeTab === tab.key
                  ? 'border-pp-primary text-pp-primary'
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
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium mb-1">
                  {t('suppliers.nameLabel')} <span className="text-pp-danger">*</span>
                </label>
                <Input
                  type="text"
                  value={formData.name}
                  onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))}
                  className="w-full h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                  placeholder={t('suppliers.namePlaceholder')}
                  autoFocus
                />
              </div>

              {/* Status (only in edit mode) */}
              {editSupplier && (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 border border-pp-border rounded">
                  <div>
                    <label className="block text-sm font-medium">{t('suppliers.statusLabel')}</label>
                    <p className="text-xs text-pp-fg-muted">
                      {t('suppliers.inactiveHint')}
                    </p>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer min-h-[44px] xl:min-h-0">
                    <input
                      type="checkbox"
                      checked={formData.isActive}
                      onChange={(e) => setFormData(prev => ({ ...prev, isActive: e.target.checked }))}
                      className="sr-only peer"
                    />
                    <div className="w-11 h-6 bg-pp-surface-3 peer-focus:outline-none peer-focus:ring-4 peer-focus:ring-pp-ring rounded-full peer peer-checked:after:translate-x-full rtl:peer-checked:after:-translate-x-full peer-checked:after:border-pp-surface after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-pp-surface after:border-pp-border after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-pp-primary"></div>
                    <span className="ms-3 text-sm font-medium text-pp-fg-soft">
                      {formData.isActive ? tUi('status.active') : tUi('status.inactive')}
                    </span>
                  </label>
                </div>
              )}

              {/* Balance info (only in edit mode, read-only) */}
              {editSupplier && (
                <div className="p-4 bg-pp-surface-2 rounded">
                  <div className="flex justify-between items-center">
                    <span className="text-sm text-pp-fg-soft">{t('suppliers.currentBalance')}</span>
                    <span className={`text-lg font-semibold ${
                      parseFloat(editSupplier.balance) < 0
                        ? 'text-pp-danger'
                        : parseFloat(editSupplier.balance) > 0
                          ? 'text-pp-success'
                          : 'text-pp-fg-soft'
                    }`}>
                      {currency} {parseFloat(editSupplier.balance).toLocaleString()}
                    </span>
                  </div>
                  {parseFloat(editSupplier.balance) < 0 && (
                    <p className="text-xs text-pp-danger mt-1">
                      {t('suppliers.oweSupplier')}
                    </p>
                  )}
                  {parseFloat(editSupplier.balance) > 0 && (
                    <p className="text-xs text-pp-success mt-1">
                      {t('suppliers.creditBalance')}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Contact Tab */}
          {activeTab === 'contact' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium mb-1">
                    <Mail size={14} className="inline me-1" />
                    {t('suppliers.emailLabel')}
                  </label>
                  <Input
                    type="email"
                    value={formData.email}
                    onChange={(e) => setFormData(prev => ({ ...prev, email: e.target.value }))}
                    className="w-full h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                    placeholder={t('suppliers.emailPlaceholder')}
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium mb-1">
                    <Phone size={14} className="inline me-1" />
                    {t('suppliers.phoneLabel')}
                  </label>
                  <Input
                    type="text"
                    value={formData.phone}
                    onChange={(e) => setFormData(prev => ({ ...prev, phone: e.target.value }))}
                    className="w-full h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                    placeholder={t('suppliers.phonePlaceholder')}
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium mb-1">
                  <MapPin size={14} className="inline me-1" />
                  {t('suppliers.addressLabel')}
                </label>
                <textarea
                  value={formData.address}
                  onChange={(e) => setFormData(prev => ({ ...prev, address: e.target.value }))}
                  rows={3}
                  className="w-full px-3 py-2 border border-pp-border rounded text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus:outline-none focus:ring-2 focus:ring-pp-ring"
                  placeholder={t('suppliers.addressPlaceholder')}
                />
              </div>
            </div>
          )}

          {/* Tax & Billing Tab */}
          {activeTab === 'billing' && (
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium mb-1">{t('suppliers.taxIdVatLabel')}</label>
                <Input
                  type="text"
                  value={formData.taxId}
                  onChange={(e) => setFormData(prev => ({ ...prev, taxId: e.target.value }))}
                  className="w-full h-auto min-h-[44px] xl:h-8 xl:min-h-0 px-3 py-2 text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg border-pp-border dark:bg-pp-surface placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-primary"
                  placeholder={t('suppliers.taxIdPlaceholder')}
                />
              </div>

              <div className="flex items-center p-4 border border-pp-border rounded">
                <label className="flex items-center gap-2 cursor-pointer min-h-[44px] xl:min-h-0">
                  <input
                    type="checkbox"
                    checked={formData.taxInclusive}
                    onChange={(e) => setFormData(prev => ({ ...prev, taxInclusive: e.target.checked }))}
                    className="w-4 h-4 rounded border-pp-border text-pp-primary focus:ring-pp-ring"
                  />
                  <span className="text-sm">{t('suppliers.taxInclusivePricing')}</span>
                </label>
              </div>

              {formData.taxInclusive && (
                <p className="text-xs text-pp-fg-muted bg-pp-info-soft p-3 rounded">
                  {t('suppliers.taxInclusiveHint')}
                </p>
              )}

              {paymentTemplates.length > 0 && (
                <div>
                  <label className="block text-sm font-medium mb-1">{t('suppliers.paymentTermsTemplate')}</label>
                  <select
                    value={formData.paymentTermsTemplateId}
                    onChange={(e) => setFormData(prev => ({ ...prev, paymentTermsTemplateId: e.target.value }))}
                    className="w-full min-h-[44px] xl:min-h-0 px-3 py-2 border border-pp-border rounded text-[16px] sm:text-[16px] md:text-sm bg-pp-surface text-pp-fg focus:outline-none focus:ring-2 focus:ring-pp-ring"
                  >
                    <option value="">{tUi('select.selectPlaceholder')}</option>
                    {paymentTemplates.map((tpl) => (
                      <option key={tpl.id} value={tpl.id}>{tpl.name}</option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap justify-end gap-2 pt-4 mt-4 border-t border-pp-border">
          <Button
            type="button"
            variant="outline"
            onClick={handleClose}
            disabled={saving}
            className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 bg-pp-surface border-pp-border text-pp-fg-soft hover:bg-pp-surface-2 active:bg-pp-surface-3 dark:bg-transparent dark:text-pp-fg-soft dark:border-pp-border dark:hover:bg-pp-surface-2 dark:active:bg-pp-surface-3"
          >
            {tCommon('cancel')}
          </Button>
          <Button
            type="submit"
            disabled={saving || !isOpen}
            className="h-auto min-h-[44px] xl:h-8 xl:min-h-0 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
          >
            {saving ? t('suppliers.saving') : editSupplier ? t('suppliers.updateTitle') : t('suppliers.createTitle')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
