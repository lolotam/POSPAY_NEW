'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useEffect, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { moneyInputStep } from '@/lib/money'
import { moneyText } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  Home,
  ChevronRight,
  Plus,
  X,
  Loader2,
  Save,
  Trash2,
  Ban,
} from 'lucide-react'
import { useRealtimeData } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { StatusBadge } from '@/components/ui'
import { DetailPageActions, type ActionConfig } from '@/components/ui/detail-page-actions'
import { DocumentCommentsAndActivity } from '@/components/ui/document-comments'

interface Account {
  id: string
  accountNumber: string
  name: string
  rootType: string
  accountType: string
  isGroup: boolean
}

interface FiscalYear {
  id: string
  name: string
  startDate: string
  endDate: string
  isClosed: boolean
}

interface CostCenter {
  id: string
  name: string
  isGroup: boolean
  isActive: boolean
}

interface BudgetItem {
  id?: string
  accountId: string
  monthlyAmount: string
  annualAmount: string
  controlAction: 'warn' | 'stop' | 'ignore'
  account?: Account
}

interface Budget {
  id: string
  name: string
  fiscalYearId: string | null
  costCenterId: string | null
  status: 'draft' | 'active' | 'cancelled'
  items: BudgetItem[]
  createdAt: string
  updatedAt: string
  fiscalYear?: FiscalYear | null
  costCenter?: CostCenter | null
}

const inputClass =
  'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-primary'
const selectClass =
  'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg'

const emptyItem: BudgetItem = {
  accountId: '',
  monthlyAmount: '',
  annualAmount: '',
  controlAction: 'warn',
}

