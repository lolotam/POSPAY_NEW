'use client'

import { useState, useEffect, useMemo } from 'react'
import { ReceiptPreferenceNote } from './ReceiptPreferenceNote'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from '@ui-sdk/react/select'
import { Textarea } from '@ui-sdk/react/textarea'
import { Check, ChevronDown, GripVertical, Loader2, Plus, Trash2 } from 'lucide-react'
import { Modal } from '@/components/ui/modal'
import { toast } from '@/components/ui/toast'
import { hierarchyStyles } from '@/components/settings/hierarchy-shared'
import { resolveErrorDescriptor, type ErrorDescriptor } from '@/lib/errors/resolve'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { cn } from '@/lib/utils'

interface PaymentMethodItem {
  id?: string
  paymentMethod: string
  isDefault: boolean
  allowInReturns: boolean
  sortOrder: number
}

interface UserAssignment {
  id?: string
  userId: string
  isDefault: boolean
  user?: {
    id: string
    fullName: string
    email: string
  }
}

interface Warehouse {
  id: string
  name: string
  code: string
}

interface CostCenter {
  id: string
  name: string
  code: string
}

interface User {
  id: string
  fullName: string
  email: string
  role: string
}

interface POSProfile {
  id: string
  name: string
  code: string | null
  isDefault: boolean
  warehouseId: string | null
  costCenterId: string | null
  defaultCustomerId: string | null
  applyDiscountOn: string
  allowRateChange: boolean
  allowDiscountChange: boolean
  maxDiscountPercent: string
  allowNegativeStock: boolean
  validateStockOnSave: boolean
  hideUnavailableItems: boolean
  autoAddItemToCart: boolean
  printReceiptOnComplete: boolean
  skipPrintPreview: boolean
  receiptPrintFormat: string
  showLogoOnReceipt: boolean
  receiptHeader: string | null
  receiptFooter: string | null
  defaultPaymentMethod: string
  allowCreditSale: boolean
  status: string
  paymentMethods?: PaymentMethodItem[]
  users?: UserAssignment[]
}

interface POSProfileFormModalProps {
  isOpen: boolean
  onClose: () => void
  onSaved: () => void
  editProfile?: POSProfile | null
}

type TabId = 'general' | 'permissions' | 'display' | 'payments' | 'users'

type ValidationKey =
  | 'nameRequired'
  | 'warehouseRequired'
  | 'costCenterRequired'
  | 'paymentMethodsRequired'
  | 'usersRequired'

/**
 * The failure of the form. A validation failure keeps the key of its
 * sentence and a failure of the server keeps its descriptor, so a language
 * switch shows both again in the new language and the sentence of the route
 * is never shown as it is.
 */
type FormError =
  | { kind: 'validation'; key: ValidationKey }
  | { kind: 'descriptor'; descriptor: ErrorDescriptor }
  | { kind: 'status'; status: number }
  | { kind: 'network' }

// The values the server stores. Their names are translated, the values are not.
const PAYMENT_METHODS = [
  'cash',
  'card',
  'bank_transfer',
  'credit',
  'gift_card',
  'mobile_payment',
  'knet',
] as const

const RECEIPT_FORMATS = ['58mm', '80mm', 'A4'] as const

const initialFormData = {
  name: '',
  code: '',
  isDefault: false,
  warehouseId: '',
  costCenterId: '',
  applyDiscountOn: 'grand_total',
  allowRateChange: true,
  allowDiscountChange: true,
  maxDiscountPercent: '100',
  allowNegativeStock: false,
  validateStockOnSave: true,
  hideUnavailableItems: true,
  autoAddItemToCart: false,
  printReceiptOnComplete: false,
  skipPrintPreview: false,
  receiptPrintFormat: '80mm',
  showLogoOnReceipt: true,
  receiptHeader: '',
  receiptFooter: '',
  defaultPaymentMethod: 'cash',
  allowCreditSale: true,
}

