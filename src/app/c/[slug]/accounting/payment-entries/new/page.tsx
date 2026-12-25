'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useTranslations } from 'next-intl'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { moneyInputStep } from '@/lib/money'
import { compareMoney, hasExcessPrecision, isPositiveAmount, subMoney } from '@/lib/money'
import { moneyNumber, moneyText } from '@/lib/utils/money-values'
import { computePaymentEntryDraftAmounts } from '@/lib/accounting/payment-entry-amounts'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { resolveErrorDescriptor } from '@/lib/errors/resolve'
import { safeReturnPath } from '@/lib/navigation/safe-return-path'
import { useFormatting } from '@/hooks/useFormatting'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import {
  Home,
  ChevronRight,
  Loader2,
  X,
  ArrowDownRight,
  ArrowUpRight,
  ArrowRightLeft,
  Search,
} from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useCurrency } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { AsyncCreatableSelect, AsyncSelectOption } from '@/components/ui/async-creatable-select'

interface Account {
  id: string
  accountNumber: string
  name: string
  rootType: string
  accountType: string
  isGroup: boolean
}

interface ModeOfPayment {
  id: string
  name: string
  type: string
  defaultAccountId: string | null
}

interface AccountingSettings {
  defaultReceivableAccountId?: string | null
  defaultPayableAccountId?: string | null
  defaultCashAccountId?: string | null
  defaultBankAccountId?: string | null
}

interface OutstandingInvoice {
  referenceType: string
  referenceId: string
  referenceNumber: string
  postingDate: string
  totalAmount: number
  outstandingAmount: number
}

interface ReferenceRow {
  referenceType: string
  referenceId: string
  referenceNumber: string
  totalAmount: number
  outstandingAmount: number
  allocatedAmount: number
}

interface DeductionRow {
  accountId: string
  costCenterId: string
  amount: number
  description: string
}

const inputClass =
  'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-primary'
const selectClass =
  'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg'
const disabledSelectClass =
  'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface-2 text-pp-fg-soft cursor-not-allowed'

