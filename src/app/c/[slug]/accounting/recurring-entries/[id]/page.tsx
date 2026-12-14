'use client'

import { useState, useCallback, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { moneyInputStep } from '@/lib/money'
import { absMoney, balanceDifference, compareMoney, isBalancedAmounts, isZeroMoney, sumAmounts } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { useFormatting } from '@/hooks/useFormatting'
import { useRouter, useParams } from 'next/navigation'
import Link from 'next/link'
import {
  Home,
  ChevronRight,
  Edit2,
  Trash2,
  ArrowLeft,
  Play,
  Power,
  Save,
  X,
  Plus,
  RefreshCw,
} from 'lucide-react'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useRealtimeDocument, useDateFormat, useCurrency } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { DetailPageActions, type ActionConfig } from '@/components/ui/detail-page-actions'
import { DocumentCommentsAndActivity } from '@/components/ui/document-comments'
import { AsyncCreatableSelect, AsyncSelectOption } from '@/components/ui/async-creatable-select'

interface TemplateItem {
  accountId: string
  debit: number
  credit: number
  partyType: string | null
  partyId: string | null
  costCenterId: string | null
  remarks: string | null
}

interface RecurringTemplate {
  id: string
  name: string
  isActive: boolean
  entryType: string
  remarks: string | null
  recurrencePattern: string
  startDate: string
  endDate: string | null
  nextRunDate: string | null
  items: TemplateItem[]
  lastGeneratedAt: string | null
  createdAt: string
  updatedAt: string
}

interface Account {
  id: string
  accountNumber: string
  name: string
  accountType: string
  isGroup: boolean
}

interface CostCenter {
  id: string
  name: string
  isGroup: boolean
}

interface EditLineItem {
  id: string
  accountId: string
  debit: string
  credit: string
  partyType: string
  partyId: string
  costCenterId: string
  remarks: string
}

let editLineCounter = 0
function newEditLine(): EditLineItem {
  editLineCounter++
  return {
    id: `edit-line-${editLineCounter}-${Date.now()}`,
    accountId: '',
    debit: '',
    credit: '',
    partyType: '',
    partyId: '',
    costCenterId: '',
    remarks: '',
  }
}