export function POSProfileFormModal({ isOpen, onClose, onSaved, editProfile }: POSProfileFormModalProps) {
  const company = useCompanyOptional()
  const t = useTranslations('settings')
  const { describe, describeStatus, describeNetwork } = useErrorDisplay()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<FormError | null>(null)
  const [formData, setFormData] = useState(initialFormData)
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodItem[]>([
    { paymentMethod: 'cash', isDefault: true, allowInReturns: true, sortOrder: 0 },
    { paymentMethod: 'card', isDefault: false, allowInReturns: true, sortOrder: 1 },
  ])
  const [userAssignments, setUserAssignments] = useState<UserAssignment[]>([])
  const [warehouses, setWarehouses] = useState<Warehouse[]>([])
  const [costCenters, setCostCenters] = useState<CostCenter[]>([])
  const [users, setUsers] = useState<User[]>([])
  const [loadingData, setLoadingData] = useState(true)
  const [activeTab, setActiveTab] = useState<TabId>('general')

  const paymentMethodLabels = useMemo(
    () => ({
      cash: t('posProfilesForm.options.paymentMethods.cash'),
      card: t('posProfilesForm.options.paymentMethods.card'),
      bank_transfer: t('posProfilesForm.options.paymentMethods.bankTransfer'),
      credit: t('posProfilesForm.options.paymentMethods.credit'),
      gift_card: t('posProfilesForm.options.paymentMethods.giftCard'),
      mobile_payment: t('posProfilesForm.options.paymentMethods.mobilePayment'),
      knet: t('posProfilesForm.options.paymentMethods.knet'),
    }),
    [t]
  )

  const receiptFormatLabels = useMemo(
    () => ({
      '58mm': t('posProfilesForm.options.receiptFormats.thermal'),
      '80mm': t('posProfilesForm.options.receiptFormats.thermal'),
      A4: t('posProfilesForm.options.receiptFormats.paper'),
    }),
    [t]
  )

  const discountBasisLabels = useMemo(
    () => ({
      grand_total: t('posProfilesForm.options.applyDiscountOn.grandTotal'),
      net_total: t('posProfilesForm.options.applyDiscountOn.netTotal'),
    }),
    [t]
  )

  const validationMessages = useMemo(
    () => ({
      nameRequired: t('posProfilesForm.validation.nameRequired'),
      warehouseRequired: t('posProfilesForm.validation.warehouseRequired'),
      costCenterRequired: t('posProfilesForm.validation.costCenterRequired'),
      paymentMethodsRequired: t('posProfilesForm.validation.paymentMethodsRequired'),
      usersRequired: t('posProfilesForm.validation.usersRequired'),
    }),
    [t]
  )

  const paymentMethodItems = useMemo(
    () =>
      PAYMENT_METHODS.map((value) => ({
        value,
        label: paymentMethodLabels[value],
      })),
    [paymentMethodLabels]
  )

  const receiptFormatItems = useMemo(
    () =>
      RECEIPT_FORMATS.map((value) => ({
        value,
        label: receiptFormatLabels[value],
      })),
    [receiptFormatLabels]
  )

  const discountBasisItems = useMemo(
    () => [
      { value: 'grand_total', label: discountBasisLabels.grand_total },
      { value: 'net_total', label: discountBasisLabels.net_total },
    ],
    [discountBasisLabels]
  )

  const warehouseItems = useMemo(
    () => warehouses.map((warehouse) => ({ value: warehouse.id, label: warehouse.name })),
    [warehouses]
  )

  const costCenterItems = useMemo(
    () => costCenters.map((costCenter) => ({ value: costCenter.id, label: costCenter.name })),
    [costCenters]
  )

  const userItems = useMemo(
    () => users.map((user) => ({ value: user.id, label: user.fullName })),
    [users]
  )

  const selectedWarehouse = warehouses.find((warehouse) => warehouse.id === formData.warehouseId)
  const selectedCostCenter = costCenters.find((costCenter) => costCenter.id === formData.costCenterId)

  // The type of a receipt format is a label; a value the dialog does not
  // know is shown as it is.
  function receiptFormatType(value: string): string {
    return receiptFormatLabels[value as keyof typeof receiptFormatLabels] ?? value
  }

  // Fetch warehouses and users
  useEffect(() => {
    if (isOpen) {
      setLoadingData(true)
      Promise.all([
        fetch('/api/warehouses?all=true&activeOnly=true').then(r => r.ok ? r.json() : []),
        fetch('/api/users?all=true&activeOnly=true').then(r => r.ok ? r.json() : []),
        fetch('/api/accounting/cost-centers?all=true').then(r => r.ok ? r.json() : []),
      ])
        .then(([warehouseData, userData, costCenterData]) => {
          setWarehouses(warehouseData || [])
          setUsers(userData || [])
          setCostCenters(costCenterData || [])
        })
        .catch(err => console.error('Failed to load data:', err))
        .finally(() => setLoadingData(false))
    }
  }, [isOpen])

  useEffect(() => {
    if (isOpen) {
      if (editProfile) {
        setFormData({
          name: editProfile.name,
          code: editProfile.code || '',
          isDefault: editProfile.isDefault,
          warehouseId: editProfile.warehouseId || '',
          costCenterId: editProfile.costCenterId || '',
          applyDiscountOn: editProfile.applyDiscountOn,
          allowRateChange: editProfile.allowRateChange,
          allowDiscountChange: editProfile.allowDiscountChange,
          maxDiscountPercent: editProfile.maxDiscountPercent,
          allowNegativeStock: editProfile.allowNegativeStock,
          validateStockOnSave: editProfile.validateStockOnSave,
          hideUnavailableItems: editProfile.hideUnavailableItems,
          autoAddItemToCart: editProfile.autoAddItemToCart,
          printReceiptOnComplete: editProfile.printReceiptOnComplete,
          skipPrintPreview: editProfile.skipPrintPreview,
          receiptPrintFormat: editProfile.receiptPrintFormat,
          showLogoOnReceipt: editProfile.showLogoOnReceipt,
          receiptHeader: editProfile.receiptHeader || '',
          receiptFooter: editProfile.receiptFooter || '',
          defaultPaymentMethod: editProfile.defaultPaymentMethod,
          allowCreditSale: editProfile.allowCreditSale,
        })
        setPaymentMethods(editProfile.paymentMethods || [])
        setUserAssignments(editProfile.users || [])
      } else {
        setFormData(initialFormData)
        setPaymentMethods([
          { paymentMethod: 'cash', isDefault: true, allowInReturns: true, sortOrder: 0 },
          { paymentMethod: 'card', isDefault: false, allowInReturns: true, sortOrder: 1 },
        ])
        setUserAssignments([])
      }
      setError(null)
      setActiveTab('general')
    }
  }, [isOpen, editProfile])

  function handleClose() {
    setFormData(initialFormData)
    setPaymentMethods([])
    setUserAssignments([])
    setError(null)
    onClose()
  }

  function addPaymentMethod() {
    const usedMethods = paymentMethods.map(p => p.paymentMethod)
    const availableMethod = PAYMENT_METHODS.find(m => !usedMethods.includes(m))
    if (availableMethod) {
      setPaymentMethods([
        ...paymentMethods,
        {
          paymentMethod: availableMethod,
          isDefault: paymentMethods.length === 0,
          allowInReturns: true,
          sortOrder: paymentMethods.length,
        },
      ])
    }
  }

  function removePaymentMethod(index: number) {
    const newMethods = paymentMethods.filter((_, i) => i !== index)
    // Ensure at least one is default
    if (newMethods.length > 0 && !newMethods.some(m => m.isDefault)) {
      newMethods[0].isDefault = true
    }
    setPaymentMethods(newMethods)
  }

  function updatePaymentMethod(index: number, updates: Partial<PaymentMethodItem>) {
    const newMethods = [...paymentMethods]
    newMethods[index] = { ...newMethods[index], ...updates }
    // If setting as default, unset others
    if (updates.isDefault) {
      newMethods.forEach((m, i) => {
        if (i !== index) m.isDefault = false
      })
    }
    setPaymentMethods(newMethods)
  }

  function addUserAssignment() {
    const assignedUserIds = userAssignments.map(a => a.userId)
    const availableUser = users.find(u => !assignedUserIds.includes(u.id))
    if (availableUser) {
      setUserAssignments([
        ...userAssignments,
        {
          userId: availableUser.id,
          isDefault: userAssignments.length === 0,
          user: availableUser,
        },
      ])
    }
  }

  function removeUserAssignment(index: number) {
    setUserAssignments(userAssignments.filter((_, i) => i !== index))
  }

  function updateUserAssignment(index: number, updates: Partial<UserAssignment>) {
    const newAssignments = [...userAssignments]
    newAssignments[index] = { ...newAssignments[index], ...updates }
    // If changing userId, find the user object
    if (updates.userId) {
      const user = users.find(u => u.id === updates.userId)
      newAssignments[index].user = user
    }
    setUserAssignments(newAssignments)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()

    if (!formData.name.trim()) {
      setError({ kind: 'validation', key: 'nameRequired' })
      return
    }

    if (!formData.warehouseId) {
      setError({ kind: 'validation', key: 'warehouseRequired' })
      setActiveTab('general')
      return
    }

    if (!formData.costCenterId) {
      setError({ kind: 'validation', key: 'costCenterRequired' })
      setActiveTab('general')
      return
    }

    if (paymentMethods.length === 0) {
      setError({ kind: 'validation', key: 'paymentMethodsRequired' })
      setActiveTab('payments')
      return
    }

    if (userAssignments.length === 0) {
      setError({ kind: 'validation', key: 'usersRequired' })
      setActiveTab('users')
      return
    }

    setSaving(true)
    setError(null)

    try {
      const url = editProfile ? `/api/pos-profiles/${editProfile.id}` : '/api/pos-profiles'
      const method = editProfile ? 'PUT' : 'POST'

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...formData,
          warehouseId: formData.warehouseId || null,
          costCenterId: formData.costCenterId || null,
          code: formData.code || null,
          maxDiscountPercent: parseFloat(formData.maxDiscountPercent) || 100,
          receiptHeader: formData.receiptHeader || null,
          receiptFooter: formData.receiptFooter || null,
          paymentMethods: paymentMethods.map((pm, i) => ({
            ...pm,
            sortOrder: i,
          })),
          userAssignments: userAssignments.map(ua => ({
            userId: ua.userId,
            isDefault: ua.isDefault,
          })),
        }),
      })

      if (res.ok) {
        toast.success(
          editProfile ? t('posProfilesForm.toasts.updated') : t('posProfilesForm.toasts.created')
        )
        onSaved()
        handleClose()
      } else {
        const body = await res.json().catch(() => null)
        const descriptor = resolveErrorDescriptor(body)
        setError(
          descriptor
            ? { kind: 'descriptor', descriptor }
            : { kind: 'status', status: res.status }
        )
      }
    } catch {
      setError({ kind: 'network' })
    } finally {
      setSaving(false)
    }
  }

  const errorMessage =
    error === null
      ? null
      : error.kind === 'validation'
        ? validationMessages[error.key]
        : error.kind === 'descriptor'
          ? describe(error.descriptor)
          : error.kind === 'status'
            ? describeStatus(error.status)
            : describeNetwork()

  const tabs: { id: TabId; label: string }[] = [
    { id: 'general', label: t('posProfilesForm.tabs.general') },
    { id: 'permissions', label: t('posProfilesForm.tabs.permissions') },
    { id: 'display', label: t('posProfilesForm.tabs.display') },
    { id: 'payments', label: t('posProfilesForm.tabs.payments') },
    { id: 'users', label: t('posProfilesForm.tabs.users') },
  ]

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={editProfile ? t('posProfilesForm.title.edit') : t('posProfilesForm.title.create')}
      size="xl"
    >
      {loadingData ? (
        <div
          className="flex items-center justify-center py-12"
          role="status"
          aria-label={t('common.loading')}
        >
          <Loader2 className="w-8 h-8 animate-spin text-pp-fg-muted" aria-hidden="true" />
        </div>
      ) : (
        <form onSubmit={handleSubmit} noValidate>
          {errorMessage && (
            <div
              role="alert"
              className="mb-4 p-3 bg-pp-danger-soft text-pp-danger rounded text-sm"
            >
              {errorMessage}
            </div>
          )}

          {/* Tabs */}
          <div className="flex border-b mb-4 -mx-4 px-4">
            {tabs.map(tab => (
              <Button
                key={tab.id}
                type="button"
                data-variant="ghost"
                pendingAnnouncement=""
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  'h-auto min-h-[44px] xl:min-h-0 rounded-none border-0 border-b-2 bg-transparent px-4 py-2 text-sm font-medium transition-colors',
                  activeTab === tab.id
                    ? 'border-pp-primary text-pp-primary'
                    : 'border-transparent text-pp-fg-muted hover:text-pp-fg-soft'
                )}
              >
                {tab.label}
              </Button>
            ))}
          </div>

          <div className="max-h-[60dvh] overflow-y-auto -mx-4 px-4">
            {/* General Tab */}
            {activeTab === 'general' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <Field name="name" className={hierarchyStyles.field}>
                    <FieldLabel className={hierarchyStyles.fieldLabel}>
                      {t('posProfilesForm.fields.name')}{' '}
                      <span className="text-pp-danger" aria-hidden="true">*</span>
                    </FieldLabel>
                    <Input
                      value={formData.name}
                      required
                      placeholder={t('posProfilesForm.fields.namePlaceholder')}
                      onValueChange={(value) => setFormData({ ...formData, name: value })}
                      className={hierarchyStyles.input}
                    />
                  </Field>
                  <Field name="code" className={hierarchyStyles.field}>
                    <FieldLabel className={hierarchyStyles.fieldLabel}>
                      {t('posProfilesForm.fields.code')}
                    </FieldLabel>
                    <Input
                      value={formData.code}
                      maxLength={20}
                      placeholder={t('posProfilesForm.fields.codePlaceholder')}
                      onValueChange={(value) =>
                        setFormData({ ...formData, code: value.toUpperCase() })
                      }
                      className={cn(hierarchyStyles.input, 'font-mono')}
                    />
                  </Field>
                </div>

                <Field name="warehouseId" className={hierarchyStyles.field}>
                  <FieldLabel className={hierarchyStyles.fieldLabel}>
                    {t('posProfilesForm.fields.warehouse')}{' '}
                    <span className="text-pp-danger" aria-hidden="true">*</span>
                  </FieldLabel>
                  <Select
                    items={warehouseItems}
                    value={formData.warehouseId || null}
                    onValueChange={(nextValue) =>
                      setFormData({ ...formData, warehouseId: nextValue ?? '' })
                    }
                  >
                    <SelectTrigger className={hierarchyStyles.selectTrigger} aria-required="true">
                      <SelectValue>
                        {(state) =>
                          state.placeholder || !selectedWarehouse ? (
                            <span className="truncate text-pp-fg-muted">
                              {t('posProfilesForm.fields.warehousePlaceholder')}
                            </span>
                          ) : (
                            <span className="flex min-w-0 items-center gap-2">
                              <bdi className="truncate">{selectedWarehouse.name}</bdi>
                              <bdi dir="ltr" className="truncate text-pp-fg-muted">
                                ({selectedWarehouse.code})
                              </bdi>
                            </span>
                          )
                        }
                      </SelectValue>
                      <ChevronDown className="size-4 shrink-0 text-pp-fg-muted" aria-hidden="true" />
                    </SelectTrigger>
                    <SelectContent className={hierarchyStyles.selectContent}>
                      {warehouses.map((warehouse) => (
                        <SelectItem
                          key={warehouse.id}
                          value={warehouse.id}
                          label={warehouse.name}
                          className={hierarchyStyles.selectItem}
                        >
                          <bdi className="flex-1 truncate">{warehouse.name}</bdi>
                          <bdi dir="ltr" className="truncate text-pp-fg-muted">
                            ({warehouse.code})
                          </bdi>
                          <SelectItemIndicator className="text-pp-accent">
                            <Check className="size-4" aria-hidden="true" />
                          </SelectItemIndicator>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>

                <Field name="costCenterId" className={hierarchyStyles.field}>
                  <FieldLabel className={hierarchyStyles.fieldLabel}>
                    {t('posProfilesForm.fields.costCenter')}{' '}
                    <span className="text-pp-danger" aria-hidden="true">*</span>
                  </FieldLabel>
                  <Select
                    items={costCenterItems}
                    value={formData.costCenterId || null}
                    onValueChange={(nextValue) =>
                      setFormData({ ...formData, costCenterId: nextValue ?? '' })
                    }
                  >
                    <SelectTrigger className={hierarchyStyles.selectTrigger} aria-required="true">
                      <SelectValue>
                        {(state) =>
                          state.placeholder || !selectedCostCenter ? (
                            <span className="truncate text-pp-fg-muted">
                              {t('posProfilesForm.fields.costCenterPlaceholder')}
                            </span>
                          ) : (
                            <span className="flex min-w-0 items-center gap-2">
                              <bdi className="truncate">{selectedCostCenter.name}</bdi>
                              <bdi dir="ltr" className="truncate text-pp-fg-muted">
                                ({selectedCostCenter.code})
                              </bdi>
                            </span>
                          )
                        }
                      </SelectValue>
                      <ChevronDown className="size-4 shrink-0 text-pp-fg-muted" aria-hidden="true" />
                    </SelectTrigger>
                    <SelectContent className={hierarchyStyles.selectContent}>
                      {costCenters.map((costCenter) => (
                        <SelectItem
                          key={costCenter.id}
                          value={costCenter.id}
                          label={costCenter.name}
                          className={hierarchyStyles.selectItem}
                        >
                          <bdi className="flex-1 truncate">{costCenter.name}</bdi>
                          <bdi dir="ltr" className="truncate text-pp-fg-muted">
                            ({costCenter.code})
                          </bdi>
                          <SelectItemIndicator className="text-pp-accent">
                            <Check className="size-4" aria-hidden="true" />
                          </SelectItemIndicator>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>

                <Field name="applyDiscountOn" className={hierarchyStyles.field}>
                  <FieldLabel className={hierarchyStyles.fieldLabel}>
                    {t('posProfilesForm.fields.applyDiscountOn')}
                  </FieldLabel>
                  <Select
                    items={discountBasisItems}
                    value={formData.applyDiscountOn}
                    onValueChange={(nextValue) =>
                      setFormData({ ...formData, applyDiscountOn: nextValue ?? '' })
                    }
                  >
                    <SelectTrigger className={hierarchyStyles.selectTrigger}>
                      <SelectValue />
                      <ChevronDown className="size-4 shrink-0 text-pp-fg-muted" aria-hidden="true" />
                    </SelectTrigger>
                    <SelectContent className={hierarchyStyles.selectContent}>
                      {discountBasisItems.map((item) => (
                        <SelectItem
                          key={item.value}
                          value={item.value}
                          label={item.label}
                          className={hierarchyStyles.selectItem}
                        >
                          <span className="flex-1 truncate">{item.label}</span>
                          <SelectItemIndicator className="text-pp-accent">
                            <Check className="size-4" aria-hidden="true" />
                          </SelectItemIndicator>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>

                <label className="flex min-h-[44px] xl:min-h-0 cursor-pointer select-none items-center gap-2">
                  <Checkbox
                    checked={formData.isDefault}
                    onCheckedChange={(checked) =>
                      setFormData({ ...formData, isDefault: checked === true })
                    }
                    className={hierarchyStyles.checkbox}
                  >
                    <CheckboxIndicator>
                      <Check className="size-3.5" aria-hidden="true" />
                    </CheckboxIndicator>
                  </Checkbox>
                  <span className="text-sm">{t('posProfilesForm.fields.isDefaultProfile')}</span>
                </label>
              </div>
            )}

            {/* Permissions Tab */}
            {activeTab === 'permissions' && (
              <div className="space-y-4">
                <Field name="maxDiscountPercent" className={hierarchyStyles.field}>
                  <FieldLabel className={hierarchyStyles.fieldLabel}>
                    {t('posProfilesForm.fields.maxDiscountPercent')}
                  </FieldLabel>
                  <Input
                    type="number"
                    min={0}
                    max={100}
                    value={formData.maxDiscountPercent}
                    onValueChange={(value) =>
                      setFormData({ ...formData, maxDiscountPercent: value })
                    }
                    className={hierarchyStyles.input}
                  />
                </Field>

                <div className="space-y-2">
                  <label className="flex min-h-[44px] xl:min-h-0 cursor-pointer select-none items-center gap-2">
                    <Checkbox
                      checked={formData.allowRateChange}
                      onCheckedChange={(checked) =>
                        setFormData({ ...formData, allowRateChange: checked === true })
                      }
                      className={hierarchyStyles.checkbox}
                    >
                      <CheckboxIndicator>
                        <Check className="size-3.5" aria-hidden="true" />
                      </CheckboxIndicator>
                    </Checkbox>
                    <span className="text-sm">{t('posProfilesForm.fields.allowRateChange')}</span>
                  </label>

                  <label className="flex min-h-[44px] xl:min-h-0 cursor-pointer select-none items-center gap-2">
                    <Checkbox
                      checked={formData.allowDiscountChange}
                      onCheckedChange={(checked) =>
                        setFormData({ ...formData, allowDiscountChange: checked === true })
                      }
                      className={hierarchyStyles.checkbox}
                    >
                      <CheckboxIndicator>
                        <Check className="size-3.5" aria-hidden="true" />
                      </CheckboxIndicator>
                    </Checkbox>
                    <span className="text-sm">{t('posProfilesForm.fields.allowDiscountChange')}</span>
                  </label>

                  <label className="flex min-h-[44px] xl:min-h-0 cursor-pointer select-none items-center gap-2">
                    <Checkbox
                      checked={formData.allowNegativeStock}
                      onCheckedChange={(checked) =>
                        setFormData({ ...formData, allowNegativeStock: checked === true })
                      }
                      className={hierarchyStyles.checkbox}
                    >
                      <CheckboxIndicator>
                        <Check className="size-3.5" aria-hidden="true" />
                      </CheckboxIndicator>
                    </Checkbox>
                    <span className="text-sm">{t('posProfilesForm.fields.allowNegativeStock')}</span>
                  </label>

                  <label className="flex min-h-[44px] xl:min-h-0 cursor-pointer select-none items-center gap-2">
                    <Checkbox
                      checked={formData.validateStockOnSave}
                      onCheckedChange={(checked) =>
                        setFormData({ ...formData, validateStockOnSave: checked === true })
                      }
                      className={hierarchyStyles.checkbox}
                    >
                      <CheckboxIndicator>
                        <Check className="size-3.5" aria-hidden="true" />
                      </CheckboxIndicator>
                    </Checkbox>
                    <span className="text-sm">{t('posProfilesForm.fields.validateStockOnSave')}</span>
                  </label>

                  <label className="flex min-h-[44px] xl:min-h-0 cursor-pointer select-none items-center gap-2">
                    <Checkbox
                      checked={formData.allowCreditSale}
                      onCheckedChange={(checked) =>
                        setFormData({ ...formData, allowCreditSale: checked === true })
                      }
                      className={hierarchyStyles.checkbox}
                    >
                      <CheckboxIndicator>
                        <Check className="size-3.5" aria-hidden="true" />
                      </CheckboxIndicator>
                    </Checkbox>
                    <span className="text-sm">{t('posProfilesForm.fields.allowCreditSale')}</span>
                  </label>
                </div>
              </div>
            )}

            {/* Display Tab */}
            {activeTab === 'display' && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <label className="flex min-h-[44px] xl:min-h-0 cursor-pointer select-none items-center gap-2">
                    <Checkbox
                      checked={formData.hideUnavailableItems}
                      onCheckedChange={(checked) =>
                        setFormData({ ...formData, hideUnavailableItems: checked === true })
                      }
                      className={hierarchyStyles.checkbox}
                    >
                      <CheckboxIndicator>
                        <Check className="size-3.5" aria-hidden="true" />
                      </CheckboxIndicator>
                    </Checkbox>
                    <span className="text-sm">{t('posProfilesForm.fields.hideUnavailableItems')}</span>
                  </label>

                  <label className="flex min-h-[44px] xl:min-h-0 cursor-pointer select-none items-center gap-2">
                    <Checkbox
                      checked={formData.autoAddItemToCart}
                      onCheckedChange={(checked) =>
                        setFormData({ ...formData, autoAddItemToCart: checked === true })
                      }
                      className={hierarchyStyles.checkbox}
                    >
                      <CheckboxIndicator>
                        <Check className="size-3.5" aria-hidden="true" />
                      </CheckboxIndicator>
                    </Checkbox>
                    <span className="text-sm">{t('posProfilesForm.fields.autoAddItemToCart')}</span>
                  </label>
                </div>

                <hr className="" />

                <h3 className="font-medium">{t('posProfilesForm.fields.receiptSettings')}</h3>

                <Field name="receiptPrintFormat" className={hierarchyStyles.field}>
                  <FieldLabel className={hierarchyStyles.fieldLabel}>
                    {t('posProfilesForm.fields.receiptFormat')}
                  </FieldLabel>
                  <Select
                    items={receiptFormatItems}
                    value={formData.receiptPrintFormat}
                    onValueChange={(nextValue) =>
                      setFormData({ ...formData, receiptPrintFormat: nextValue ?? '' })
                    }
                  >
                    <SelectTrigger className={hierarchyStyles.selectTrigger}>
                      <SelectValue>
                        {() => (
                          <span className="flex min-w-0 items-center gap-2">
                            <bdi dir="ltr" className="shrink-0">
                              {formData.receiptPrintFormat}
                            </bdi>
                            <span className="truncate text-pp-fg-muted">
                              ({receiptFormatType(formData.receiptPrintFormat)})
                            </span>
                          </span>
                        )}
                      </SelectValue>
                      <ChevronDown className="size-4 shrink-0 text-pp-fg-muted" aria-hidden="true" />
                    </SelectTrigger>
                    <SelectContent className={hierarchyStyles.selectContent}>
                      {receiptFormatItems.map((item) => (
                        <SelectItem
                          key={item.value}
                          value={item.value}
                          label={item.label}
                          className={hierarchyStyles.selectItem}
                        >
                          <bdi dir="ltr" className="shrink-0">{item.value}</bdi>
                          <span className="flex-1 truncate text-pp-fg-muted">
                            ({item.label})
                          </span>
                          <SelectItemIndicator className="text-pp-accent">
                            <Check className="size-4" aria-hidden="true" />
                          </SelectItemIndicator>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>

                <div className="space-y-2">
                  <ReceiptPreferenceNote restaurant={company?.businessType==='restaurant'}/>
                  <label className="flex min-h-[44px] xl:min-h-0 cursor-pointer select-none items-center gap-2">
                    <Checkbox
                      checked={formData.printReceiptOnComplete}
                      onCheckedChange={(checked) =>
                        setFormData({
                          ...formData,
                          printReceiptOnComplete: checked === true,
                          ...(!checked ? { skipPrintPreview: false } : {}),
                        })
                      }
                      className={hierarchyStyles.checkbox}
                    >
                      <CheckboxIndicator>
                        <Check className="size-3.5" aria-hidden="true" />
                      </CheckboxIndicator>
                    </Checkbox>
                    <span className="text-sm">
                      {t('posProfilesForm.fields.printReceiptOnComplete')}
                    </span>
                  </label>

                  {formData.printReceiptOnComplete && (
                    <div className="ms-6">
                      <label className="flex min-h-[44px] xl:min-h-0 cursor-pointer select-none items-center gap-2">
                        <Checkbox
                          checked={formData.skipPrintPreview}
                          onCheckedChange={(checked) =>
                            setFormData({ ...formData, skipPrintPreview: checked === true })
                          }
                          className={hierarchyStyles.checkbox}
                        >
                          <CheckboxIndicator>
                            <Check className="size-3.5" aria-hidden="true" />
                          </CheckboxIndicator>
                        </Checkbox>
                        <span className="text-sm">
                          {t('posProfilesForm.fields.skipPrintPreview')}
                        </span>
                      </label>
                      <p className="text-xs text-pp-fg-muted mt-1 ms-6">
                        {t('posProfilesForm.fields.skipPrintPreviewHint')}
                      </p>
                    </div>
                  )}

                  <label className="flex min-h-[44px] xl:min-h-0 cursor-pointer select-none items-center gap-2">
                    <Checkbox
                      checked={formData.showLogoOnReceipt}
                      onCheckedChange={(checked) =>
                        setFormData({ ...formData, showLogoOnReceipt: checked === true })
                      }
                      className={hierarchyStyles.checkbox}
                    >
                      <CheckboxIndicator>
                        <Check className="size-3.5" aria-hidden="true" />
                      </CheckboxIndicator>
                    </Checkbox>
                    <span className="text-sm">{t('posProfilesForm.fields.showLogoOnReceipt')}</span>
                  </label>
                </div>

                <Field name="receiptHeader" className={hierarchyStyles.field}>
                  <FieldLabel className={hierarchyStyles.fieldLabel}>
                    {t('posProfilesForm.fields.receiptHeader')}
                  </FieldLabel>
                  <Textarea
                    rows={2}
                    value={formData.receiptHeader}
                    placeholder={t('posProfilesForm.fields.receiptHeaderPlaceholder')}
                    onValueChange={(value) =>
                      setFormData({ ...formData, receiptHeader: value })
                    }
                    className={cn(hierarchyStyles.input, 'min-h-[44px] resize-y')}
                  />
                </Field>

                <Field name="receiptFooter" className={hierarchyStyles.field}>
                  <FieldLabel className={hierarchyStyles.fieldLabel}>
                    {t('posProfilesForm.fields.receiptFooter')}
                  </FieldLabel>
                  <Textarea
                    rows={2}
                    value={formData.receiptFooter}
                    placeholder={t('posProfilesForm.fields.receiptFooterPlaceholder')}
                    onValueChange={(value) =>
                      setFormData({ ...formData, receiptFooter: value })
                    }
                    className={cn(hierarchyStyles.input, 'min-h-[44px] resize-y')}
                  />
                </Field>
              </div>
            )}

            {/* Payment Methods Tab */}
            {activeTab === 'payments' && (
              <div className="space-y-4">
                <Field name="defaultPaymentMethod" className={hierarchyStyles.field}>
                  <FieldLabel className={hierarchyStyles.fieldLabel}>
                    {t('posProfilesForm.fields.defaultPaymentMethod')}
                  </FieldLabel>
                  <Select
                    items={paymentMethodItems}
                    value={formData.defaultPaymentMethod}
                    onValueChange={(nextValue) =>
                      setFormData({ ...formData, defaultPaymentMethod: nextValue ?? '' })
                    }
                  >
                    <SelectTrigger className={hierarchyStyles.selectTrigger}>
                      <SelectValue />
                      <ChevronDown className="size-4 shrink-0 text-pp-fg-muted" aria-hidden="true" />
                    </SelectTrigger>
                    <SelectContent className={hierarchyStyles.selectContent}>
                      {paymentMethodItems.map((item) => (
                        <SelectItem
                          key={item.value}
                          value={item.value}
                          label={item.label}
                          className={hierarchyStyles.selectItem}
                        >
                          <span className="flex-1 truncate">{item.label}</span>
                          <SelectItemIndicator className="text-pp-accent">
                            <Check className="size-4" aria-hidden="true" />
                          </SelectItemIndicator>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>

                <div className="flex items-center justify-between gap-3">
                  <h3 className="font-medium">{t('posProfilesForm.fields.enabledPaymentMethods')}</h3>
                  <Button
                    type="button"
                    data-variant="secondary"
                    pendingAnnouncement=""
                    onClick={addPaymentMethod}
                    disabled={paymentMethods.length >= PAYMENT_METHODS.length}
                    className={hierarchyStyles.secondaryButton}
                  >
                    <Plus size={16} aria-hidden="true" />
                    {t('posProfilesForm.actions.addPaymentMethod')}
                  </Button>
                </div>

                {paymentMethods.length === 0 ? (
                  <div className="text-sm text-pp-fg-muted text-center py-4 border border-dashed rounded">
                    {t('posProfilesForm.empty.paymentMethods')}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {paymentMethods.map((pm, index) => (
                      <div
                        key={index}
                        className="p-3 bg-pp-surface-2 rounded space-y-2"
                      >
                        <div className="flex items-center gap-3">
                          <GripVertical size={16} className="shrink-0 text-pp-fg-muted" aria-hidden="true" />
                          <Select
                            name={`paymentMethod-${index}`}
                            items={paymentMethodItems}
                            value={pm.paymentMethod}
                            onValueChange={(nextValue) =>
                              updatePaymentMethod(index, { paymentMethod: nextValue ?? '' })
                            }
                          >
                            <SelectTrigger
                              className={cn(hierarchyStyles.selectTrigger, 'min-w-0 flex-1')}
                              aria-label={t('posProfilesForm.fields.enabledPaymentMethods')}
                            >
                              <SelectValue />
                              <ChevronDown className="size-4 shrink-0 text-pp-fg-muted" aria-hidden="true" />
                            </SelectTrigger>
                            <SelectContent className={hierarchyStyles.selectContent}>
                              {paymentMethodItems.map((item) => (
                                <SelectItem
                                  key={item.value}
                                  value={item.value}
                                  label={item.label}
                                  disabled={paymentMethods.some(
                                    (other, otherIndex) =>
                                      otherIndex !== index && other.paymentMethod === item.value
                                  )}
                                  className={hierarchyStyles.selectItem}
                                >
                                  <span className="flex-1 truncate">{item.label}</span>
                                  <SelectItemIndicator className="text-pp-accent">
                                    <Check className="size-4" aria-hidden="true" />
                                  </SelectItemIndicator>
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <label className="flex items-center gap-1 text-xs">
                            <Checkbox
                              checked={pm.allowInReturns}
                              onCheckedChange={(checked) =>
                                updatePaymentMethod(index, { allowInReturns: checked === true })
                              }
                              className={hierarchyStyles.checkbox}
                            >
                              <CheckboxIndicator>
                                <Check className="size-3.5" aria-hidden="true" />
                              </CheckboxIndicator>
                            </Checkbox>
                            <span className="">{t('posProfilesForm.fields.allowInReturns')}</span>
                          </label>
                          <Button
                            type="button"
                            data-variant="ghost"
                            pendingAnnouncement=""
                            onClick={() => removePaymentMethod(index)}
                            disabled={paymentMethods.length === 1}
                            title={t('posProfilesForm.actions.removePaymentMethod')}
                            aria-label={t('posProfilesForm.actions.removePaymentMethod')}
                            className={hierarchyStyles.rowDangerButton}
                          >
                            <Trash2 size={16} aria-hidden="true" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Users Tab */}
            {activeTab === 'users' && (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="font-medium">
                      {t('posProfilesForm.fields.assignedUsers')}{' '}
                      <span className="text-pp-danger" aria-hidden="true">*</span>
                    </h3>
                    <p className="text-sm text-pp-fg-muted">
                      {t('posProfilesForm.fields.assignedUsersHint')}
                    </p>
                  </div>
                  <Button
                    type="button"
                    data-variant="secondary"
                    pendingAnnouncement=""
                    onClick={addUserAssignment}
                    disabled={userAssignments.length >= users.length}
                    className={hierarchyStyles.secondaryButton}
                  >
                    <Plus size={16} aria-hidden="true" />
                    {t('posProfilesForm.actions.addUser')}
                  </Button>
                </div>

                {userAssignments.length === 0 ? (
                  <div className="text-sm text-pp-warning text-center py-4 border border-dashed border-pp-warning rounded bg-pp-warning-soft">
                    {t('posProfilesForm.empty.users')}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {userAssignments.map((ua, index) => (
                      <div
                        key={index}
                        className="flex items-center gap-3 p-3 bg-pp-surface-2 rounded"
                      >
                        <Select
                          name={`userAssignment-${index}`}
                          items={userItems}
                          value={ua.userId}
                          onValueChange={(nextValue) =>
                            updateUserAssignment(index, { userId: nextValue ?? '' })
                          }
                        >
                          <SelectTrigger
                            className={cn(hierarchyStyles.selectTrigger, 'min-w-0 flex-1')}
                            aria-label={t('posProfilesForm.fields.assignedUsers')}
                          >
                            <SelectValue>
                              {(state) => {
                                const user = users.find(u => u.id === ua.userId)
                                if (state.placeholder || !user) {
                                  return (
                                    <bdi dir="ltr" className="truncate">{ua.userId}</bdi>
                                  )
                                }
                                return (
                                  <span className="flex min-w-0 items-center gap-2">
                                    <bdi className="truncate">{user.fullName}</bdi>
                                    <bdi dir="ltr" className="truncate text-pp-fg-muted">
                                      ({user.email})
                                    </bdi>
                                  </span>
                                )
                              }}
                            </SelectValue>
                            <ChevronDown className="size-4 shrink-0 text-pp-fg-muted" aria-hidden="true" />
                          </SelectTrigger>
                          <SelectContent className={hierarchyStyles.selectContent}>
                            {users.map((user) => (
                              <SelectItem
                                key={user.id}
                                value={user.id}
                                label={user.fullName}
                                disabled={userAssignments.some(
                                  (other, otherIndex) =>
                                    otherIndex !== index && other.userId === user.id
                                )}
                                className={hierarchyStyles.selectItem}
                              >
                                <bdi className="flex-1 truncate">{user.fullName}</bdi>
                                <bdi dir="ltr" className="truncate text-pp-fg-muted">
                                  ({user.email})
                                </bdi>
                                <SelectItemIndicator className="text-pp-accent">
                                  <Check className="size-4" aria-hidden="true" />
                                </SelectItemIndicator>
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <label className="flex items-center gap-1 text-xs">
                          <Checkbox
                            checked={ua.isDefault}
                            onCheckedChange={(checked) =>
                              updateUserAssignment(index, { isDefault: checked === true })
                            }
                            className={hierarchyStyles.checkbox}
                          >
                            <CheckboxIndicator>
                              <Check className="size-3.5" aria-hidden="true" />
                            </CheckboxIndicator>
                          </Checkbox>
                          <span className="">{t('posProfilesForm.fields.userDefault')}</span>
                        </label>
                        <Button
                          type="button"
                          data-variant="ghost"
                          pendingAnnouncement=""
                          onClick={() => removeUserAssignment(index)}
                          title={t('posProfilesForm.actions.removeUser')}
                          aria-label={t('posProfilesForm.actions.removeUser')}
                          className={hierarchyStyles.rowDangerButton}
                        >
                          <Trash2 size={16} aria-hidden="true" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-4 mt-4 border-t">
            <Button
              type="button"
              data-variant="secondary"
              pendingAnnouncement=""
              onClick={handleClose}
              className={hierarchyStyles.secondaryButton}
            >
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              data-variant="primary"
              pendingAnnouncement={t('common.saving')}
              disabled={saving}
              className={hierarchyStyles.primaryButton}
            >
              {saving && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
              {editProfile ? t('posProfilesForm.actions.update') : t('common.create')}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  )
}