function NewPaymentEntryPageInner() {
  const t = useTranslations('accountingDocs')
  const { describe: describeError } = useErrorDisplay()
  const router = useRouter()
  const searchParams = useSearchParams()
  const { tenantSlug } = useCompany()
  const { currency } = useCurrency()
  // Station 2.7f: the allocations and the amount that is left are money, and
  // the formatting layer of the screen writes them.
  const formatting = useFormatting()
  const [saving, setSaving] = useState(false)
  const [accounts, setAccounts] = useState<Account[]>([])
  const [modes, setModes] = useState<ModeOfPayment[]>([])
  const [settings, setSettings] = useState<AccountingSettings | null>(null)
  const [loadingInvoices, setLoadingInvoices] = useState(false)
  const [selectedPartyOption, setSelectedPartyOption] = useState<AsyncSelectOption | null>(null)
  const [returnUrl] = useState(() => searchParams.get('returnUrl') || '')
  const prePopulated = useRef(false)

  const [form, setForm] = useState({
    paymentType: 'receive' as 'receive' | 'pay' | 'internal_transfer',
    postingDate: new Date().toISOString().split('T')[0],
    partyType: 'customer' as 'customer' | 'supplier',
    partyId: '',
    partyName: '',
    paidFromAccountId: '',
    paidToAccountId: '',
    modeOfPaymentId: '',
    paidAmount: '',
    referenceNo: '',
    referenceDate: '',
    remarks: '',
  })

  const [references, setReferences] = useState<ReferenceRow[]>([])
  const [deductions, _setDeductions] = useState<DeductionRow[]>([])

  // The stored enum code stays untouched; only its display label is translated.
  const paymentTypeLabels: Record<string, string> = {
    receive: t('paymentTypes.receive'),
    pay: t('paymentTypes.pay'),
    internal_transfer: t('paymentTypes.internal_transfer'),
  }
  const partyTypeLabels: Record<string, string> = {
    customer: t('partyTypes.customer'),
    supplier: t('partyTypes.supplier'),
  }
  const referenceTypeLabels: Record<string, string> = {
    sale: t('referenceTypes.sale'),
    purchase: t('referenceTypes.purchase'),
    journal_entry: t('referenceTypes.journal_entry'),
    payment_entry: t('referenceTypes.payment_entry'),
  }

  // Read URL query params for pre-population
  const qPaymentType = searchParams.get('paymentType') as 'receive' | 'pay' | null
  const qPartyType = searchParams.get('partyType') as 'customer' | 'supplier' | null
  const qPartyId = searchParams.get('partyId')
  const qPartyName = searchParams.get('partyName')
  const qReferenceType = searchParams.get('referenceType')
  const qReferenceId = searchParams.get('referenceId')
  const qAmount = searchParams.get('amount')

  useEffect(() => {
    Promise.all([
      fetch('/api/accounting/accounts?all=true').then((r) => r.json()),
      fetch('/api/accounting/modes-of-payment?all=true').then((r) => r.json()),
      fetch('/api/accounting/settings').then((r) => r.json()),
    ]).then(([accountsData, modesData, settingsData]) => {
      const accountList = Array.isArray(accountsData) ? accountsData : accountsData.data || []
      setAccounts(accountList)
      setModes(Array.isArray(modesData) ? modesData : modesData.data || [])

      const s = settingsData || {}
      setSettings(s)

      // Determine payment type from URL params or default
      const paymentType = qPaymentType || 'receive'
      const partyType = qPartyType || (paymentType === 'pay' ? 'supplier' : 'customer')

      // Set default accounts based on payment type
      let paidFromAccountId = ''
      let paidToAccountId = ''
      if (paymentType === 'receive') {
        paidFromAccountId = s.defaultReceivableAccountId || ''
        paidToAccountId = s.defaultBankAccountId || s.defaultCashAccountId || ''
      } else if (paymentType === 'pay') {
        paidFromAccountId = s.defaultBankAccountId || s.defaultCashAccountId || ''
        paidToAccountId = s.defaultPayableAccountId || ''
      }

      setForm((prev) => ({
        ...prev,
        paymentType,
        partyType,
        partyId: qPartyId || '',
        partyName: qPartyName || '',
        paidFromAccountId,
        paidToAccountId,
        paidAmount: qAmount || '',
      }))

      // Set party option for AsyncCreatableSelect display
      if (qPartyId && qPartyName) {
        setSelectedPartyOption({ value: qPartyId, label: qPartyName })
      }
    }).catch(() => {})
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Auto-fetch outstanding invoices when pre-populated from URL params
  useEffect(() => {
    if (prePopulated.current) return
    if (!qPartyId || !qPartyType || !settings) return

    prePopulated.current = true
    const partyType = qPartyType
    const partyId = qPartyId

    setLoadingInvoices(true)
    const params = new URLSearchParams({ partyType, partyId })
    fetch(`/api/accounting/payment-entries/outstanding-invoices?${params}`)
      .then((res) => res.ok ? res.json() : null)
      .then((data) => {
        if (!data) return
        const invoices: OutstandingInvoice[] = data.data || data
        const refs = invoices.map((inv) => ({
          referenceType: inv.referenceType,
          referenceId: inv.referenceId,
          referenceNumber: inv.referenceNumber,
          totalAmount: inv.totalAmount,
          outstandingAmount: inv.outstandingAmount,
          allocatedAmount: 0,
        }))

        // If a specific referenceId was provided, the entry is prefilled from the
        // invoice that was opened. The amount in the address may be older than the
        // money that is still owed (a payment was taken in another branch, a return
        // reduced the debt), so the received amount and the allocation of the invoice
        // move together to the fresh balance: an entry never asks for more than the
        // customer owes, and an invoice that owes nothing takes nothing.
        if (qReferenceId) {
          const target = refs.find((ref) => ref.referenceId === qReferenceId)
          const freshAmount = target ? moneyText(target.outstandingAmount, currency) : ''
          setForm((prev) => ({ ...prev, paidAmount: freshAmount }))
          setReferences(
            refs.map((ref) =>
              ref.referenceId === qReferenceId && target
                ? { ...ref, allocatedAmount: moneyNumber(target.outstandingAmount, currency) }
                : { ...ref, allocatedAmount: 0 },
            ),
          )
        } else {
          setReferences(refs)
        }
      })
      .catch(() => {})
      .finally(() => setLoadingInvoices(false))
  }, [settings, qPartyId, qPartyType, qReferenceId, currency])

  // Async search functions for party dropdown
  const searchCustomers = useCallback(async (search: string): Promise<AsyncSelectOption[]> => {
    const params = new URLSearchParams({ pageSize: '15' })
    if (search) params.set('search', search)
    const res = await fetch(`/api/customers?${params}`)
    const result = await res.json()
    const data = Array.isArray(result) ? result : result.data || []
    return data.map((c: { id: string; name: string }) => ({ value: c.id, label: c.name }))
  }, [])

  const searchSuppliers = useCallback(async (search: string): Promise<AsyncSelectOption[]> => {
    const params = new URLSearchParams()
    if (search) params.set('search', search)
    const res = await fetch(`/api/suppliers/options?${params}`)
    const result = await res.json()
    const data = Array.isArray(result) ? result : result.data || []
    return data.map((s: { id: string; name: string }) => ({ value: s.id, label: s.name }))
  }, [])

  // Get filtered accounts based on payment type and field
  function getFilteredAccounts(field: 'from' | 'to'): Account[] {
    const nonGroupAccounts = accounts.filter((a) => !a.isGroup)

    if (form.paymentType === 'receive') {
      if (field === 'from') return nonGroupAccounts.filter((a) => a.accountType === 'receivable')
      if (field === 'to') return nonGroupAccounts.filter((a) => a.accountType === 'bank' || a.accountType === 'cash')
    } else if (form.paymentType === 'pay') {
      if (field === 'from') return nonGroupAccounts.filter((a) => a.accountType === 'bank' || a.accountType === 'cash')
      if (field === 'to') return nonGroupAccounts.filter((a) => a.accountType === 'payable')
    } else {
      // Internal transfer — only bank/cash on both sides
      return nonGroupAccounts.filter((a) => a.accountType === 'bank' || a.accountType === 'cash')
    }

    return nonGroupAccounts
  }

  // Get labels based on payment type
  function getAccountLabels(): { from: string; to: string } {
    if (form.paymentType === 'receive') {
      return { from: t('newPaymentEntry.receivableAccount'), to: t('newPaymentEntry.bankCashAccount') }
    } else if (form.paymentType === 'pay') {
      return { from: t('newPaymentEntry.bankCashAccount'), to: t('newPaymentEntry.payableAccount') }
    }
    return { from: t('newPaymentEntry.fromAccount'), to: t('newPaymentEntry.toAccount') }
  }

  // Auto-set accounts when mode of payment changes
  function handleModeChange(modeId: string) {
    setForm((prev) => ({ ...prev, modeOfPaymentId: modeId }))
    const mode = modes.find((m) => m.id === modeId)
    if (mode?.defaultAccountId) {
      if (form.paymentType === 'receive') {
        setForm((prev) => ({ ...prev, modeOfPaymentId: modeId, paidToAccountId: mode.defaultAccountId! }))
      } else if (form.paymentType === 'pay') {
        setForm((prev) => ({ ...prev, modeOfPaymentId: modeId, paidFromAccountId: mode.defaultAccountId! }))
      }
    }
  }

  // Auto-set party type and default accounts based on payment type
  function handleTypeChange(type: 'receive' | 'pay' | 'internal_transfer') {
    const partyType = type === 'receive' ? 'customer' : type === 'pay' ? 'supplier' : form.partyType

    let paidFromAccountId = ''
    let paidToAccountId = ''

    if (settings) {
      if (type === 'receive') {
        paidFromAccountId = settings.defaultReceivableAccountId || ''
        paidToAccountId = settings.defaultBankAccountId || settings.defaultCashAccountId || ''
      } else if (type === 'pay') {
        paidFromAccountId = settings.defaultBankAccountId || settings.defaultCashAccountId || ''
        paidToAccountId = settings.defaultPayableAccountId || ''
      }
    }

    setForm((prev) => ({
      ...prev,
      paymentType: type,
      partyType: partyType as 'customer' | 'supplier',
      partyId: '',
      partyName: '',
      paidFromAccountId,
      paidToAccountId,
    }))
    setSelectedPartyOption(null)
    setReferences([])
  }

  // Set partyName when partyId changes
  function handlePartyChange(partyId: string, option: AsyncSelectOption | null) {
    setForm((prev) => ({ ...prev, partyId, partyName: option?.label || '' }))
    setSelectedPartyOption(option)
    setReferences([])
  }

  // Fetch outstanding invoices
  async function fetchOutstandingInvoices() {
    if (!form.partyType || !form.partyId) {
      toast.error(t('newPaymentEntry.selectPartyFirst'))
      return
    }
    setLoadingInvoices(true)
    try {
      const params = new URLSearchParams({ partyType: form.partyType, partyId: form.partyId })
      const res = await fetch(`/api/accounting/payment-entries/outstanding-invoices?${params}`)
      if (res.ok) {
        const data = await res.json()
        const invoices: OutstandingInvoice[] = data.data || data
        // Add invoices that aren't already in references
        const existingIds = new Set(references.map((r) => r.referenceId))
        const newRefs = invoices
          .filter((inv) => !existingIds.has(inv.referenceId))
          .map((inv) => ({
            referenceType: inv.referenceType,
            referenceId: inv.referenceId,
            referenceNumber: inv.referenceNumber,
            totalAmount: inv.totalAmount,
            outstandingAmount: inv.outstandingAmount,
            allocatedAmount: 0,
          }))
        setReferences([...references, ...newRefs])
      }
    } catch {
      toast.error(t('newPaymentEntry.fetchInvoicesFailed'))
    } finally {
      setLoadingInvoices(false)
    }
  }

  // Auto-allocate FIFO
  function autoAllocate() {
    // The allocation is money: the amounts are taken at the decimals of
    // the currency, and the amount that is left is taken from them.
    const amount = moneyText(form.paidAmount, currency)
    if (compareMoney(amount, '0', currency) <= 0) { toast.error(t('newPaymentEntry.enterAmountFirst')); return }

    let remaining = amount
    const updated = references.map((ref) => {
      if (compareMoney(remaining, '0', currency) <= 0) return { ...ref, allocatedAmount: 0 }
      const outstanding = moneyText(ref.outstandingAmount, currency)
      const allocate = compareMoney(remaining, outstanding, currency) < 0 ? remaining : outstanding
      remaining = subMoney(remaining, allocate, currency)
      return { ...ref, allocatedAmount: moneyNumber(allocate, currency) }
    })
    setReferences(updated)
  }

  // The totals and the amount that is left are money: they are taken by
  // the money module, at the decimals of the currency, and the amount that is
  // left is the one the route that posts the entry takes.
  // The lines that are totalled are the lines that are posted: an allocation
  // or a deduction that is no more than zero is not a line of the entry.
  const postedReferences = references.filter((ref) => isPositiveAmount(ref.allocatedAmount, currency))
  const postedDeductions = deductions.filter((d) => isPositiveAmount(d.amount, currency))
  const deductionAmounts = postedDeductions.map((d) => d.amount)
  const allocatedAmounts = postedReferences.map((ref) => ref.allocatedAmount)
  const amounts = computePaymentEntryDraftAmounts({
    paymentType: form.paymentType,
    paidAmount: form.paidAmount,
    allocatedAmounts,
    deductionAmounts,
    currency,
  })
  const totalAllocated = amounts.totalAllocated
  const unallocated = amounts.unallocated
  const unallocatedIsPositive = compareMoney(unallocated, '0', currency) > 0

  async function handleSave(andSubmit = false) {
    if (!form.paymentType || !form.postingDate || !form.paidAmount) {
      toast.error(t('newPaymentEntry.requiredFields'))
      return
    }
    if (form.paymentType !== 'internal_transfer' && !form.partyId) {
      toast.error(t('newPaymentEntry.partyRequired'))
      return
    }
    if (!form.modeOfPaymentId) {
      toast.error(t('newPaymentEntry.modeRequired'))
      return
    }
    if (hasExcessPrecision([form.paidAmount, ...allocatedAmounts, ...deductionAmounts], currency)) {
      toast.error(t('newPaymentEntry.amountPrecision'))
      return
    }

    setSaving(true)
    try {
      const body = {
        ...form,
        paidAmount: amounts.paidAmountText,
        ...(amounts.receivedAmountPayload !== undefined
          ? { receivedAmount: amounts.receivedAmountPayload }
          : {}),
        references: postedReferences,
        deductions: postedDeductions,
      }

      const res = await fetch('/api/accounting/payment-entries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

      if (res.ok) {
        const entry = await res.json()

        if (andSubmit) {
          const submitRes = await fetch(`/api/accounting/payment-entries/${entry.id}/submit`, { method: 'POST' })
          if (submitRes.ok) {
            toast.success(t('newPaymentEntry.createdAndSubmitted'))
          } else {
            const err = await submitRes.json()
            toast.error(err.code === 'SALE_NOT_PAYABLE'
              ? t('paymentEntryDetail.saleNotPayable')
              : err.error || t('newPaymentEntry.createdButSubmitFailed'))
          }
        } else {
          toast.success(t('newPaymentEntry.createdAsDraft'))
        }

        // Redirect to a safe returnUrl on submit (from sale/purchase/work order), otherwise to payment entry detail
        const detailPath = `/c/${tenantSlug}/accounting/payment-entries/${entry.id}`
        router.push(andSubmit ? safeReturnPath(returnUrl, detailPath) : detailPath)
      } else {
        const err = await res.json()
        const descriptor = resolveErrorDescriptor(err)
        toast.error(descriptor ? describeError(descriptor) : (err.error || t('newPaymentEntry.createFailed')))
      }
    } catch {
      toast.error(t('newPaymentEntry.createError'))
    } finally {
      setSaving(false)
    }
  }

  const partySearchFn = form.partyType === 'customer' ? searchCustomers : searchSuppliers
  const accountLabels = getAccountLabels()
  const fromAccounts = getFilteredAccounts('from')
  const toAccounts = getFilteredAccounts('to')
  const partyTypeLabel = partyTypeLabels[form.partyType] ?? form.partyType

  return (
    <div className="h-full flex flex-col -m-5">
      {/* Breadcrumb */}
      <div className="px-4 py-2 bg-pp-surface-2 border-b border-pp-border text-sm">
        <div className="flex items-center gap-2 text-pp-fg-muted">
          <Link href={`/c/${tenantSlug}/dashboard`} className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center hover:text-pp-primary"><Home size={14} /></Link>
          <ChevronRight className="rtl:-scale-x-100" size={14} />
          <Link href={`/c/${tenantSlug}/accounting`} className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center hover:text-pp-primary">{t('common.module')}</Link>
          <ChevronRight className="rtl:-scale-x-100" size={14} />
          <Link href={`/c/${tenantSlug}/accounting/payment-entries`} className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center hover:text-pp-primary">{t('paymentEntries.title')}</Link>
          <ChevronRight className="rtl:-scale-x-100" size={14} />
          <span className="text-pp-fg font-medium">{t('common.new')}</span>
        </div>
      </div>

      {/* Title */}
      <div className="px-4 py-3 bg-pp-surface border-b border-pp-border">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h1 className="text-xl font-semibold text-pp-fg">{t('newPaymentEntry.title')}</h1>
          <div className="flex items-center gap-2 flex-wrap">
            <button onClick={() => router.back()} className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center px-3 py-1.5 text-sm border border-pp-border text-pp-fg-soft rounded hover:bg-pp-surface-2 transition-colors">
              {t('common.cancel')}
            </button>
            <button onClick={() => handleSave(false)} disabled={saving} className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm border border-pp-info text-pp-info rounded hover:bg-pp-info-soft transition-colors disabled:opacity-50">
              {saving && <Loader2 size={14} className="animate-spin" />}
              {t('newPaymentEntry.saveAsDraft')}
            </button>
            <button onClick={() => handleSave(true)} disabled={saving} className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover transition-colors disabled:opacity-50">
              {saving && <Loader2 size={14} className="animate-spin" />}
              {t('newPaymentEntry.saveAndSubmit')}
            </button>
          </div>
        </div>
      </div>

      {/* Form */}
      <div className="flex-1 overflow-y-auto bg-pp-surface-2 p-4">
        <div className="max-w-4xl mx-auto space-y-6">
          {/* Payment Type Selection */}
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <label className="block text-sm font-medium text-pp-fg-soft mb-3">{t('newPaymentEntry.paymentTypeLabel')}</label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {([
                { value: 'receive', label: paymentTypeLabels.receive, icon: ArrowDownRight, selected: 'border-pp-success bg-pp-success-soft text-pp-success' },
                { value: 'pay', label: paymentTypeLabels.pay, icon: ArrowUpRight, selected: 'border-pp-danger bg-pp-danger-soft text-pp-danger' },
                { value: 'internal_transfer', label: paymentTypeLabels.internal_transfer, icon: ArrowRightLeft, selected: 'border-pp-info bg-pp-info-soft text-pp-info' },
              ] as const).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => handleTypeChange(opt.value)}
                  className={`min-h-[44px] xl:min-h-0 flex items-center gap-2 px-4 py-3 rounded border-2 text-sm font-medium transition-all ${
                    form.paymentType === opt.value
                      ? opt.selected
                      : 'border-pp-border text-pp-fg-soft hover:border-pp-border-strong'
                  }`}
                >
                  <opt.icon size={18} />
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Party & Account Details */}
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('newPaymentEntry.postingDateLabel')}</label>
                <input type="date" value={form.postingDate} onChange={(e) => setForm({ ...form, postingDate: e.target.value })} className={inputClass} />
              </div>
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('newPaymentEntry.modeOfPaymentLabel')}</label>
                <select value={form.modeOfPaymentId} onChange={(e) => handleModeChange(e.target.value)} className={selectClass}>
                  <option value="">{t('newPaymentEntry.selectMode')}</option>
                  {modes.map((m) => (<option key={m.id} value={m.id}>{m.name}</option>))}
                </select>
              </div>

              {form.paymentType !== 'internal_transfer' && (
                <>
                  <div>
                    <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('newPaymentEntry.partyTypeLabel')}</label>
                    <select
                      value={form.partyType}
                      disabled
                      className={disabledSelectClass}
                    >
                      <option value="customer">{t('partyTypes.customer')}</option>
                      <option value="supplier">{t('partyTypes.supplier')}</option>
                    </select>
                    <p className="text-xs text-pp-fg-muted mt-1">
                      {t('newPaymentEntry.autoSetHint')}
                    </p>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                      {partyTypeLabel} *
                    </label>
                    <AsyncCreatableSelect
                      key={form.partyType}
                      fetchOptions={partySearchFn}
                      cacheKey={`payment-entry-party-${form.partyType}`}
                      value={form.partyId}
                      onChange={handlePartyChange}
                      placeholder={t('paymentReconciliation.searchParty', { partyType: partyTypeLabel })}
                      selectedOption={selectedPartyOption}
                    />
                  </div>
                </>
              )}

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {accountLabels.from} *
                </label>
                <select value={form.paidFromAccountId} onChange={(e) => setForm({ ...form, paidFromAccountId: e.target.value })} className={selectClass}>
                  <option value="">{t('newPaymentEntry.selectAccount')}</option>
                  {fromAccounts.map((a) => (
                    <option key={a.id} value={a.id}>{a.accountNumber} - {a.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {accountLabels.to} *
                </label>
                <select value={form.paidToAccountId} onChange={(e) => setForm({ ...form, paidToAccountId: e.target.value })} className={selectClass}>
                  <option value="">{t('newPaymentEntry.selectAccount')}</option>
                  {toAccounts.map((a) => (
                    <option key={a.id} value={a.id}>{a.accountNumber} - {a.name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('newPaymentEntry.paidAmountLabel')}</label>
                <input type="number" step={moneyInputStep(currency)} min="0" value={form.paidAmount} onChange={(e) => setForm({ ...form, paidAmount: e.target.value })} className={inputClass} placeholder={moneyText(0, currency)} />
              </div>
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('newPaymentEntry.referenceNoLabel')}</label>
                <input type="text" value={form.referenceNo} onChange={(e) => setForm({ ...form, referenceNo: e.target.value })} className={inputClass} placeholder={t('newPaymentEntry.referencePlaceholder')} />
              </div>
            </div>
          </div>

          {/* Invoice References */}
          {form.paymentType !== 'internal_transfer' && (
            <div className="bg-pp-surface rounded border border-pp-border p-4">
              <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
                <h3 className="text-sm font-medium text-pp-fg-soft">{t('newPaymentEntry.invoiceReferences')}</h3>
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={autoAllocate}
                    disabled={references.length === 0}
                    className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center px-2 py-1 text-xs text-pp-info hover:bg-pp-info-soft rounded transition-colors disabled:opacity-50"
                  >
                    {t('newPaymentEntry.autoAllocate')}
                  </button>
                  <button
                    type="button"
                    onClick={fetchOutstandingInvoices}
                    disabled={loadingInvoices || !form.partyId}
                    className="min-h-[44px] xl:min-h-0 flex items-center gap-1 px-2 py-1 text-xs bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 transition-colors"
                  >
                    {loadingInvoices ? <Loader2 size={12} className="animate-spin" /> : <Search size={12} />}
                    {t('newPaymentEntry.getOutstanding')}
                  </button>
                </div>
              </div>

              {references.length > 0 ? (
                <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
                  <table className="w-full">
                    <thead className="bg-pp-surface-2 table-sticky-header">
                      <tr>
                        <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('newPaymentEntry.typeColumn')}</th>
                        <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('newPaymentEntry.invoiceNoColumn')}</th>
                        <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('newPaymentEntry.totalColumn')}</th>
                        <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">{t('newPaymentEntry.outstandingColumn')}</th>
                        <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm w-32">{t('newPaymentEntry.allocatedColumn')}</th>
                        <th scope="col" className="px-3 py-2.5 w-8" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-pp-border">
                      {references.map((ref, index) => (
                        <tr key={ref.referenceId} className="bg-pp-surface">
                          <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft whitespace-nowrap">
                            {referenceTypeLabels[ref.referenceType] ?? ref.referenceType}
                          </td>
                          <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm font-medium text-pp-fg whitespace-nowrap">
                            <bdi dir="ltr">{ref.referenceNumber}</bdi>
                          </td>
                          <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end text-pp-fg-soft whitespace-nowrap">{formatting.formatMoney(ref.totalAmount, { symbol: true })}</td>
                          <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end text-pp-fg-soft whitespace-nowrap">{formatting.formatMoney(ref.outstandingAmount, { symbol: true })}</td>
                          <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                            <input
                              type="number"
                              step={moneyInputStep(currency)}
                              min="0"
                              max={ref.outstandingAmount}
                              value={ref.allocatedAmount || ''}
                              onChange={(e) => {
                                const updated = [...references]
                                updated[index] = { ...updated[index], allocatedAmount: parseFloat(e.target.value) || 0 }
                                setReferences(updated)
                              }}
                              className="w-full border border-pp-border-strong rounded px-2 py-1 text-sm text-end bg-pp-surface text-pp-fg"
                            />
                          </td>
                          <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                            <button
                              type="button"
                              onClick={() => setReferences(references.filter((_, i) => i !== index))}
                              aria-label={t('common.delete')}
                              className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-danger hover:bg-pp-danger-soft rounded"
                            >
                              <X size={14} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="text-center py-6 text-sm text-pp-fg-muted">
                  {t('newPaymentEntry.emptyHint')}
                </div>
              )}

              {/* Summary */}
              <div className="mt-3 flex items-center justify-end gap-6 flex-wrap text-sm">
                <div className="text-pp-fg-muted">
                  {t('newPaymentEntry.allocatedLabel')} <span className="font-medium text-pp-fg">{formatting.formatMoney(totalAllocated, { symbol: true })}</span>
                </div>
                <div className="text-pp-fg-muted">
                  {t('newPaymentEntry.unallocatedLabel')} <span className={`font-medium ${unallocatedIsPositive ? 'text-pp-warning' : 'text-pp-fg'}`}>{formatting.formatMoney(unallocatedIsPositive ? unallocated : '0', { symbol: true })}</span>
                </div>
              </div>
            </div>
          )}

          {/* Remarks */}
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <label className="block text-sm font-medium text-pp-fg-soft mb-1">{t('common.remarks')}</label>
            <textarea value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} className={inputClass} rows={2} placeholder={t('newPaymentEntry.optionalNotes')} />
          </div>
        </div>
      </div>
    </div>
  )
}

export default function NewPaymentEntryPage() {
  return (
    <CompanyScopeGuard>
      <NewPaymentEntryPageInner />
    </CompanyScopeGuard>
  )
}