function BudgetDetailPageInner() {
  const t = useTranslations('accounting')
  const { currency } = useCurrency()
  const params = useParams()
  const slug = params.slug as string
  const id = params.id as string
  const router = useRouter()

  const [budget, setBudget] = useState<Budget | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [fiscalYears, setFiscalYears] = useState<FiscalYear[]>([])
  const [costCenters, setCostCenters] = useState<CostCenter[]>([])
  const [accounts, setAccounts] = useState<Account[]>([])

  const [form, setForm] = useState({
    name: '',
    fiscalYearId: '',
    costCenterId: '',
    status: 'draft' as 'draft' | 'active',
  })
  const [items, setItems] = useState<BudgetItem[]>([{ ...emptyItem }])

  const fetchBudget = useCallback(async () => {
    try {
      const res = await fetch(`/api/accounting/budgets/${id}`)
      if (res.ok) {
        const data = await res.json()
        const b = data.data || data
        setBudget(b)
        setForm({
          name: b.name,
          fiscalYearId: b.fiscalYearId || '',
          costCenterId: b.costCenterId || '',
          status: b.status === 'cancelled' ? 'draft' : b.status,
        })
        setItems(
          b.items && b.items.length > 0
            ? b.items.map((item: BudgetItem) => ({
                id: item.id,
                accountId: item.accountId,
                monthlyAmount: String(item.monthlyAmount || ''),
                annualAmount: String(item.annualAmount || ''),
                controlAction: item.controlAction || 'warn',
              }))
            : [{ ...emptyItem }]
        )
      } else {
        toast.error(t('budgets.notFound'))
        router.push(`/c/${slug}/accounting/budgets`)
      }
    } catch {
      toast.error(t('budgets.loadFailed'))
    } finally {
      setLoading(false)
    }
  }, [id, slug, router, t])

  useRealtimeData(fetchBudget, { entityType: 'budget', filterIds: [id] })

  useEffect(() => {
    async function fetchReferenceData() {
      try {
        const [fyRes, ccRes, accRes] = await Promise.all([
          fetch('/api/accounting/fiscal-years?all=true'),
          fetch('/api/accounting/cost-centers?all=true'),
          fetch('/api/accounting/accounts?all=true'),
        ])

        if (fyRes.ok) {
          const data = await fyRes.json()
          setFiscalYears(Array.isArray(data) ? data : data.data || [])
        }
        if (ccRes.ok) {
          const data = await ccRes.json()
          const flat = Array.isArray(data) ? data : data.data || []
          setCostCenters(flat.filter((cc: CostCenter) => !cc.isGroup && cc.isActive))
        }
        if (accRes.ok) {
          const data = await accRes.json()
          const allAccounts = Array.isArray(data) ? data : data.data || []
          setAccounts(
            allAccounts.filter(
              (a: Account) =>
                !a.isGroup &&
                (a.rootType === 'expense' || a.rootType === 'income')
            )
          )
        }
      } catch {
        // Silent fail - dropdowns will be empty
      }
    }
    fetchReferenceData()
  }, [])

  function addItem() {
    setItems([...items, { ...emptyItem }])
  }

  function removeItem(index: number) {
    if (items.length <= 1) return
    setItems(items.filter((_, i) => i !== index))
  }

  function updateItem(index: number, field: keyof BudgetItem, value: string) {
    const newItems = [...items]
    newItems[index] = { ...newItems[index], [field]: value }

    // Auto-calculate annual amount when monthly changes
    if (field === 'monthlyAmount' && value) {
      const monthly = parseFloat(value)
      if (!isNaN(monthly)) {
        newItems[index].annualAmount = moneyText((monthly * 12), currency)
      }
    }

    // Auto-calculate monthly amount when annual changes
    if (field === 'annualAmount' && value) {
      const annual = parseFloat(value)
      if (!isNaN(annual)) {
        newItems[index].monthlyAmount = moneyText((annual / 12), currency)
      }
    }

    setItems(newItems)
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (!form.name.trim()) {
      toast.error(t('budgets.nameRequired'))
      return
    }

    const validItems = items.filter((item) => item.accountId && (item.monthlyAmount || item.annualAmount))
    if (validItems.length === 0) {
      toast.error(t('budgets.itemRequired'))
      return
    }

    setSaving(true)
    try {
      const body = {
        name: form.name.trim(),
        fiscalYearId: form.fiscalYearId || null,
        costCenterId: form.costCenterId || null,
        status: form.status,
        expectedUpdatedAt: budget?.updatedAt,
        items: validItems.map((item) => ({
          id: item.id,
          accountId: item.accountId,
          monthlyAmount: parseFloat(item.monthlyAmount as string) || 0,
          annualAmount: parseFloat(item.annualAmount as string) || 0,
          controlAction: item.controlAction,
        })),
      }

      const res = await fetch(`/api/accounting/budgets/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

      if (res.ok) {
        toast.success(t('budgets.updated'))
        fetchBudget()
      } else if (res.status === 409) {
        toast.error(t('budgets.conflict'))
        fetchBudget()
      } else {
        const data = await res.json()
        toast.error(data.error || t('budgets.updateFailed'))
      }
    } catch {
      toast.error(t('budgets.updateError'))
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete() {
    const res = await fetch(`/api/accounting/budgets/${id}`, { method: 'DELETE' })
    if (res.ok) {
      toast.success(t('budgets.deleted'))
      router.push(`/c/${slug}/accounting/budgets`)
    } else {
      const data = await res.json()
      toast.error(data.error || t('budgets.deleteFailed'))
    }
  }

  async function handleCancel() {
    const res = await fetch(`/api/accounting/budgets/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'cancelled', expectedUpdatedAt: budget?.updatedAt }),
    })
    if (res.ok) {
      toast.success(t('budgets.cancelled'))
      fetchBudget()
    } else if (res.status === 409) {
      toast.error(t('budgets.conflict'))
      fetchBudget()
    } else {
      const data = await res.json()
      toast.error(data.error || t('budgets.cancelFailed'))
    }
  }

  if (loading) {
    return <PageLoading text={t('budgets.loading')} />
  }

  if (!budget) {
    return (
      <div className="flex items-center justify-center h-64">
        <p className="text-pp-fg-muted">{t('budgets.notFound')}</p>
      </div>
    )
  }

  const isDraft = budget.status === 'draft'
  const isActive = budget.status === 'active'
  const isCancelled = budget.status === 'cancelled'
  const isEditable = isDraft

  return (
    <div className="h-full flex flex-col -m-5">
      {/* Breadcrumb */}
      <div className="px-4 py-2 bg-pp-surface-2 border-b border-pp-border text-sm">
        <div className="flex items-center gap-2 text-pp-fg-muted">
          <Link href={`/c/${slug}/dashboard`} className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center hover:text-pp-primary">
            <Home size={14} />
          </Link>
          <ChevronRight className="rtl:-scale-x-100" size={14} />
          <Link href={`/c/${slug}/accounting`} className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center hover:text-pp-primary">
            {t('common.module')}
          </Link>
          <ChevronRight className="rtl:-scale-x-100" size={14} />
          <Link href={`/c/${slug}/accounting/budgets`} className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center hover:text-pp-primary">
            {t('budgets.breadcrumbBudgets')}
          </Link>
          <ChevronRight className="rtl:-scale-x-100" size={14} />
          <span className="text-pp-fg font-medium">{budget.name}</span>
        </div>
      </div>

      {/* Title Bar */}
      <div className="px-4 py-3 bg-pp-surface border-b border-pp-border">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <h1 className="text-xl font-semibold text-pp-fg">{budget.name}</h1>
            <StatusBadge status={budget.status} />
          </div>
          <div className="flex items-center gap-2" />

        </div>
      </div>

      {/* Form Content */}
      <div className="flex-1 overflow-auto bg-pp-surface-2 p-4">
        <form onSubmit={handleSave} className="max-w-5xl mx-auto space-y-6">
          {isCancelled && (
            <div className="bg-pp-danger-soft border border-pp-danger rounded p-3 text-sm text-pp-danger">
              {t('budgets.cancelledNotice')}
            </div>
          )}

          {/* Budget Details */}
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <h2 className="text-sm font-semibold text-pp-fg mb-4">{t('budgets.budgetDetails')}</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('budgets.budgetNameLabel')}
                </label>
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className={inputClass}
                  placeholder={t('budgets.budgetNamePlaceholder')}
                  required
                  disabled={!isEditable}
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('budgets.statusLabel')}
                </label>
                <select
                  value={form.status}
                  onChange={(e) => setForm({ ...form, status: e.target.value as 'draft' | 'active' })}
                  className={selectClass}
                  disabled={!isEditable}
                >
                  <option value="draft">{t('budgets.statuses.draft')}</option>
                  <option value="active">{t('budgets.statuses.active')}</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('budgets.fiscalYearLabel')}
                </label>
                <select
                  value={form.fiscalYearId}
                  onChange={(e) => setForm({ ...form, fiscalYearId: e.target.value })}
                  className={selectClass}
                  disabled={!isEditable}
                >
                  <option value="">{t('budgets.selectFiscalYear')}</option>
                  {fiscalYears.map((fy) => (
                    <option key={fy.id} value={fy.id}>
                      {fy.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('budgets.costCenterLabel')}
                </label>
                <select
                  value={form.costCenterId}
                  onChange={(e) => setForm({ ...form, costCenterId: e.target.value })}
                  className={selectClass}
                  disabled={!isEditable}
                >
                  <option value="">{t('budgets.selectCostCenter')}</option>
                  {costCenters.map((cc) => (
                    <option key={cc.id} value={cc.id}>
                      {cc.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Budget Items */}
          <div className="bg-pp-surface rounded border border-pp-border p-4">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-semibold text-pp-fg">{t('budgets.budgetItems')}</h2>
              {isEditable && (
                <button
                  type="button"
                  onClick={addItem}
                  className="min-h-[44px] xl:min-h-0 flex items-center gap-1 px-2 py-1 text-xs text-pp-info hover:bg-pp-info-soft rounded transition-colors"
                >
                  <Plus size={14} />
                  {t('budgets.addRow')}
                </button>
              )}
            </div>

            <div className="border border-pp-border rounded overflow-x-auto">
              <table className="w-full">
                <thead className="bg-pp-surface-2">
                  <tr>
                    <th className="px-3 py-2 text-start text-[11px] font-medium text-pp-fg-muted whitespace-nowrap sm:text-xs">
                      {t('budgets.accountColumn')}
                    </th>
                    <th className="px-3 py-2 text-start text-[11px] font-medium text-pp-fg-muted whitespace-nowrap sm:text-xs w-36">
                      {t('budgets.monthlyAmountColumn')}
                    </th>
                    <th className="px-3 py-2 text-start text-[11px] font-medium text-pp-fg-muted whitespace-nowrap sm:text-xs w-36">
                      {t('budgets.annualAmountColumn')}
                    </th>
                    <th className="px-3 py-2 text-start text-[11px] font-medium text-pp-fg-muted whitespace-nowrap sm:text-xs w-32">
                      {t('budgets.controlActionColumn')}
                    </th>
                    {isEditable && <th className="px-3 py-2 w-10" />}
                  </tr>
                </thead>
                <tbody className="divide-y divide-pp-border">
                  {items.map((item, index) => (
                    <tr key={index} className="bg-pp-surface">
                      <td className="px-3 py-2">
                        <select
                          value={item.accountId}
                          onChange={(e) => updateItem(index, 'accountId', e.target.value)}
                          className={selectClass}
                          disabled={!isEditable}
                        >
                          <option value="">{t('budgets.selectAccount')}</option>
                          {accounts.map((acc) => (
                            <option key={acc.id} value={acc.id}>
                              {acc.accountNumber} - {acc.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="number"
                          step={moneyInputStep(currency)}
                          min="0"
                          value={item.monthlyAmount}
                          onChange={(e) => updateItem(index, 'monthlyAmount', e.target.value)}
                          className={inputClass}
                          placeholder={moneyText(0, currency)}
                          disabled={!isEditable}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <input
                          type="number"
                          step={moneyInputStep(currency)}
                          min="0"
                          value={item.annualAmount}
                          onChange={(e) => updateItem(index, 'annualAmount', e.target.value)}
                          className={inputClass}
                          placeholder={moneyText(0, currency)}
                          disabled={!isEditable}
                        />
                      </td>
                      <td className="px-3 py-2">
                        <select
                          value={item.controlAction}
                          onChange={(e) => updateItem(index, 'controlAction', e.target.value)}
                          className={selectClass}
                          disabled={!isEditable}
                        >
                          <option value="warn">{t('budgets.controlActions.warn')}</option>
                          <option value="stop">{t('budgets.controlActions.stop')}</option>
                          <option value="ignore">{t('budgets.controlActions.ignore')}</option>
                        </select>
                      </td>
                      {isEditable && (
                        <td className="px-3 py-2">
                          {items.length > 1 && (
                            <button
                              type="button"
                              onClick={() => removeItem(index)}
                              className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-danger hover:bg-pp-danger-soft rounded transition-colors"
                              aria-label={t('budgets.removeRow')}
                            >
                              <X size={14} />
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Save button for editable form */}
          {isEditable && (
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                {t('budgets.saveChanges')}
              </button>
            </div>
          )}
        </form>
      </div>

      {/* Comments & Activity */}
      <DocumentCommentsAndActivity
        documentType="budget"
        documentId={id}
        entityType="budget"
      />

      <DetailPageActions actions={(() => {
        const a: ActionConfig[] = []
        if (isDraft) {
          a.push({
            key: 'delete',
            label: t('budgets.deleteAction'),
            icon: <Trash2 size={14} />,
            variant: 'danger',
            position: 'left',
            onClick: handleDelete,
            confirmation: {
              title: t('budgets.deleteTitle'),
              message: t('budgets.deleteMessage', { name: budget.name }),
              variant: 'danger',
              confirmText: t('budgets.deleteAction'),
            },
          })
        }
        if (isActive) {
          a.push({
            key: 'cancel',
            label: t('budgets.cancelAction'),
            icon: <Ban size={14} />,
            variant: 'danger',
            position: 'left',
            onClick: handleCancel,
            confirmation: {
              title: t('budgets.cancelTitle'),
              message: t('budgets.cancelMessage', { name: budget.name }),
              variant: 'warning',
              confirmText: t('budgets.cancelConfirmText'),
            },
          })
        }
        return a
      })()} />
    </div>
  )
}

export default function BudgetDetailPage() {
  return (
    <CompanyScopeGuard>
      <BudgetDetailPageInner />
    </CompanyScopeGuard>
  )
}