function RecurringEntryDetailPageInner() {
  const t = useTranslations('accountingDocs')
  const { tenantSlug } = useCompany()
  const { fDate, fDateTime } = useDateFormat()
  const { currency } = useCurrency()
  // Station 2.7f: the totals and the balance of the lines are money, and the
  // formatting layer of the screen writes them.
  const formatting = useFormatting()
  const router = useRouter()
  const params = useParams()
  const id = params.id as string

  const [template, setTemplate] = useState<RecurringTemplate | null>(null)
  const [loading, setLoading] = useState(true)
  const [generating, setGenerating] = useState(false)
  const [toggling, setToggling] = useState(false)

  // Edit mode state
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editName, setEditName] = useState('')
  const [editEntryType, setEditEntryType] = useState('journal')
  const [editRecurrencePattern, setEditRecurrencePattern] = useState('monthly')
  const [editStartDate, setEditStartDate] = useState('')
  const [editEndDate, setEditEndDate] = useState('')
  const [editRemarks, setEditRemarks] = useState('')
  const [editLines, setEditLines] = useState<EditLineItem[]>([])

  // Accounts and cost centers for edit mode
  const [accounts, setAccounts] = useState<Account[]>([])
  const [costCenters, setCostCenters] = useState<CostCenter[]>([])
  const [accountsLoaded, setAccountsLoaded] = useState(false)
  const [partyOptions, setPartyOptions] = useState<Record<string, AsyncSelectOption>>({})

  // The stored enum code stays untouched; only its display label is translated.
  const patternLabels: Record<string, string> = {
    daily: t('recurrencePatterns.daily'),
    weekly: t('recurrencePatterns.weekly'),
    monthly: t('recurrencePatterns.monthly'),
    quarterly: t('recurrencePatterns.quarterly'),
    yearly: t('recurrencePatterns.yearly'),
  }

  const entryTypeLabels: Record<string, string> = {
    journal: t('entryTypes.journal'),
    opening: t('entryTypes.opening'),
    adjustment: t('entryTypes.adjustment'),
    depreciation: t('entryTypes.depreciation'),
    closing: t('entryTypes.closing'),
  }

  const partyTypeLabels: Record<string, string> = {
    customer: t('partyTypes.customer'),
    supplier: t('partyTypes.supplier'),
    employee: t('partyTypes.employee'),
  }

  const entryTypeOptions = [
    { value: 'journal', label: t('entryTypes.journal') },
    { value: 'opening', label: t('entryTypes.opening') },
    { value: 'adjustment', label: t('entryTypes.adjustment') },
    { value: 'depreciation', label: t('entryTypes.depreciation') },
    { value: 'closing', label: t('entryTypes.closing') },
  ]

  const recurrencePatternOptions = [
    { value: 'daily', label: t('recurrencePatterns.daily') },
    { value: 'weekly', label: t('recurrencePatterns.weekly') },
    { value: 'monthly', label: t('recurrencePatterns.monthly') },
    { value: 'quarterly', label: t('recurrencePatterns.quarterly') },
    { value: 'yearly', label: t('recurrencePatterns.yearly') },
  ]

  const partyTypeOptions = [
    { value: '', label: t('partyTypes.none') },
    { value: 'customer', label: t('partyTypes.customer') },
    { value: 'supplier', label: t('partyTypes.supplier') },
    { value: 'employee', label: t('partyTypes.employee') },
  ]

  const statusColors: Record<string, string> = {
    draft: 'bg-pp-warning-soft text-pp-warning',
    submitted: 'bg-pp-info-soft text-pp-info',
    cancelled: 'bg-pp-surface-2 text-pp-fg-soft',
    requested: 'bg-pp-warning-soft text-pp-warning',
    paid: 'bg-pp-success-soft text-pp-success',
    active: 'bg-pp-success-soft text-pp-success',
    inactive: 'bg-pp-surface-2 text-pp-fg-soft',
    unmatched: 'bg-pp-warning-soft text-pp-warning',
    matched: 'bg-pp-info-soft text-pp-info',
    reconciled: 'bg-pp-success-soft text-pp-success',
  }

  const statusLabels: Record<string, string> = {
    draft: t('statuses.draft'),
    submitted: t('statuses.submitted'),
    cancelled: t('statuses.cancelled'),
    active: t('statuses.active'),
    inactive: t('statuses.inactive'),
    requested: t('statuses.requested'),
    paid: t('statuses.paid'),
  }

  // Async search functions for party dropdowns
  const searchCustomers = useCallback(async (search: string): Promise<AsyncSelectOption[]> => {
    const params = new URLSearchParams({ pageSize: '15' })
    if (search) params.set('search', search)
    const res = await fetch(`/api/customers?${params}`)
    const result = await res.json()
    const data = Array.isArray(result) ? result : result.data || []
    return data.map((c: { id: string; name: string }) => ({
      value: c.id,
      label: c.name,
    }))
  }, [])

  const searchSuppliers = useCallback(async (search: string): Promise<AsyncSelectOption[]> => {
    const params = new URLSearchParams()
    if (search) params.set('search', search)
    const res = await fetch(`/api/suppliers/options?${params}`)
    const result = await res.json()
    const data = Array.isArray(result) ? result : result.data || []
    return data.map((s: { id: string; name: string }) => ({
      value: s.id,
      label: s.name,
    }))
  }, [])

  const fetchTemplate = useCallback(async () => {
    try {
      const res = await fetch(`/api/accounting/recurring-entries/${id}`)
      if (res.ok) {
        const data = await res.json()
        setTemplate(data)
      } else {
        toast.error(t('recurringEntryDetail.loadFailed'))
      }
    } catch {
      toast.error(t('recurringEntryDetail.loadError'))
    } finally {
      setLoading(false)
    }
  }, [id, t])

  const { otherUsers } = useRealtimeDocument('recurring-entry', id, fetchTemplate)

  // Load accounts when entering edit mode
  useEffect(() => {
    if (editing && !accountsLoaded) {
      async function loadAccountData() {
        try {
          const [accountsRes, costCentersRes] = await Promise.all([
            fetch('/api/accounting/accounts?all=true').then((r) => r.json()),
            fetch('/api/accounting/cost-centers?all=true').then((r) => r.json()),
          ])

          const accountList = Array.isArray(accountsRes) ? accountsRes : accountsRes.data || []
          setAccounts(accountList.filter((a: Account) => !a.isGroup))

          const costCenterList = Array.isArray(costCentersRes) ? costCentersRes : costCentersRes.data || []
          setCostCenters(costCenterList.filter((c: CostCenter) => !c.isGroup))
          setAccountsLoaded(true)
        } catch {
          toast.error(t('recurringEntryDetail.accountsLoadFailed'))
        }
      }
      loadAccountData()
    }
  }, [editing, accountsLoaded, t])

  function enterEditMode() {
    if (!template) return
    setEditName(template.name)
    setEditEntryType(template.entryType)
    setEditRecurrencePattern(template.recurrencePattern)
    setEditStartDate(template.startDate)
    setEditEndDate(template.endDate || '')
    setEditRemarks(template.remarks || '')
    setEditLines(
      (template.items || []).map((item, idx) => ({
        id: `edit-line-${idx}-${Date.now()}`,
        accountId: item.accountId,
        debit: item.debit ? String(item.debit) : '',
        credit: item.credit ? String(item.credit) : '',
        partyType: item.partyType || '',
        partyId: item.partyId || '',
        costCenterId: item.costCenterId || '',
        remarks: item.remarks || '',
      }))
    )
    setEditing(true)
  }

  function cancelEdit() {
    setEditing(false)
  }

  function addEditRow() {
    setEditLines([...editLines, newEditLine()])
  }

  function removeEditRow(lineId: string) {
    if (editLines.length <= 2) {
      toast.error(t('recurringEntryDetail.minLines'))
      return
    }
    setEditLines(editLines.filter((l) => l.id !== lineId))
  }

  function updateEditLine(lineId: string, field: keyof EditLineItem, value: string) {
    setEditLines(editLines.map((l) => (l.id === lineId ? { ...l, [field]: value } : l)))
  }

  function getAccountType(accountId: string): string {
    const account = accounts.find((a) => a.id === accountId)
    return account?.accountType || ''
  }

  function isPartyAccount(accountId: string): boolean {
    const type = getAccountType(accountId)
    return type === 'receivable' || type === 'payable'
  }

  function isIncomeOrExpenseAccount(accountId: string): boolean {
    const type = getAccountType(accountId)
    return type === 'income_account' || type === 'expense_account'
  }

  function handleEditAccountChange(lineId: string, accountId: string) {
    const account = accounts.find((a) => a.id === accountId)
    const updates: Partial<EditLineItem> = { accountId }

    if (account?.accountType === 'receivable') {
      updates.partyType = 'customer'
      updates.partyId = ''
    } else if (account?.accountType === 'payable') {
      updates.partyType = 'supplier'
      updates.partyId = ''
    } else {
      updates.partyType = ''
      updates.partyId = ''
    }

    setEditLines(editLines.map((l) => (l.id === lineId ? { ...l, ...updates } : l)))
  }

  function getPartySearchFn(partyType: string) {
    if (partyType === 'customer') return searchCustomers
    if (partyType === 'supplier') return searchSuppliers
    return null
  }

  async function handleSave() {
    if (!template) return

    if (!editName.trim()) {
      toast.error(t('recurringEntryDetail.nameRequired'))
      return
    }

    const validLines = editLines.filter((l) => l.accountId && (parseFloat(l.debit) || parseFloat(l.credit)))
    if (validLines.length < 2) {
      toast.error(t('recurringEntryDetail.minLineItems'))
      return
    }

    // The balance is the rule of the route that posts these lines: a
    // difference the currency cannot hold is no difference at all.
    if (!isBalancedAmounts(
      validLines.map((line) => line.debit),
      validLines.map((line) => line.credit),
      currency,
    )) {
      toast.error(t('recurringEntryDetail.unbalanced'))
      return
    }

    for (const line of validLines) {
      if (parseFloat(line.debit) && parseFloat(line.credit)) {
        toast.error(t('recurringEntryDetail.bothAmounts'))
        return
      }
    }

    // Validate party required for receivable/payable accounts
    for (const line of validLines) {
      const accountType = getAccountType(line.accountId)
      if ((accountType === 'receivable' || accountType === 'payable') && !line.partyId) {
        const account = accounts.find((a) => a.id === line.accountId)
        toast.error(t('recurringEntryDetail.partyRequired', { name: account?.name || t('common.none'), type: accountType }))
        return
      }
    }

    // Validate cost center required for income/expense accounts
    if (costCenters.length > 0) {
      for (const line of validLines) {
        if (isIncomeOrExpenseAccount(line.accountId) && !line.costCenterId) {
          const account = accounts.find((a) => a.id === line.accountId)
          toast.error(t('recurringEntryDetail.costCenterRequired', { name: account?.name || t('common.none'), type: getAccountType(line.accountId) }))
          return
        }
      }
    }

    if (editEndDate && editEndDate < editStartDate) {
      toast.error(t('recurringEntryDetail.endDateAfterStart'))
      return
    }

    setSaving(true)
    try {
      const res = await fetch(`/api/accounting/recurring-entries/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedUpdatedAt: template.updatedAt,
          name: editName.trim(),
          entryType: editEntryType,
          recurrencePattern: editRecurrencePattern,
          startDate: editStartDate,
          endDate: editEndDate || null,
          remarks: editRemarks || null,
          items: validLines.map((l) => ({
            accountId: l.accountId,
            debit: parseFloat(l.debit) || 0,
            credit: parseFloat(l.credit) || 0,
            partyType: l.partyType || null,
            partyId: l.partyId || null,
            costCenterId: l.costCenterId || null,
            remarks: l.remarks || null,
          })),
        }),
      })

      if (res.status === 409) {
        toast.error(t('recurringEntryDetail.conflict'))
        fetchTemplate()
        setEditing(false)
        return
      }

      if (!res.ok) {
        const data = await res.json()
        toast.error(data.error || t('recurringEntryDetail.updateFailed'))
        return
      }

      toast.success(t('recurringEntryDetail.updated'))
      setEditing(false)
      fetchTemplate()
    } catch {
      toast.error(t('recurringEntryDetail.updateError'))
    } finally {
      setSaving(false)
    }
  }

  async function handleGenerate() {
    setGenerating(true)
    try {
      const res = await fetch(`/api/accounting/recurring-entries/${id}/generate`, {
        method: 'POST',
      })

      if (res.ok) {
        const data = await res.json()
        toast.success(data.message || t('recurringEntryDetail.generated'))
        fetchTemplate()
      } else {
        const data = await res.json()
        toast.error(data.error || t('recurringEntryDetail.generateFailed'))
      }
    } catch {
      toast.error(t('recurringEntryDetail.generateError'))
    } finally {
      setGenerating(false)
    }
  }

  async function handleToggleActive() {
    if (!template) return
    setToggling(true)
    try {
      const res = await fetch(`/api/accounting/recurring-entries/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expectedUpdatedAt: template.updatedAt,
          isActive: !template.isActive,
        }),
      })

      if (res.status === 409) {
        toast.error(t('recurringEntryDetail.conflict'))
        fetchTemplate()
        return
      }

      if (res.ok) {
        toast.success(template.isActive ? t('recurringEntryDetail.deactivated') : t('recurringEntryDetail.activated'))
        fetchTemplate()
      } else {
        const data = await res.json()
        toast.error(data.error || t('recurringEntryDetail.updateFailed'))
      }
    } catch {
      toast.error(t('recurringEntryDetail.updateError'))
    } finally {
      setToggling(false)
    }
  }

  async function handleDelete() {
    const res = await fetch(`/api/accounting/recurring-entries/${id}`, { method: 'DELETE' })
    if (res.ok) {
      toast.success(t('recurringEntryDetail.deleted'))
      router.push(`/c/${tenantSlug}/accounting/recurring-entries`)
    } else {
      const data = await res.json()
      toast.error(data.error || t('recurringEntryDetail.deleteFailed'))
    }
  }

  function getAccountDisplay(accountId: string): string {
    if (accountsLoaded) {
      const account = accounts.find((a) => a.id === accountId)
      if (account) return `${account.accountNumber} - ${account.name}`
    }
    return accountId
  }

  if (loading) {
    return <PageLoading text={t('recurringEntryDetail.loading')} />
  }

  if (!template) {
    return (
      <div className="p-6 text-center">
        <p className="text-pp-fg-muted">{t('recurringEntryDetail.notFound')}</p>
        <Link
          href={`/c/${tenantSlug}/accounting/recurring-entries`}
          className="min-h-[44px] xl:min-h-0 mt-4 inline-flex items-center gap-1.5 text-sm text-pp-primary hover:underline"
        >
          <ArrowLeft className="rtl:-scale-x-100" size={14} />
          {t('recurringEntryDetail.backToList')}
        </Link>
      </div>
    )
  }

  const items = template.items || []
  // The totals are money: they are summed by the money module, at the
  // decimals of the currency.
  const totalDebit = sumAmounts(items.map((item) => item.debit), currency)
  const totalCredit = sumAmounts(items.map((item) => item.credit), currency)
  const templateStatus = template.isActive ? 'active' : 'inactive'

  const inputClass =
    'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring focus:border-pp-primary'
  const selectClass =
    'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:ring-2 focus:ring-pp-ring focus:border-pp-primary'

  return (
    <div className="space-y-4 p-4 max-w-7xl mx-auto">
      {/* Breadcrumb */}
      <div className="text-sm text-pp-fg-muted flex items-center gap-2">
        <Link href={`/c/${tenantSlug}/dashboard`} className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center hover:text-pp-primary">
          <Home size={14} />
        </Link>
        <ChevronRight className="rtl:-scale-x-100" size={14} />
        <Link href={`/c/${tenantSlug}/accounting`} className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center hover:text-pp-primary">
          {t('common.module')}
        </Link>
        <ChevronRight className="rtl:-scale-x-100" size={14} />
        <Link href={`/c/${tenantSlug}/accounting/recurring-entries`} className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center hover:text-pp-primary">
          {t('recurringEntries.title')}
        </Link>
        <ChevronRight className="rtl:-scale-x-100" size={14} />
        <span className="text-pp-fg font-medium">{template.name}</span>
      </div>

      {/* Other users viewing */}
      {otherUsers && otherUsers.length > 0 && (
        <div className="flex items-center gap-2 px-3 py-2 bg-pp-warning-soft border border-pp-warning rounded text-sm text-pp-warning">
          <RefreshCw size={14} />
          <span>
            {t('recurringEntryDetail.alsoViewing', {
              names: otherUsers.map((u) => u.userName || t('common.none')).join(', '),
            })}
          </span>
        </div>
      )}

      {/* Header */}
      <div className="bg-pp-surface rounded border border-pp-border p-4">
        <div className="flex items-start justify-between">
          <div className="flex-1">
            {editing ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                    {t('recurringEntryDetail.templateNameLabel')}
                  </label>
                  <input
                    type="text"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                    {t('recurringEntryDetail.entryTypeLabel')}
                  </label>
                  <select
                    value={editEntryType}
                    onChange={(e) => setEditEntryType(e.target.value)}
                    className={selectClass}
                  >
                    {entryTypeOptions.map((et) => (
                      <option key={et.value} value={et.value}>{et.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                    {t('recurringEntryDetail.recurrencePatternLabel')}
                  </label>
                  <select
                    value={editRecurrencePattern}
                    onChange={(e) => setEditRecurrencePattern(e.target.value)}
                    className={selectClass}
                  >
                    {recurrencePatternOptions.map((p) => (
                      <option key={p.value} value={p.value}>{p.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                    {t('recurringEntryDetail.startDateLabel')}
                  </label>
                  <input
                    type="date"
                    value={editStartDate}
                    onChange={(e) => setEditStartDate(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                    {t('recurringEntryDetail.endDateLabel')}
                  </label>
                  <input
                    type="date"
                    value={editEndDate}
                    onChange={(e) => setEditEndDate(e.target.value)}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                    {t('recurringEntryDetail.remarksLabel')}
                  </label>
                  <input
                    type="text"
                    value={editRemarks}
                    onChange={(e) => setEditRemarks(e.target.value)}
                    className={inputClass}
                    placeholder={t('recurringEntryDetail.optionalRemarks')}
                  />
                </div>
              </div>
            ) : (
              <>
                <div className="flex items-center gap-3 mb-2">
                  <h1 className="text-xl font-semibold text-pp-fg">
                    {template.name}
                  </h1>
                  <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ${statusColors[templateStatus] ?? 'bg-pp-surface-2 text-pp-fg-soft'}`}>
                    {statusLabels[templateStatus] ?? templateStatus}
                  </span>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                  <div>
                    <span className="text-pp-fg-muted">{t('recurringEntryDetail.entryTypeValue')}</span>
                    <p className="font-medium text-pp-fg">
                      {entryTypeLabels[template.entryType] ?? template.entryType}
                    </p>
                  </div>
                  <div>
                    <span className="text-pp-fg-muted">{t('recurringEntryDetail.recurrenceValue')}</span>
                    <p className="font-medium text-pp-fg">
                      {patternLabels[template.recurrencePattern] ?? template.recurrencePattern}
                    </p>
                  </div>
                  <div>
                    <span className="text-pp-fg-muted">{t('recurringEntryDetail.startDateValue')}</span>
                    <p className="font-medium text-pp-fg">
                      <bdi dir="ltr">{fDate(template.startDate + 'T00:00:00')}</bdi>
                    </p>
                  </div>
                  <div>
                    <span className="text-pp-fg-muted">{t('recurringEntryDetail.endDateValue')}</span>
                    <p className="font-medium text-pp-fg">
                      {template.endDate
                        ? <bdi dir="ltr">{fDate(template.endDate + 'T00:00:00')}</bdi>
                        : t('recurringEntryDetail.noEndDate')}
                    </p>
                  </div>
                  <div>
                    <span className="text-pp-fg-muted">{t('recurringEntryDetail.nextRunValue')}</span>
                    <p className="font-medium text-pp-fg">
                      {template.nextRunDate
                        ? <bdi dir="ltr">{fDate(template.nextRunDate + 'T00:00:00')}</bdi>
                        : '-'}
                    </p>
                  </div>
                  <div>
                    <span className="text-pp-fg-muted">{t('recurringEntryDetail.lastGeneratedValue')}</span>
                    <p className="font-medium text-pp-fg">
                      {template.lastGeneratedAt
                        ? <bdi dir="ltr">{fDateTime(template.lastGeneratedAt)}</bdi>
                        : t('recurringEntryDetail.never')}
                    </p>
                  </div>
                  <div>
                    <span className="text-pp-fg-muted">{t('common.totalDebit')}</span>
                    <p className="font-medium text-pp-fg font-mono">
                      {formatting.formatMoney(totalDebit, { symbol: true })}
                    </p>
                  </div>
                  <div>
                    <span className="text-pp-fg-muted">{t('common.totalCredit')}</span>
                    <p className="font-medium text-pp-fg font-mono">
                      {formatting.formatMoney(totalCredit, { symbol: true })}
                    </p>
                  </div>
                </div>
                {template.remarks && (
                  <div className="mt-3 text-sm">
                    <span className="text-pp-fg-muted">{t('common.remarks')}: </span>
                    <span className="text-pp-fg">{template.remarks}</span>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Action Buttons (view mode only) */}
          {!editing && (
            <div className="flex items-center gap-2 ms-4 flex-shrink-0" />
          )}

          {editing && (
            <div className="flex items-center gap-2 ms-4 flex-shrink-0" />
          )}
        </div>
      </div>

      {/* Line Items */}
      <div className="bg-pp-surface rounded border border-pp-border">
        <div className="px-4 py-3 border-b border-pp-border flex items-center justify-between">
          <h2 className="text-sm font-semibold text-pp-fg">{t('common.lineItems')}</h2>
          {editing && (
            <button
              onClick={addEditRow}
              className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 text-sm text-pp-info hover:bg-pp-info-soft rounded transition-colors"
            >
              <Plus size={14} />
              {t('recurringEntryDetail.addRow')}
            </button>
          )}
        </div>
        <div className="list-container-xl overflow-x-auto">
          {editing ? (
            <table className="w-full">
              <caption className="sr-only">{t('recurringEntryDetail.editCaption')}</caption>
              <thead className="bg-pp-surface-2">
                <tr>
                  <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap min-w-[250px] sm:px-4 sm:py-3 sm:text-sm">
                    {t('recurringEntryDetail.accountColumn')}
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap min-w-[130px] sm:px-4 sm:py-3 sm:text-sm">
                    {t('recurringEntryDetail.debitColumn')}
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap min-w-[130px] sm:px-4 sm:py-3 sm:text-sm">
                    {t('recurringEntryDetail.creditColumn')}
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap min-w-[120px] sm:px-4 sm:py-3 sm:text-sm">
                    {t('recurringEntryDetail.partyTypeColumn')}
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap min-w-[180px] sm:px-4 sm:py-3 sm:text-sm">
                    {t('recurringEntryDetail.partyColumn')}
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap min-w-[160px] sm:px-4 sm:py-3 sm:text-sm">
                    {t('common.costCenter')}
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap min-w-[160px] sm:px-4 sm:py-3 sm:text-sm">
                    {t('recurringEntryDetail.remarksColumn')}
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-center text-[11px] font-medium text-pp-fg-soft whitespace-nowrap w-[50px] sm:px-4 sm:py-3 sm:text-sm">
                    &nbsp;
                  </th>
                </tr>
              </thead>
              <tbody>
                {editLines.map((line) => {
                  const showParty = isPartyAccount(line.accountId) || line.partyType
                  const partySearchFn = getPartySearchFn(line.partyType)

                  return (
                    <tr key={line.id} className="border-t border-pp-border">
                      <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                        <select
                          value={line.accountId}
                          onChange={(e) => handleEditAccountChange(line.id, e.target.value)}
                          className={selectClass}
                        >
                          <option value="">{t('recurringEntryDetail.selectAccount')}</option>
                          {accounts.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.accountNumber} - {a.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                        <input
                          type="number"
                          value={line.debit}
                          onChange={(e) => updateEditLine(line.id, 'debit', e.target.value)}
                          className={`${inputClass} text-end`}
                          placeholder={moneyText(0, currency)}
                          min="0"
                          step={moneyInputStep(currency)}
                        />
                      </td>
                      <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                        <input
                          type="number"
                          value={line.credit}
                          onChange={(e) => updateEditLine(line.id, 'credit', e.target.value)}
                          className={`${inputClass} text-end`}
                          placeholder={moneyText(0, currency)}
                          min="0"
                          step={moneyInputStep(currency)}
                        />
                      </td>
                      <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                        {showParty ? (
                          <select
                            value={line.partyType}
                            onChange={(e) => {
                              setEditLines(editLines.map((l) =>
                                l.id === line.id ? { ...l, partyType: e.target.value, partyId: '' } : l
                              ))
                            }}
                            className={selectClass}
                          >
                            {partyTypeOptions.map((pt) => (
                              <option key={pt.value} value={pt.value}>
                                {pt.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="text-sm text-pp-fg-muted px-1">-</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                        {showParty && line.partyType && partySearchFn ? (
                          <AsyncCreatableSelect
                            fetchOptions={partySearchFn}
                            cacheKey={`recurring-entry-party-${line.partyType}`}
                            value={line.partyId}
                            onChange={(val, option) => {
                              updateEditLine(line.id, 'partyId', val)
                              if (option) {
                                setPartyOptions(prev => ({ ...prev, [line.id]: option }))
                              }
                            }}
                            placeholder={t('recurringEntryDetail.searchParty', {
                              partyType: partyTypeLabels[line.partyType] ?? line.partyType,
                            })}
                            selectedOption={partyOptions[line.id] || null}
                          />
                        ) : (
                          <span className="text-sm text-pp-fg-muted px-1">-</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                        <select
                          value={line.costCenterId}
                          onChange={(e) => updateEditLine(line.id, 'costCenterId', e.target.value)}
                          className={selectClass}
                        >
                          <option value="">{t('common.none')}</option>
                          {costCenters.map((cc) => (
                            <option key={cc.id} value={cc.id}>
                              {cc.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                        <input
                          type="text"
                          value={line.remarks}
                          onChange={(e) => updateEditLine(line.id, 'remarks', e.target.value)}
                          className={inputClass}
                          placeholder={t('recurringEntryDetail.lineRemarks')}
                        />
                      </td>
                      <td className="px-3 py-2.5 text-center text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                        <button
                          onClick={() => removeEditRow(line.id)}
                          className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-danger hover:bg-pp-danger-soft rounded transition-colors"
                          aria-label={t('recurringEntryDetail.removeRow')}
                        >
                          <X size={16} />
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-pp-border bg-pp-surface-2">
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm font-semibold text-pp-fg text-end">
                    {t('common.totals')}
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm font-semibold text-end font-mono tabular-nums text-pp-fg">
                    {formatting.formatMoney(sumAmounts(editLines.map((line) => line.debit), currency), { symbol: true })}
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm font-semibold text-end font-mono tabular-nums text-pp-fg">
                    {formatting.formatMoney(sumAmounts(editLines.map((line) => line.credit), currency), { symbol: true })}
                  </td>
                  <td colSpan={5} className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                    {(() => {
                      const editDebit = sumAmounts(editLines.map((line) => line.debit), currency)
                      const diff = balanceDifference(
                                              editLines.map((line) => line.debit),
                                              editLines.map((line) => line.credit),
                                              currency,
                                            )
                      if (!isZeroMoney(diff, currency)) {
                        return (
                          <span className="text-sm font-semibold text-pp-danger">
                            {t('common.difference', { amount: formatting.formatMoney(absMoney(diff, currency), { symbol: true }) })}
                          </span>
                        )
                      }
                      if (compareMoney(editDebit, '0', currency) > 0) {
                        return (
                          <span className="text-sm font-semibold text-pp-success">
                            {t('common.balanced')}
                          </span>
                        )
                      }
                      return null
                    })()}
                  </td>
                </tr>
              </tfoot>
            </table>
          ) : (
            <table className="w-full">
              <caption className="sr-only">{t('recurringEntryDetail.lineItemsCaption')}</caption>
              <thead className="bg-pp-surface-2">
                <tr>
                  <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap min-w-[250px] sm:px-4 sm:py-3 sm:text-sm">
                    {t('recurringEntryDetail.accountColumn')}
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap min-w-[130px] sm:px-4 sm:py-3 sm:text-sm">
                    {t('recurringEntryDetail.debitColumn')}
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap min-w-[130px] sm:px-4 sm:py-3 sm:text-sm">
                    {t('recurringEntryDetail.creditColumn')}
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap min-w-[120px] sm:px-4 sm:py-3 sm:text-sm">
                    {t('recurringEntryDetail.partyTypeColumn')}
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap min-w-[180px] sm:px-4 sm:py-3 sm:text-sm">
                    {t('recurringEntryDetail.partyColumn')}
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap min-w-[160px] sm:px-4 sm:py-3 sm:text-sm">
                    {t('recurringEntryDetail.remarksColumn')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((item, idx) => {
                  const debit = Number(item.debit || 0)
                  const credit = Number(item.credit || 0)
                  return (
                    <tr
                      key={idx}
                      className="border-t border-pp-border"
                    >
                      <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                        <div className="text-sm font-medium text-pp-fg">
                          <bdi dir="ltr">{getAccountDisplay(item.accountId)}</bdi>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end font-mono tabular-nums">
                        {debit > 0 ? (
                          <span className="text-pp-fg">{formatting.formatMoney(item.debit, { symbol: true })}</span>
                        ) : (
                          <span className="text-pp-fg-muted">-</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end font-mono tabular-nums">
                        {credit > 0 ? (
                          <span className="text-pp-fg">{formatting.formatMoney(item.credit, { symbol: true })}</span>
                        ) : (
                          <span className="text-pp-fg-muted">-</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-muted">
                        {item.partyType ? (partyTypeLabels[item.partyType] ?? item.partyType) : '-'}
                      </td>
                      <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-muted">
                        {item.partyId ? <bdi dir="ltr">{item.partyId}</bdi> : '-'}
                      </td>
                      <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-muted">
                        {item.remarks || '-'}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-pp-border bg-pp-surface-2">
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm font-semibold text-pp-fg text-end">
                    {t('common.totals')}
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm font-semibold text-end font-mono tabular-nums text-pp-fg">
                    {formatting.formatMoney(totalDebit, { symbol: true })}
                  </td>
                  <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm font-semibold text-end font-mono tabular-nums text-pp-fg">
                    {formatting.formatMoney(totalCredit, { symbol: true })}
                  </td>
                  <td colSpan={3}></td>
                </tr>
              </tfoot>
            </table>
          )}
        </div>
      </div>

      {/* Comments & Activity */}
      <DocumentCommentsAndActivity
        documentType="recurring_entry"
        documentId={id}
        entityType="recurring-entry"
      />

      <DetailPageActions actions={(() => {
        const a: ActionConfig[] = []
        if (editing) {
          a.push({
            key: 'cancel-edit',
            label: t('common.cancel'),
            icon: <X size={14} />,
            variant: 'outline',
            position: 'left',
            onClick: cancelEdit,
          })
          a.push({
            key: 'save',
            label: t('recurringEntryDetail.saveChanges'),
            icon: <Save size={14} />,
            variant: 'primary',
            loading: saving,
            onClick: handleSave,
          })
          return a
        }
        a.push({
          key: 'delete',
          label: t('recurringEntryDetail.deleteAction'),
          icon: <Trash2 size={14} />,
          variant: 'danger',
          position: 'left',
          onClick: handleDelete,
          confirmation: {
            title: t('recurringEntryDetail.deleteTitle'),
            message: t('recurringEntryDetail.deleteMessage', { name: template.name }),
            variant: 'danger',
            confirmText: t('recurringEntryDetail.deleteAction'),
          },
        })
        a.push({
          key: 'edit',
          label: t('recurringEntryDetail.editAction'),
          icon: <Edit2 size={14} />,
          variant: 'outline',
          onClick: enterEditMode,
        })
        a.push({
          key: 'toggle',
          label: template.isActive ? t('recurringEntryDetail.deactivateAction') : t('recurringEntryDetail.activateAction'),
          icon: <Power size={14} />,
          variant: template.isActive ? 'warning' : 'success',
          loading: toggling,
          onClick: handleToggleActive,
        })
        if (template.isActive && template.nextRunDate) {
          a.push({
            key: 'generate',
            label: t('recurringEntryDetail.generateAction'),
            icon: <Play size={14} />,
            variant: 'success',
            loading: generating,
            onClick: handleGenerate,
            confirmation: {
              title: t('recurringEntryDetail.generateTitle'),
              message: t('recurringEntryDetail.generateMessage', { name: template.name }),
              variant: 'success',
              confirmText: t('recurringEntryDetail.generateConfirmText'),
            },
          })
        }
        return a
      })()} />
    </div>
  )
}

export default function RecurringEntryDetailPage() {
  return (
    <CompanyScopeGuard>
      <RecurringEntryDetailPageInner />
    </CompanyScopeGuard>
  )
}
