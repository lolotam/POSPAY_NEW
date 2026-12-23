'use client'

import { useState, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { Modal } from '@/components/ui/modal'
import { FormInput, FormSelect, FormTextarea, FormLabel } from '@/components/ui/form-elements'
import { toast } from '@/components/ui/toast'
import { User, Phone, MapPin, Building2, FileText } from 'lucide-react'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'

interface Customer {
  id: string
  name: string
  firstName: string | null
  lastName: string | null
  companyName: string | null
  email: string | null
  phone: string | null
  mobilePhone: string | null
  alternatePhone: string | null
  addressLine1: string | null
  addressLine2: string | null
  city: string | null
  state: string | null
  postalCode: string | null
  country: string | null
  useSameBillingAddress: boolean
  billingAddressLine1: string | null
  billingAddressLine2: string | null
  billingCity: string | null
  billingState: string | null
  billingPostalCode: string | null
  billingCountry: string | null
  taxId: string | null
  taxExempt: boolean
  businessType: 'individual' | 'company'
  paymentTerms: string | null
  defaultPaymentMethod: string | null
  customerType: 'retail' | 'wholesale' | 'vip'
  referralSource: string | null
  marketingOptIn: boolean
  birthday: string | null
  notes: string | null
  specialInstructions: string | null
  driverLicenseNumber: string | null
  paymentTermsTemplateId: string | null
}

interface CustomerFormModalProps {
  isOpen: boolean
  onClose: () => void
  onSaved: (customer: { id: string; name: string; phone: string | null; email: string | null; taxExempt?: boolean }) => void
  editCustomer?: Customer | null
  initialName?: string
}

const initialFormData = {
  firstName: '',
  lastName: '',
  companyName: '',
  email: '',
  phone: '',
  mobilePhone: '',
  alternatePhone: '',
  addressLine1: '',
  addressLine2: '',
  city: '',
  state: '',
  postalCode: '',
  country: '',
  useSameBillingAddress: true,
  billingAddressLine1: '',
  billingAddressLine2: '',
  billingCity: '',
  billingState: '',
  billingPostalCode: '',
  billingCountry: '',
  taxId: '',
  taxExempt: false,
  businessType: 'individual' as 'individual' | 'company',
  paymentTerms: '',
  defaultPaymentMethod: '',
  customerType: 'retail' as 'retail' | 'wholesale' | 'vip',
  referralSource: '',
  marketingOptIn: false,
  birthday: '',
  notes: '',
  specialInstructions: '',
  driverLicenseNumber: '',
  paymentTermsTemplateId: '',
}

export type CustomerFormPayloadInput = typeof initialFormData

/**
 * The create/update payload of the customer profile.
 *
 * Every field is allow-listed one by one: the credit policy fields
 * (creditLimit, credit_limit, blockStatus, displayReason, policyVersion) can
 * never leak into a create or edit payload, even when one is present on the
 * form object at runtime.
 */
export function buildCustomerPayload(formData: CustomerFormPayloadInput, name: string) {
  return {
    firstName: formData.firstName,
    lastName: formData.lastName,
    companyName: formData.companyName,
    email: formData.email,
    phone: formData.phone,
    mobilePhone: formData.mobilePhone,
    alternatePhone: formData.alternatePhone,
    addressLine1: formData.addressLine1,
    addressLine2: formData.addressLine2,
    city: formData.city,
    state: formData.state,
    postalCode: formData.postalCode,
    country: formData.country,
    useSameBillingAddress: formData.useSameBillingAddress,
    billingAddressLine1: formData.billingAddressLine1,
    billingAddressLine2: formData.billingAddressLine2,
    billingCity: formData.billingCity,
    billingState: formData.billingState,
    billingPostalCode: formData.billingPostalCode,
    billingCountry: formData.billingCountry,
    taxId: formData.taxId,
    taxExempt: formData.taxExempt,
    businessType: formData.businessType,
    paymentTerms: formData.paymentTerms,
    defaultPaymentMethod: formData.defaultPaymentMethod,
    customerType: formData.customerType,
    referralSource: formData.referralSource,
    marketingOptIn: formData.marketingOptIn,
    birthday: formData.birthday || null,
    notes: formData.notes,
    specialInstructions: formData.specialInstructions,
    driverLicenseNumber: formData.driverLicenseNumber,
    paymentTermsTemplateId: formData.paymentTermsTemplateId || null,
    name,
  }
}

type TabType = 'basic' | 'contact' | 'address' | 'business' | 'notes'

export function CustomerFormModal({ isOpen, onClose, onSaved, editCustomer, initialName = '' }: CustomerFormModalProps) {
  const t = useTranslations('sales')
  const company = useCompanyOptional()
  const businessType = company?.businessType
  const isAutoService = businessType === 'auto_service' || businessType === 'dealership'
  // The business-type customer terms keep the English contract of
  // `src/lib/terminology.ts` and are translated at this render site.
  // The terms of the salon travel with the company context
  // (settings.salonTerms), so they win over the terms of the other business
  // types: the sidebar says "the clients" and the dialog says the same word.
  const customerTerm =
    company?.terms?.customer ??
    (businessType === 'restaurant' ? t('business.restaurant.customer')
      : businessType === 'supermarket' ? t('business.supermarket.customer')
        : businessType === 'auto_service' ? t('business.auto_service.customer')
          : businessType === 'dealership' ? t('business.dealership.customer')
            : t('business.retail.customer'))
  const newCustomerTerm =
    company?.terms?.newCustomer ??
    (businessType === 'restaurant' ? t('business.restaurant.newCustomer')
      : businessType === 'supermarket' ? t('business.supermarket.newCustomer')
        : businessType === 'auto_service' ? t('business.auto_service.newCustomer')
          : businessType === 'dealership' ? t('business.dealership.newCustomer')
            : t('business.retail.newCustomer'))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [activeTab, setActiveTab] = useState<TabType>('basic')
  const [formData, setFormData] = useState(initialFormData)
  const [paymentTemplates, setPaymentTemplates] = useState<{ id: string; name: string }[]>([])

  useEffect(() => {
    if (isOpen) {
      fetch('/api/accounting/payment-terms-templates?all=true')
        .then((r) => r.json())
        .then((data) => setPaymentTemplates(Array.isArray(data) ? data : data.data || []))
        .catch(() => {})
    }
  }, [isOpen])

  useEffect(() => {
    if (isOpen) {
      if (editCustomer) {
        setFormData({
          firstName: editCustomer.firstName || '',
          lastName: editCustomer.lastName || '',
          companyName: editCustomer.companyName || '',
          email: editCustomer.email || '',
          phone: editCustomer.phone || '',
          mobilePhone: editCustomer.mobilePhone || '',
          alternatePhone: editCustomer.alternatePhone || '',
          addressLine1: editCustomer.addressLine1 || '',
          addressLine2: editCustomer.addressLine2 || '',
          city: editCustomer.city || '',
          state: editCustomer.state || '',
          postalCode: editCustomer.postalCode || '',
          country: editCustomer.country || '',
          useSameBillingAddress: editCustomer.useSameBillingAddress ?? true,
          billingAddressLine1: editCustomer.billingAddressLine1 || '',
          billingAddressLine2: editCustomer.billingAddressLine2 || '',
          billingCity: editCustomer.billingCity || '',
          billingState: editCustomer.billingState || '',
          billingPostalCode: editCustomer.billingPostalCode || '',
          billingCountry: editCustomer.billingCountry || '',
          taxId: editCustomer.taxId || '',
          taxExempt: editCustomer.taxExempt || false,
          businessType: editCustomer.businessType || 'individual',
          paymentTerms: editCustomer.paymentTerms || '',
          defaultPaymentMethod: editCustomer.defaultPaymentMethod || '',
          customerType: editCustomer.customerType || 'retail',
          referralSource: editCustomer.referralSource || '',
          marketingOptIn: editCustomer.marketingOptIn || false,
          birthday: editCustomer.birthday || '',
          notes: editCustomer.notes || '',
          specialInstructions: editCustomer.specialInstructions || '',
          driverLicenseNumber: editCustomer.driverLicenseNumber || '',
          paymentTermsTemplateId: editCustomer.paymentTermsTemplateId || '',
        })
      } else {
        // Parse initialName for first/last name
        const nameParts = initialName.trim().split(' ')
        setFormData({
          ...initialFormData,
          firstName: nameParts[0] || '',
          lastName: nameParts.slice(1).join(' ') || '',
        })
      }
      setActiveTab('basic')
      setError('')
    }
  }, [isOpen, editCustomer, initialName])

  function handleClose() {
    setFormData(initialFormData)
    setError('')
    setActiveTab('basic')
    onClose()
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    // Generate display name
    let name = ''
    if (formData.businessType === 'company' && formData.companyName) {
      name = formData.companyName
    } else {
      name = [formData.firstName, formData.lastName].filter(Boolean).join(' ')
    }

    if (!name) {
      setError(t('customerForm.nameRequired'))
      return
    }

    setSaving(true)
    setError('')

    try {
      const url = editCustomer ? `/api/customers/${editCustomer.id}` : '/api/customers'
      const method = editCustomer ? 'PUT' : 'POST'

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildCustomerPayload(formData, name)),
      })

      if (res.ok) {
        const customer = await res.json()
        toast.success(editCustomer ? t('customerForm.updated', { customer: customerTerm }) : t('customerForm.created', { customer: customerTerm }))
        onSaved(customer)
        handleClose()
      } else {
        const data = await res.json()
        setError(data.error || t('customerForm.failedToSave'))
      }
    } catch {
      setError(t('customerForm.failedToSave'))
    } finally {
      setSaving(false)
    }
  }

  const tabs: { key: TabType; label: string; icon: React.ReactNode }[] = [
    { key: 'basic', label: t('customerForm.tabBasic'), icon: <User size={16} /> },
    { key: 'contact', label: t('customerForm.tabContact'), icon: <Phone size={16} /> },
    { key: 'address', label: t('customerForm.tabAddress'), icon: <MapPin size={16} /> },
    { key: 'business', label: t('customerForm.tabBusiness'), icon: <Building2 size={16} /> },
    { key: 'notes', label: t('customerForm.tabNotes'), icon: <FileText size={16} /> },
  ]

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title={editCustomer ? t('customerForm.editTitle', { customer: customerTerm }) : newCustomerTerm} size="2xl">
      <form onSubmit={handleSubmit} className="flex flex-col h-full">
        {error && (
          <div className="p-3 mb-4 bg-pp-danger-soft text-pp-danger rounded-pp-sm text-sm">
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
              className={`flex items-center gap-2 px-4 py-2 text-sm font-medium border-b-2 transition whitespace-nowrap ${ activeTab === tab.key ? 'border-pp-primary text-pp-primary' : 'border-transparent text-pp-fg-muted hover:text-pp-fg-soft' }`}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
        </div>

        {/* Tab Content */}
        <div className="flex-1 overflow-y-auto min-h-[300px] max-h-[50dvh]">
          {/* Basic Info Tab */}
          {activeTab === 'basic' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div>
                  <FormLabel>{t('customerForm.typeLabel')}</FormLabel>
                  <FormSelect
                    value={formData.businessType}
                    onChange={(e) => setFormData({ ...formData, businessType: e.target.value as 'individual' | 'company' })}
                  >
                    <option value="individual">{t('customerForm.individual')}</option>
                    <option value="company">{t('customerForm.company')}</option>
                  </FormSelect>
                </div>
                {formData.businessType === 'individual' ? (
                  <>
                    <div>
                      <FormLabel required>{t('customerForm.firstName')}</FormLabel>
                      <FormInput
                        type="text"
                        value={formData.firstName}
                        onChange={(e) => setFormData({ ...formData, firstName: e.target.value })}
                        autoFocus
                      />
                    </div>
                    <div>
                      <FormLabel>{t('customerForm.lastName')}</FormLabel>
                      <FormInput
                        type="text"
                        value={formData.lastName}
                        onChange={(e) => setFormData({ ...formData, lastName: e.target.value })}
                      />
                    </div>
                    <div>
                      <FormLabel>{t('customerForm.birthday')}</FormLabel>
                      <FormInput
                        type="date"
                        value={formData.birthday}
                        onChange={(e) => setFormData({ ...formData, birthday: e.target.value })}
                      />
                    </div>
                  </>
                ) : (
                  <div className="md:col-span-3">
                    <FormLabel required>{t('customerForm.companyName')}</FormLabel>
                    <FormInput
                      type="text"
                      value={formData.companyName}
                      onChange={(e) => setFormData({ ...formData, companyName: e.target.value })}
                      autoFocus
                    />
                  </div>
                )}
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <FormLabel>{t('customerForm.customerType')}</FormLabel>
                  <FormSelect
                    value={formData.customerType}
                    onChange={(e) => setFormData({ ...formData, customerType: e.target.value as 'retail' | 'wholesale' | 'vip' })}
                  >
                    <option value="retail">{t('customerForm.typeRetail')}</option>
                    <option value="wholesale">{t('customerForm.typeWholesale')}</option>
                    <option value="vip">{t('customerForm.typeVip')}</option>
                  </FormSelect>
                </div>
                <div>
                  <FormLabel>{t('customerForm.taxId')}</FormLabel>
                  <FormInput
                    type="text"
                    value={formData.taxId}
                    onChange={(e) => setFormData({ ...formData, taxId: e.target.value })}
                  />
                </div>
                {isAutoService && (
                  <div>
                    <FormLabel>{t('customerForm.driverLicense')}</FormLabel>
                    <FormInput
                      type="text"
                      value={formData.driverLicenseNumber}
                      onChange={(e) => setFormData({ ...formData, driverLicenseNumber: e.target.value })}
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Contact Tab */}
          {activeTab === 'contact' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <FormLabel>{t('customerForm.email')}</FormLabel>
                <FormInput
                  type="email"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                />
              </div>
              <div>
                <FormLabel>{t('customerForm.phone')}</FormLabel>
                <FormInput
                  type="tel"
                  value={formData.phone}
                  onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                />
              </div>
              <div>
                <FormLabel>{t('customerForm.mobilePhone')}</FormLabel>
                <FormInput
                  type="tel"
                  value={formData.mobilePhone}
                  onChange={(e) => setFormData({ ...formData, mobilePhone: e.target.value })}
                />
              </div>
              <div>
                <FormLabel>{t('customerForm.alternatePhone')}</FormLabel>
                <FormInput
                  type="tel"
                  value={formData.alternatePhone}
                  onChange={(e) => setFormData({ ...formData, alternatePhone: e.target.value })}
                />
              </div>
              <div className="md:col-span-2">
                <FormLabel>{t('customerForm.referralSource')}</FormLabel>
                <FormInput
                  type="text"
                  value={formData.referralSource}
                  onChange={(e) => setFormData({ ...formData, referralSource: e.target.value })}
                  placeholder={t('customerForm.referralPlaceholder')}
                />
              </div>
              <div className="md:col-span-2">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formData.marketingOptIn}
                    onChange={(e) => setFormData({ ...formData, marketingOptIn: e.target.checked })}
                    className="w-4 h-4 rounded-pp-sm border-pp-border text-pp-primary focus:ring-pp-ring"
                  />
                  <span className="text-sm font-medium text-pp-fg-soft">{t('customerForm.marketingOptIn')}</span>
                </label>
              </div>
            </div>
          )}

          {/* Address Tab */}
          {activeTab === 'address' && (
            <div className="space-y-6">
              {/* Primary Address */}
              <div>
                <h3 className="text-xs font-semibold text-pp-fg-muted uppercase tracking-wide mb-3">{t('customerForm.primaryAddress')}</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <FormLabel>{t('customerForm.addressLine1')}</FormLabel>
                    <FormInput
                      type="text"
                      value={formData.addressLine1}
                      onChange={(e) => setFormData({ ...formData, addressLine1: e.target.value })}
                    />
                  </div>
                  <div>
                    <FormLabel>{t('customerForm.addressLine2')}</FormLabel>
                    <FormInput
                      type="text"
                      value={formData.addressLine2}
                      onChange={(e) => setFormData({ ...formData, addressLine2: e.target.value })}
                    />
                  </div>
                  <div>
                    <FormLabel>{t('customerForm.city')}</FormLabel>
                    <FormInput
                      type="text"
                      value={formData.city}
                      onChange={(e) => setFormData({ ...formData, city: e.target.value })}
                    />
                  </div>
                  <div>
                    <FormLabel>{t('customerForm.stateProvince')}</FormLabel>
                    <FormInput
                      type="text"
                      value={formData.state}
                      onChange={(e) => setFormData({ ...formData, state: e.target.value })}
                    />
                  </div>
                  <div>
                    <FormLabel>{t('customerForm.postalCode')}</FormLabel>
                    <FormInput
                      type="text"
                      value={formData.postalCode}
                      onChange={(e) => setFormData({ ...formData, postalCode: e.target.value })}
                    />
                  </div>
                  <div>
                    <FormLabel>{t('customerForm.country')}</FormLabel>
                    <FormInput
                      type="text"
                      value={formData.country}
                      onChange={(e) => setFormData({ ...formData, country: e.target.value })}
                    />
                  </div>
                </div>
              </div>

              {/* Billing Address */}
              <div>
                <div className="flex items-center gap-3 mb-3">
                  <h3 className="text-xs font-semibold text-pp-fg-muted uppercase tracking-wide">{t('customerForm.billingAddress')}</h3>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formData.useSameBillingAddress}
                      onChange={(e) => setFormData({ ...formData, useSameBillingAddress: e.target.checked })}
                      className="w-4 h-4 rounded-pp-sm border-pp-border text-pp-primary focus:ring-pp-ring"
                    />
                    <span className="text-sm text-pp-fg-soft">{t('customerForm.sameAsPrimary')}</span>
                  </label>
                </div>
                {!formData.useSameBillingAddress && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <FormLabel>{t('customerForm.addressLine1')}</FormLabel>
                      <FormInput
                        type="text"
                        value={formData.billingAddressLine1}
                        onChange={(e) => setFormData({ ...formData, billingAddressLine1: e.target.value })}
                      />
                    </div>
                    <div>
                      <FormLabel>{t('customerForm.addressLine2')}</FormLabel>
                      <FormInput
                        type="text"
                        value={formData.billingAddressLine2}
                        onChange={(e) => setFormData({ ...formData, billingAddressLine2: e.target.value })}
                      />
                    </div>
                    <div>
                      <FormLabel>{t('customerForm.city')}</FormLabel>
                      <FormInput
                        type="text"
                        value={formData.billingCity}
                        onChange={(e) => setFormData({ ...formData, billingCity: e.target.value })}
                      />
                    </div>
                    <div>
                      <FormLabel>{t('customerForm.stateProvince')}</FormLabel>
                      <FormInput
                        type="text"
                        value={formData.billingState}
                        onChange={(e) => setFormData({ ...formData, billingState: e.target.value })}
                      />
                    </div>
                    <div>
                      <FormLabel>{t('customerForm.postalCode')}</FormLabel>
                      <FormInput
                        type="text"
                        value={formData.billingPostalCode}
                        onChange={(e) => setFormData({ ...formData, billingPostalCode: e.target.value })}
                      />
                    </div>
                    <div>
                      <FormLabel>{t('customerForm.country')}</FormLabel>
                      <FormInput
                        type="text"
                        value={formData.billingCountry}
                        onChange={(e) => setFormData({ ...formData, billingCountry: e.target.value })}
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Business Tab */}
          {activeTab === 'business' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <FormLabel>{t('customerForm.paymentTerms')}</FormLabel>
                <FormSelect
                  value={formData.paymentTerms}
                  onChange={(e) => setFormData({ ...formData, paymentTerms: e.target.value })}
                >
                  <option value="">{t('common.selectEllipsis')}</option>
                  <option value="COD">{t('customerForm.paymentTermsCod')}</option>
                  <option value="Due on Receipt">{t('customerForm.paymentTermsDueOnReceipt')}</option>
                  <option value="Net 7">{t('customerForm.paymentTermsNet7')}</option>
                  <option value="Net 15">{t('customerForm.paymentTermsNet15')}</option>
                  <option value="Net 30">{t('customerForm.paymentTermsNet30')}</option>
                  <option value="Net 60">{t('customerForm.paymentTermsNet60')}</option>
                </FormSelect>
              </div>
              <div>
                <FormLabel>{t('customerForm.defaultPaymentMethod')}</FormLabel>
                <FormSelect
                  value={formData.defaultPaymentMethod}
                  onChange={(e) => setFormData({ ...formData, defaultPaymentMethod: e.target.value })}
                >
                  <option value="">{t('common.selectEllipsis')}</option>
                  <option value="cash">{t('customerForm.paymentMethodCash')}</option>
                  <option value="card">{t('customerForm.paymentMethodCard')}</option>
                  <option value="credit">{t('customerForm.paymentMethodStoreCredit')}</option>
                  <option value="bank_transfer">{t('customerForm.paymentMethodBankTransfer')}</option>
                </FormSelect>
              </div>
              {paymentTemplates.length > 0 && (
                <div>
                  <FormLabel>{t('customerForm.paymentTermsTemplate')}</FormLabel>
                  <FormSelect
                    value={formData.paymentTermsTemplateId}
                    onChange={(e) => setFormData({ ...formData, paymentTermsTemplateId: e.target.value })}
                  >
                    <option value="">{t('common.selectEllipsis')}</option>
                    {paymentTemplates.map((tpl) => (
                      <option key={tpl.id} value={tpl.id}>{tpl.name}</option>
                    ))}
                  </FormSelect>
                </div>
              )}
              <div className="flex items-end pb-2">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formData.taxExempt}
                    onChange={(e) => setFormData({ ...formData, taxExempt: e.target.checked })}
                    className="w-4 h-4 rounded-pp-sm border-pp-border text-pp-primary focus:ring-pp-ring"
                  />
                  <span className="text-sm font-medium text-pp-fg-soft">{t('customerForm.taxExempt')}</span>
                </label>
              </div>
            </div>
          )}

          {/* Notes Tab */}
          {activeTab === 'notes' && (
            <div className="space-y-4">
              <div>
                <FormLabel>{t('customerForm.generalNotes')}</FormLabel>
                <FormTextarea
                  value={formData.notes}
                  onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                  rows={4}
                  placeholder={t('customerForm.generalNotesPlaceholder')}
                />
              </div>
              <div>
                <FormLabel>{t('customerForm.specialInstructions')}</FormLabel>
                <FormTextarea
                  value={formData.specialInstructions}
                  onChange={(e) => setFormData({ ...formData, specialInstructions: e.target.value })}
                  rows={4}
                  placeholder={t('customerForm.specialInstructionsPlaceholder')}
                />
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex justify-end gap-2 pt-4 mt-4 border-t border-pp-border">
          <button
            type="button"
            onClick={handleClose}
            className="px-4 py-2 border rounded-pp-sm hover:bg-pp-surface-2 border-pp-border text-pp-fg-soft"
          >
            {t('customerForm.cancel')}
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 bg-pp-primary text-pp-primary-fg rounded-pp-sm hover:bg-pp-primary-hover disabled:opacity-50"
          >
            {saving ? t('customerForm.saving') : editCustomer ? t('customerForm.update', { customer: customerTerm }) : t('customerForm.createCustomer', { customer: customerTerm })}
          </button>
        </div>
      </form>
    </Modal>
  )
}
