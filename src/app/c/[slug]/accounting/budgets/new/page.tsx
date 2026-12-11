'use client'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useEffect } from 'react'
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
} from 'lucide-react'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'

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

interface BudgetItemForm {
  accountId: string
  monthlyAmount: string
  annualAmount: string
  controlAction: 'warn' | 'stop' | 'ignore'
}

const inputClass =
  'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-primary'
const selectClass =
  'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg'

const emptyItem: BudgetItemForm = {
  accountId: '',
  monthlyAmount: '',
  annualAmount: '',
  controlAction: 'warn',
}

function NewBudgetPageInner() {
  const t = useTranslations('accounting')
  const { currency } = useCurrency()
  const params = useParams()
  const slug = params.slug as string
  const router = useRouter()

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
  const [items, setItems] = useState<BudgetItemForm[]>([{ ...emptyItem }])

  useEffect(() => {
    async function fetchData() {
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
          // Filter to non-group expense and income accounts
          setAccounts(
            allAccounts.filter(
              (a: Account) =>
                !a.isGroup &&
                (a.rootType === 'expense' || a.rootType === 'income')
            )
          )
        }
      } catch {
        toast.error(t('budgets.loadFormFailed'))
      } finally {
        setLoading(false)
      }
    }
    fetchData()
  }, [t])

  function addItem() {
    setItems([...items, { ...emptyItem }])
  }

  function removeItem(index: number) {
    if (items.length <= 1) return
    setItems(items.filter((_, i) => i !== index))
  }

  function updateItem(index: number, field: keyof BudgetItemForm, value: string) {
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
        items: validItems.map((item) => ({
          accountId: item.accountId,
          monthlyAmount: parseFloat(item.monthlyAmount) || 0,
          annualAmount: parseFloat(item.annualAmount) || 0,
          controlAction: item.controlAction,
        })),
      }

      const res = await fetch('/api/accounting/budgets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

      if (res.ok) {
        toast.success(t('budgets.created'))
        router.push(`/c/${slug}/accounting/budgets`)
      } else {
        const data = await res.json()
        toast.error(data.error || t('budgets.createFailed'))
      }
    } catch {
      toast.error(t('budgets.createError'))
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return <PageLoading text={t('common.loading')} />
  }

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
          <span className="text-pp-fg font-medium">{t('budgets.breadcrumbNew')}</span>
        </div>
      </div>

      {/* Title Bar */}
      <div className="px-4 py-3 bg-pp-surface border-b border-pp-border">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-semibold text-pp-fg">{t('budgets.newTitle')}</h1>
        </div>
      </div>

      {/* Form Content */}
      <div className="flex-1 overflow-auto bg-pp-surface-2 p-4">
        <form onSubmit={handleSave} className="max-w-5xl mx-auto space-y-6">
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
              <button
                type="button"
                onClick={addItem}
                className="min-h-[44px] xl:min-h-0 flex items-center gap-1 px-2 py-1 text-xs text-pp-info hover:bg-pp-info-soft rounded transition-colors"
              >
                <Plus size={14} />
                {t('budgets.addRow')}
              </button>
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
                    <th className="px-3 py-2 w-10" />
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
                        />
                      </td>
                      <td className="px-3 py-2">
                        <select
                          value={item.controlAction}
                          onChange={(e) => updateItem(index, 'controlAction', e.target.value)}
                          className={selectClass}
                        >
                          <option value="warn">{t('budgets.controlActions.warn')}</option>
                          <option value="stop">{t('budgets.controlActions.stop')}</option>
                          <option value="ignore">{t('budgets.controlActions.ignore')}</option>
                        </select>
                      </td>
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
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Actions */}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => router.push(`/c/${slug}/accounting/budgets`)}
              className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center px-4 py-2 text-sm border border-pp-border text-pp-fg-soft rounded hover:bg-pp-surface-2 transition-colors"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
              {t('budgets.saveBudget')}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default function NewBudgetPage() {
  return (
    <CompanyScopeGuard>
      <NewBudgetPageInner />
    </CompanyScopeGuard>
  )
}