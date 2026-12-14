'use client'

import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { getCurrencySymbol } from '@/lib/money/currencies'
import { useState, useEffect, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { moneyInputStep, mulMoney, percentOf, subMoney, sumMoney } from '@/lib/money'
import { displayMoney, moneyNumber, moneyText, toAmountText } from '@/lib/utils/money-values'
import { Modal } from '@/components/ui/modal'
import { FormInput, FormTextarea, FormLabel } from '@/components/ui/form-elements'
import { AlertModal } from '@/components/ui/alert-modal'
import { toast } from '@/components/ui/toast'
import { Trash2, Search, User, Package, Calendar } from 'lucide-react'
import { useDebouncedValue } from '@/hooks'
import { useCurrency } from '@/hooks/useCurrency'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { formatItemLabel } from '@/lib/utils/item-display'
import { Button } from '@ui-sdk/react/button'
import { CustomerFormModal } from './CustomerFormModal'

/**
 * The smallest deposit of a layaway, as a share of its total.
 *
 * It is the same share the route of the layaways (`src/app/api/layaways`
 * /route.ts`) takes, so the screen and the route ask for the same money.
 */
const MIN_DEPOSIT_PERCENTAGE = 0.1

interface Customer {
  id: string
  name: string
  phone: string | null
  email: string | null
}

interface Item {
  id: string
  name: string
  sku: string | null
  barcode?: string | null
  oemPartNumber?: string | null
  pluCode?: string | null
  sellingPrice: string
  currentStock: string
  availableStock: string
}

interface CartItem {
  itemId: string
  name: string
  sku: string | null
  barcode?: string | null
  oemPartNumber?: string | null
  pluCode?: string | null
  quantity: number
  unitPrice: number
  availableStock: number
}

interface CreateLayawayModalProps {
  isOpen: boolean
  onClose: () => void
  onCreated: () => void
  initialCustomerId?: string
}

export function CreateLayawayModal({
  isOpen,
  onClose,
  onCreated,
  initialCustomerId,
}: CreateLayawayModalProps) {
  const t = useTranslations('sales')
  const company = useCompanyOptional()
  const { currency: currencyCode } = useCurrency()
  const moneyLocale = useMoneyLocale()
  const businessType = company?.businessType || null

  const [saving, setSaving] = useState(false)
  const [step, setStep] = useState<'customer' | 'items' | 'payment'>('customer')
  const [alertModal, setAlertModal] = useState<{
    open: boolean
    title: string
    message: string
    variant: 'error' | 'success' | 'warning' | 'info'
  }>({ open: false, title: '', message: '', variant: 'info' })

  // Customer selection
  const [customerSearch, setCustomerSearch] = useState('')
  const [customers, setCustomers] = useState<Customer[]>([])
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null)
  const [loadingCustomers, setLoadingCustomers] = useState(false)
  const debouncedCustomerSearch = useDebouncedValue(customerSearch, 300)

  // Item selection
  const [itemSearch, setItemSearch] = useState('')
  const [items, setItems] = useState<Item[]>([])
  const [loadingItems, setLoadingItems] = useState(false)
  const debouncedItemSearch = useDebouncedValue(itemSearch, 300)

  // Cart
  const [cart, setCart] = useState<CartItem[]>([])

  // The customer that does not exist yet: the wizard opens the modal of the
  // customers of the app, and takes the customer it creates.
  const [showCustomerModal, setShowCustomerModal] = useState(false)

  // Payment details
  const [depositAmount, setDepositAmount] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [notes, setNotes] = useState('')

  // Calculate totals.
  //
  // Station 2.7d: the lines of the cart and the deposit are money of the
  // shared money module, the same functions the route of the layaways uses:
  // the price of the line times its quantity, rounded once at the decimals of
  // the currency, and a tenth of the total as the smallest deposit.
  const lineTotals = cart.map((item) =>
    mulMoney(toAmountText(item.unitPrice), String(item.quantity), currencyCode),
  )
  const subtotal = moneyNumber(sumMoney(lineTotals, currencyCode), currencyCode)
  const total = subtotal
  const minDeposit = moneyNumber(
    mulMoney(toAmountText(total), MIN_DEPOSIT_PERCENTAGE, currencyCode),
    currencyCode,
  )

  // Search customers
  const searchCustomers = useCallback(async (search: string) => {
    if (!search || search.length < 2) {
      setCustomers([])
      return
    }
    setLoadingCustomers(true)
    try {
      const res = await fetch(`/api/customers?search=${encodeURIComponent(search)}&pageSize=10`)
      if (res.ok) {
        const data = await res.json()
        setCustomers(data.data || data)
      }
    } catch (error) {
      console.error('Error searching customers:', error)
    } finally {
      setLoadingCustomers(false)
    }
  }, [])

  // Search items
  const searchItems = useCallback(async (search: string) => {
    if (!search || search.length < 2) {
      setItems([])
      return
    }
    setLoadingItems(true)
    try {
      const res = await fetch(`/api/items?search=${encodeURIComponent(search)}&pageSize=10`)
      if (res.ok) {
        const data = await res.json()
        setItems(data.data || data)
      }
    } catch (error) {
      console.error('Error searching items:', error)
    } finally {
      setLoadingItems(false)
    }
  }, [])

  // Effect for customer search
  useEffect(() => {
    searchCustomers(debouncedCustomerSearch)
  }, [debouncedCustomerSearch, searchCustomers])

  // Effect for item search
  useEffect(() => {
    searchItems(debouncedItemSearch)
  }, [debouncedItemSearch, searchItems])

  // Load initial customer if provided
  useEffect(() => {
    if (isOpen && initialCustomerId) {
      fetch(`/api/customers/${initialCustomerId}`)
        .then(res => res.ok ? res.json() : null)
        .then(data => {
          if (data) {
            setSelectedCustomer(data)
            setStep('items')
          }
        })
        .catch(console.error)
    }
  }, [isOpen, initialCustomerId])

  // Reset form when modal closes
  useEffect(() => {
    if (!isOpen) {
      setStep('customer')
      setCustomerSearch('')
      setCustomers([])
      setSelectedCustomer(null)
      setItemSearch('')
      setItems([])
      setCart([])
      setDepositAmount('')
      setDueDate('')
      setNotes('')
    }
  }, [isOpen])

  function selectCustomer(customer: Customer) {
    setSelectedCustomer(customer)
    setCustomerSearch('')
    setCustomers([])
    setStep('items')
  }

  function addToCart(item: Item) {
    const existingIndex = cart.findIndex(c => c.itemId === item.id)

    if (existingIndex >= 0) {
      // Update quantity if already in cart
      setCart(prev => prev.map((c, i) =>
        i === existingIndex
          ? { ...c, quantity: c.quantity + 1 }
          : c
      ))
    } else {
      // Add new item to cart
      setCart(prev => [...prev, {
        itemId: item.id,
        name: item.name,
        sku: item.sku,
        barcode: item.barcode,
        oemPartNumber: item.oemPartNumber,
        pluCode: item.pluCode,
        quantity: 1,
        unitPrice: parseFloat(item.sellingPrice),
        availableStock: parseFloat(item.availableStock || item.currentStock),
      }])
    }

    setItemSearch('')
    setItems([])
  }

  function updateCartQuantity(index: number, quantity: number) {
    if (quantity <= 0) {
      removeFromCart(index)
      return
    }
    setCart(prev => prev.map((item, i) =>
      i === index ? { ...item, quantity } : item
    ))
  }

  function updateCartPrice(index: number, price: number) {
    if (price < 0) return
    setCart(prev => prev.map((item, i) =>
      i === index ? { ...item, unitPrice: price } : item
    ))
  }

  function removeFromCart(index: number) {
    setCart(prev => prev.filter((_, i) => i !== index))
  }

  async function handleSubmit() {
    if (!selectedCustomer) {
      setAlertModal({
        open: true,
        title: t('layawayModal.customerRequired'),
        message: t('layawayModal.customerRequiredMessage'),
        variant: 'warning',
      })
      return
    }

    if (cart.length === 0) {
      setAlertModal({
        open: true,
        title: t('layawayModal.itemsRequired'),
        message: t('layawayModal.itemsRequiredMessage'),
        variant: 'warning',
      })
      return
    }

    const deposit = parseFloat(depositAmount)
    if (isNaN(deposit) || deposit < minDeposit) {
      setAlertModal({
        open: true,
        title: t('layawayModal.invalidDeposit'),
        message: t('layawayModal.minDepositMessage', { currency: getCurrencySymbol(currencyCode, moneyLocale), amount: displayMoney(minDeposit, currencyCode) }),
        variant: 'warning',
      })
      return
    }

    if (deposit > total) {
      setAlertModal({
        open: true,
        title: t('layawayModal.invalidDeposit'),
        message: t('layawayModal.depositExceedsTotal'),
        variant: 'warning',
      })
      return
    }

    setSaving(true)
    try {
      const res = await fetch('/api/layaways', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerId: selectedCustomer.id,
          items: cart.map(item => ({
            itemId: item.itemId,
            itemName: item.name,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
          })),
          depositAmount: deposit,
          dueDate: dueDate || null,
          notes: notes || null,
        }),
      })

      if (res.ok) {
        const data = await res.json()
        toast.success(t('layawayModal.createdToast', { layawayNo: data.layawayNo }))
        onCreated()
      } else {
        const error = await res.json()
        setAlertModal({
          open: true,
          title: t('layawayModal.error'),
          message: error.error || t('layawayModal.failedToCreate'),
          variant: 'error',
        })
      }
    } catch (error) {
      console.error('Error creating layaway:', error)
      setAlertModal({
        open: true,
        title: t('layawayModal.error'),
        message: t('layawayModal.createError'),
        variant: 'error',
      })
    } finally {
      setSaving(false)
    }
  }

  function renderStepIndicator() {
    const steps = [
      { key: 'customer', label: t('layawayModal.stepCustomer'), icon: User },
      { key: 'items', label: t('layawayModal.stepItems'), icon: Package },
      { key: 'payment', label: t('layawayModal.stepPayment'), icon: Calendar },
    ]

    return (
      <div className="flex items-center justify-center gap-2 mb-6">
        {steps.map((s, index) => {
          const Icon = s.icon
          const isActive = s.key === step
          const isPast = steps.findIndex(x => x.key === step) > index

          return (
            <div key={s.key} className="flex items-center">
              {index > 0 && (
                <div className={`w-8 h-0.5 ${isPast ? 'bg-pp-info' : 'bg-pp-surface-3'}`} />
              )}
              <div
                className={`flex items-center gap-1 px-3 py-1 rounded-full text-sm ${ isActive ? 'bg-pp-info-soft text-pp-info font-medium' : isPast ? 'bg-pp-success-soft text-pp-success' : 'bg-pp-surface-2 text-pp-fg-muted' }`}
              >
                <Icon size={16} />
                {s.label}
              </div>
            </div>
          )
        })}
      </div>
    )
  }

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        title={t('layawayModal.title')}
        size="lg"
      >
        {renderStepIndicator()}

        {/* Step 1: Customer Selection */}
        {step === 'customer' && (
          <div className="space-y-4">
            {selectedCustomer ? (
              <div className="bg-pp-info-soft border border-pp-info rounded-pp-sm p-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 bg-pp-info-soft rounded-full flex items-center justify-center">
                      <User size={20} className="text-pp-primary" />
                    </div>
                    <div>
                      <p className="font-medium text-pp-fg">{selectedCustomer.name}</p>
                      {selectedCustomer.phone && (
                        <p className="text-sm text-pp-fg-muted">{selectedCustomer.phone}</p>
                      )}
                    </div>
                  </div>
                  <button
                    onClick={() => setSelectedCustomer(null)}
                    className="text-sm text-pp-primary hover:underline"
                  >
                    {t('layawayModal.change')}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="relative">
                  <Search className="absolute start-3 top-1/2 transform -translate-y-1/2 text-pp-fg-muted" size={20} />
                  <input
                    type="text"
                    value={customerSearch}
                    onChange={(e) => setCustomerSearch(e.target.value)}
                    className="w-full ps-10 pe-4 py-2 border border-pp-border rounded-pp-sm focus:outline-none focus:ring-2 focus:ring-pp-ring bg-pp-surface-2 text-pp-fg"
                    placeholder={t('layawayModal.searchCustomersPlaceholder')}
                  />
                </div>

                <Button
                  type="button"
                  onClick={() => setShowCustomerModal(true)}
                  className="w-full min-h-[44px] px-4 py-2 border border-pp-border rounded-pp-sm text-pp-primary hover:bg-pp-surface-2"
                >
                  {t('layawayModal.newCustomer')}
                </Button>

                {loadingCustomers && (
                  <div className="text-center py-4 text-pp-fg-muted">{t('layawayModal.searching')}</div>
                )}

                {customers.length > 0 && (
                  <div className="border border-pp-border rounded-pp-sm divide-y divide-pp-border max-h-60 overflow-y-auto">
                    {customers.map((customer) => (
                      <button
                        key={customer.id}
                        onClick={() => selectCustomer(customer)}
                        className="w-full px-4 py-3 text-start hover:bg-pp-surface-2"
                      >
                        <p className="font-medium text-pp-fg">{customer.name}</p>
                        {customer.phone && (
                          <p className="text-sm text-pp-fg-muted">{customer.phone}</p>
                        )}
                      </button>
                    ))}
                  </div>
                )}

                {customerSearch.length >= 2 && !loadingCustomers && customers.length === 0 && (
                  <div className="text-center py-4 text-pp-fg-muted">
                    {t('layawayModal.noCustomers')}
                  </div>
                )}
              </>
            )}

            <div className="flex justify-end pt-4">
              <button
                onClick={() => setStep('items')}
                disabled={!selectedCustomer}
                className="px-4 py-2 bg-pp-primary text-pp-primary-fg rounded-pp-sm hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {t('layawayModal.nextAddItems')}
              </button>
            </div>
          </div>
        )}

        {/* Step 2: Item Selection */}
        {step === 'items' && (
          <div className="space-y-4">
            {/* Item Search */}
            <div className="relative">
              <Search className="absolute start-3 top-1/2 transform -translate-y-1/2 text-pp-fg-muted" size={20} />
              <input
                type="text"
                value={itemSearch}
                onChange={(e) => setItemSearch(e.target.value)}
                className="w-full ps-10 pe-4 py-2 border border-pp-border rounded-pp-sm focus:outline-none focus:ring-2 focus:ring-pp-ring bg-pp-surface-2 text-pp-fg"
                placeholder={t('layawayModal.searchItemsPlaceholder')}
              />
            </div>

            {loadingItems && (
              <div className="text-center py-2 text-pp-fg-muted text-sm">{t('layawayModal.searching')}</div>
            )}

            {items.length > 0 && (
              <div className="border border-pp-border rounded-pp-sm divide-y divide-pp-border max-h-40 overflow-y-auto">
                {items.map((item) => (
                  <button
                    key={item.id}
                    onClick={() => addToCart(item)}
                    className="w-full px-4 py-2 text-start hover:bg-pp-surface-2 flex justify-between items-center"
                  >
                    <div>
                      <p className="font-medium text-pp-fg">{formatItemLabel(item, businessType)}</p>
                    </div>
                    <div className="text-end">
                      <p className="font-medium text-pp-fg">
                        {displayMoney(parseFloat(item.sellingPrice), currencyCode, { symbol: true, locale: moneyLocale })}
                      </p>
                      <p className="text-xs text-pp-fg-muted">
                        {t('layawayModal.stock', { count: parseFloat(item.availableStock || item.currentStock).toFixed(0) })}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {/* Cart */}
            <div className="border border-pp-border rounded-pp-sm">
              <div className="px-4 py-2 bg-pp-surface-2 border-b border-pp-border">
                <h3 className="font-medium text-pp-fg">{t('layawayModal.cartTitle', { count: cart.length, countText: String(cart.length) })}</h3>
              </div>
              {cart.length === 0 ? (
                <div className="p-4 text-center text-pp-fg-muted">
                  {t('layawayModal.emptyCart')}
                </div>
              ) : (
                <div className="divide-y divide-pp-border max-h-48 overflow-y-auto">
                  {cart.map((item, index) => (
                    <div key={index} className="px-4 py-2 flex items-center gap-4">
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-pp-fg truncate">{formatItemLabel(item, businessType)}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min="1"
                          value={item.quantity}
                          onChange={(e) => updateCartQuantity(index, parseInt(e.target.value) || 1)}
                          className="w-16 px-2 py-1 text-center border border-pp-border rounded-pp-sm focus:outline-none focus:ring-1 focus:ring-pp-ring bg-pp-surface-2 text-pp-fg"
                        />
                        <span className="text-pp-fg-muted">x</span>
                        <input
                          type="number"
                          step={moneyInputStep(currencyCode)}
                          value={item.unitPrice}
                          onChange={(e) => updateCartPrice(index, parseFloat(e.target.value) || 0)}
                          className="w-24 px-2 py-1 text-end border border-pp-border rounded-pp-sm focus:outline-none focus:ring-1 focus:ring-pp-ring bg-pp-surface-2 text-pp-fg"
                        />
                      </div>
                      <div className="w-24 text-end font-medium text-pp-fg">
                        {displayMoney(mulMoney(toAmountText(item.unitPrice), String(item.quantity), currencyCode), currencyCode, { symbol: true, locale: moneyLocale })}
                      </div>
                      <button
                        onClick={() => removeFromCart(index)}
                        className="p-1 text-pp-danger hover:bg-pp-danger-soft rounded-pp-sm"
                        aria-label={t('layawayModal.removeItem')}
                      >
                        <Trash2 size={18} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {cart.length > 0 && (
                <div className="px-4 py-3 bg-pp-surface-2 border-t border-pp-border">
                  <div className="flex justify-between font-medium text-lg">
                    <span className="text-pp-fg">{t('layawayModal.totalLabel')}</span>
                    <span className="text-pp-fg">{displayMoney(total, currencyCode, { symbol: true, locale: moneyLocale })}</span>
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-between pt-4">
              <button
                onClick={() => setStep('customer')}
                className="px-4 py-2 border border-pp-border rounded-pp-sm hover:bg-pp-surface-2 text-pp-fg"
              >
                {t('layawayModal.back')}
              </button>
              <button
                onClick={() => setStep('payment')}
                disabled={cart.length === 0}
                className="px-4 py-2 bg-pp-primary text-pp-primary-fg rounded-pp-sm hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {t('layawayModal.nextPayment')}
              </button>
            </div>
          </div>
        )}

        {/* Step 3: Payment Details */}
        {step === 'payment' && (
          <div className="space-y-4">
            {/* Summary */}
            <div className="bg-pp-surface-2 rounded-pp-sm p-4">
              <div className="flex justify-between text-sm mb-2">
                <span className="text-pp-fg-muted">{t('layawayModal.customerLabel')}</span>
                <span className="font-medium text-pp-fg">{selectedCustomer?.name}</span>
              </div>
              <div className="flex justify-between text-sm mb-2">
                <span className="text-pp-fg-muted">{t('layawayModal.itemsLabel')}</span>
                <span className="font-medium text-pp-fg">{cart.length}</span>
              </div>
              <div className="flex justify-between text-lg font-bold border-t border-pp-border pt-2 mt-2">
                <span className="text-pp-fg">{t('layawayModal.totalLabel')}</span>
                <span className="text-pp-fg">{displayMoney(total, currencyCode, { symbol: true, locale: moneyLocale })}</span>
              </div>
            </div>

            {/* Deposit */}
            <div>
              <FormLabel required>{t('layawayModal.initialDeposit')}</FormLabel>
              <FormInput
                type="number"
                step={moneyInputStep(currencyCode)}
                value={depositAmount}
                onChange={(e) => setDepositAmount(e.target.value)}
                placeholder={t('layawayModal.minDepositPlaceholder', { currency: getCurrencySymbol(currencyCode, moneyLocale), amount: displayMoney(minDeposit, currencyCode) })}
              />
              <div className="flex gap-2 mt-2">
                <button
                  type="button"
                  onClick={() => setDepositAmount(moneyText(minDeposit, currencyCode))}
                  className="px-3 py-1 text-sm bg-pp-surface-2 rounded-pp-sm hover:bg-pp-surface-3"
                >
                  10%
                </button>
                <button
                  type="button"
                  onClick={() => setDepositAmount(moneyText(percentOf(toAmountText(total), '25', currencyCode), currencyCode))}
                  className="px-3 py-1 text-sm bg-pp-surface-2 rounded-pp-sm hover:bg-pp-surface-3"
                >
                  25%
                </button>
                <button
                  type="button"
                  onClick={() => setDepositAmount(moneyText(percentOf(toAmountText(total), '50', currencyCode), currencyCode))}
                  className="px-3 py-1 text-sm bg-pp-surface-2 rounded-pp-sm hover:bg-pp-surface-3"
                >
                  50%
                </button>
              </div>
            </div>

            {/* Due Date */}
            <div>
              <FormLabel>{t('layawayModal.dueDateOptional')}</FormLabel>
              <FormInput
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                min={new Date().toISOString().split('T')[0]}
              />
            </div>

            {/* Notes */}
            <div>
              <FormLabel>{t('layawayModal.notesOptional')}</FormLabel>
              <FormTextarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={t('layawayModal.notesPlaceholder')}
                rows={3}
              />
            </div>

            {/* Balance Preview */}
            {depositAmount && parseFloat(depositAmount) >= minDeposit && (
              <div className="bg-pp-info-soft border border-pp-info rounded-pp-sm p-3">
                <div className="flex justify-between text-sm">
                  <span className="text-pp-fg-soft">{t('layawayModal.depositLabel')}</span>
                  <span className="font-medium text-pp-success">{displayMoney(parseFloat(depositAmount), currencyCode, { symbol: true, locale: moneyLocale })}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-pp-fg-soft">{t('layawayModal.remainingBalanceLabel')}</span>
                  <span className="font-medium text-pp-warning">
                    {displayMoney(subMoney(toAmountText(total), toAmountText(depositAmount), currencyCode), currencyCode, { symbol: true, locale: moneyLocale })}
                  </span>
                </div>
              </div>
            )}

            <div className="flex justify-between pt-4">
              <button
                onClick={() => setStep('items')}
                className="px-4 py-2 border border-pp-border rounded-pp-sm hover:bg-pp-surface-2 text-pp-fg"
              >
                {t('layawayModal.back')}
              </button>
              <button
                onClick={handleSubmit}
                disabled={saving || !depositAmount || parseFloat(depositAmount) < minDeposit}
                className="px-4 py-2 bg-pp-success text-pp-primary-fg rounded-pp-sm hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {saving ? t('layawayModal.creating') : t('layawayModal.createLayaway')}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* The customer that does not exist yet: the modal of the customers
          of the app, with the same props it has everywhere else. The customer
          it creates is the customer of the layaway. */}
      <CustomerFormModal
        isOpen={showCustomerModal}
        onClose={() => setShowCustomerModal(false)}
        onSaved={(customer) => {
          setShowCustomerModal(false)
          selectCustomer({
            id: customer.id,
            name: customer.name,
            phone: customer.phone,
            email: customer.email,
          })
        }}
      />

      <AlertModal
        isOpen={alertModal.open}
        onClose={() => setAlertModal(prev => ({ ...prev, open: false }))}
        title={alertModal.title}
        message={alertModal.message}
        variant={alertModal.variant}
      />
    </>
  )
}
