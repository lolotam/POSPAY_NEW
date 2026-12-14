'use client'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState, useCallback } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import {
  Plus,
  ChevronRight,
  ChevronDown,
  Pencil,
  Trash2,
  Folder,
  FileText,
  Loader2,
  Sparkles,
} from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { useCompany } from '@/components/providers/CompanyContextProvider'
import { useRealtimeData, useCurrency } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { ConfirmModal } from '@/components/ui/confirm-modal'
interface Account {
  id: string
  accountNumber: string
  name: string
  rootType: 'asset' | 'liability' | 'equity' | 'income' | 'expense'
  accountType: string
  parentId: string | null
  isGroup: boolean
  isSystemAccount: boolean
  balance: string
  description: string | null
  children?: Account[]
}

const rootTypeColors: Record<string, string> = {
  asset: 'bg-pp-info-soft text-pp-info',
  liability: 'bg-pp-danger-soft text-pp-danger',
  equity: 'bg-pp-accent-soft text-pp-accent-soft-fg',
  income: 'bg-pp-success-soft text-pp-success',
  expense: 'bg-pp-warning-soft text-pp-warning',
}

const rootTypes = ['asset', 'liability', 'equity', 'income', 'expense'] as const

const accountTypes: Record<string, string[]> = {
  asset: ['current_asset', 'bank', 'cash', 'receivable', 'stock', 'fixed_asset', 'accumulated_depreciation', 'depreciation', 'capital_work_in_progress'],
  liability: ['current_liability', 'payable', 'tax'],
  equity: ['equity'],
  income: ['income_account'],
  expense: ['expense_account', 'cost_of_goods_sold', 'round_off', 'temporary'],
}

const emptyForm = {
  name: '',
  accountNumber: '',
  rootType: 'asset' as Account['rootType'],
  accountType: '',
  parentId: '',
  isGroup: false,
  description: '',
}

function AccountTreeNode({
  account,
  depth,
  expandedIds,
  toggleExpand,
  onEdit,
  onDelete,
  search,
  currency,
  tenantSlug,
  accountTypeLabels,
}: {
  account: Account
  depth: number
  expandedIds: Set<string>
  toggleExpand: (id: string) => void
  onEdit: (account: Account) => void
  onDelete: (account: Account) => void
  search: string
  currency: string
  tenantSlug: string
  accountTypeLabels: Record<string, string>
}) {
  const moneyLocale = useMoneyLocale()
  const t = useTranslations('accounting')
  const isExpanded = expandedIds.has(account.id)
  const hasChildren = account.children && account.children.length > 0
  const balance = parseFloat(account.balance || '0')
  const searchLower = search.toLowerCase()

  // Check if this node or any descendant matches the search
  const matchesSelf =
    !search ||
    account.name.toLowerCase().includes(searchLower) ||
    account.accountNumber.toLowerCase().includes(searchLower) ||
    account.accountType.toLowerCase().includes(searchLower)

  const hasMatchingDescendant = (acc: Account): boolean => {
    if (!acc.children) return false
    return acc.children.some(
      (child) =>
        child.name.toLowerCase().includes(searchLower) ||
        child.accountNumber.toLowerCase().includes(searchLower) ||
        child.accountType.toLowerCase().includes(searchLower) ||
        hasMatchingDescendant(child)
    )
  }

  const shouldShow = matchesSelf || hasMatchingDescendant(account)
  if (!shouldShow) return null

  return (
    <>
      <tr className="border-t border-pp-border hover:bg-pp-surface-2 transition-colors">
        <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
          <div className="flex items-center" style={{ paddingInlineStart: `${depth * 24}px` }}>
            {hasChildren ? (
              <button
                onClick={() => toggleExpand(account.id)}
                className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-0.5 me-1.5 text-pp-fg-muted hover:text-pp-fg-soft rounded"
                aria-label={isExpanded ? t('chartOfAccounts.collapse') : t('chartOfAccounts.expand')}
              >
                {isExpanded ? <ChevronDown size={16} /> : <ChevronRight className="rtl:-scale-x-100" size={16} />}
              </button>
            ) : (
              <span className="w-[44px] xl:w-[22px] shrink-0 me-1.5 inline-block" />
            )}
            {account.isGroup ? (
              <Folder size={16} className="me-2 text-pp-warning flex-shrink-0" />
            ) : (
              <FileText size={16} className="me-2 text-pp-fg-muted flex-shrink-0" />
            )}
            {account.isGroup ? (
              <span className="font-medium text-pp-fg text-sm whitespace-nowrap">
                {account.name}
              </span>
            ) : (
              <Link
                href={`/c/${tenantSlug}/accounting/general-ledger?accountId=${account.id}`}
                className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center font-medium text-pp-primary hover:underline text-sm whitespace-nowrap"
                title={t('chartOfAccounts.viewGeneralLedger')}
              >
                {account.name}
              </Link>
            )}
          </div>
        </td>
        <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft font-mono whitespace-nowrap">
          <bdi dir="ltr">{account.accountNumber}</bdi>
        </td>
        <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
          <span
            className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${
              rootTypeColors[account.rootType] || 'bg-pp-surface-2 text-pp-fg-soft'
            }`}
          >
            {accountTypeLabels[account.accountType] || account.accountType}
          </span>
        </td>
        <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end font-mono tabular-nums whitespace-nowrap">
          <span className={balance < 0 ? 'text-pp-danger' : 'text-pp-fg'}>
            <bdi dir="ltr">{displayMoney(balance, currency, { symbol: true, locale: moneyLocale })}</bdi>
          </span>
        </td>
        <td className="px-3 py-2.5 text-end">
          <div className="flex items-center justify-end gap-1">
            <button
              onClick={() => onEdit(account)}
              aria-label={t('chartOfAccounts.editAccount', { name: account.name })}
              className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-info hover:bg-pp-info-soft rounded transition-colors"
            >
              <Pencil size={16} />
            </button>
            {!account.isSystemAccount && (
              <button
                onClick={() => onDelete(account)}
                aria-label={t('chartOfAccounts.deleteAccount', { name: account.name })}
                className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-danger hover:bg-pp-danger-soft rounded transition-colors"
              >
                <Trash2 size={16} />
              </button>
            )}
          </div>
        </td>
      </tr>
      {isExpanded &&
        hasChildren &&
        account.children!.map((child) => (
          <AccountTreeNode
            key={child.id}
            account={child}
            depth={depth + 1}
            expandedIds={expandedIds}
            toggleExpand={toggleExpand}
            onEdit={onEdit}
            onDelete={onDelete}
            search={search}
            currency={currency}
            tenantSlug={tenantSlug}
            accountTypeLabels={accountTypeLabels}
          />
        ))}
    </>
  )
}

function ChartOfAccountsPageInner() {
  const t = useTranslations('accounting')
  const { tenantSlug } = useCompany()
  const { currency } = useCurrency()
  const [accounts, setAccounts] = useState<Account[]>([])
  const [flatAccounts, setFlatAccounts] = useState<Account[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set())
  const [showModal, setShowModal] = useState(false)
  const [editingAccount, setEditingAccount] = useState<Account | null>(null)
  const [form, setForm] = useState(emptyForm)
  const [saving, setSaving] = useState(false)
  const [deleteAccount, setDeleteAccount] = useState<Account | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [settingUp, setSettingUp] = useState(false)

  // Enum codes stay unchanged; only their display label is translated.
  const rootTypeLabels: Record<string, string> = {
    asset: t('chartOfAccounts.rootTypes.asset'),
    liability: t('chartOfAccounts.rootTypes.liability'),
    equity: t('chartOfAccounts.rootTypes.equity'),
    income: t('chartOfAccounts.rootTypes.income'),
    expense: t('chartOfAccounts.rootTypes.expense'),
  }

  const accountTypeLabels: Record<string, string> = {
    bank: t('chartOfAccounts.accountTypes.bank'),
    cash: t('chartOfAccounts.accountTypes.cash'),
    fixed_asset: t('chartOfAccounts.accountTypes.fixed_asset'),
    receivable: t('chartOfAccounts.accountTypes.receivable'),
    stock: t('chartOfAccounts.accountTypes.stock'),
    current_asset: t('chartOfAccounts.accountTypes.current_asset'),
    accumulated_depreciation: t('chartOfAccounts.accountTypes.accumulated_depreciation'),
    depreciation: t('chartOfAccounts.accountTypes.depreciation'),
    capital_work_in_progress: t('chartOfAccounts.accountTypes.capital_work_in_progress'),
    payable: t('chartOfAccounts.accountTypes.payable'),
    current_liability: t('chartOfAccounts.accountTypes.current_liability'),
    tax: t('chartOfAccounts.accountTypes.tax'),
    equity: t('chartOfAccounts.accountTypes.equity'),
    income_account: t('chartOfAccounts.accountTypes.income_account'),
    expense_account: t('chartOfAccounts.accountTypes.expense_account'),
    cost_of_goods_sold: t('chartOfAccounts.accountTypes.cost_of_goods_sold'),
    round_off: t('chartOfAccounts.accountTypes.round_off'),
    temporary: t('chartOfAccounts.accountTypes.temporary'),
  }

  const fetchAccounts = useCallback(async () => {
    try {
      const [treeRes, flatRes] = await Promise.all([
        fetch('/api/accounting/accounts?tree=true'),
        fetch('/api/accounting/accounts?all=true'),
      ])
      if (treeRes.ok) {
        const data = await treeRes.json()
        setAccounts(Array.isArray(data) ? data : data.data || [])
        // Auto-expand root level
        const rootIds = (Array.isArray(data) ? data : data.data || []).map((a: Account) => a.id)
        setExpandedIds((prev) => {
          const next = new Set(prev)
          rootIds.forEach((id: string) => next.add(id))
          return next
        })
      }
      if (flatRes.ok) {
        const data = await flatRes.json()
        setFlatAccounts(Array.isArray(data) ? data : data.data || [])
      }
    } catch {
      toast.error(t('chartOfAccounts.loadFailed'))
    } finally {
      setLoading(false)
    }
  }, [t])

  const { refresh } = useRealtimeData(fetchAccounts, { entityType: 'account' })

  function toggleExpand(id: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  function handleAdd() {
    setEditingAccount(null)
    setForm(emptyForm)
    setShowModal(true)
  }

  function handleEdit(account: Account) {
    setEditingAccount(account)
    setForm({
      name: account.name,
      accountNumber: account.accountNumber,
      rootType: account.rootType,
      accountType: account.accountType,
      parentId: account.parentId || '',
      isGroup: account.isGroup,
      description: account.description || '',
    })
    setShowModal(true)
  }

  function handleCloseModal() {
    setShowModal(false)
    setEditingAccount(null)
    setForm(emptyForm)
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (!form.name.trim() || !form.accountNumber.trim() || !form.accountType) {
      toast.error(t('chartOfAccounts.requiredFields'))
      return
    }

    setSaving(true)
    try {
      const body = {
        name: form.name.trim(),
        accountNumber: form.accountNumber.trim(),
        rootType: form.rootType,
        accountType: form.accountType,
        parentId: form.parentId || null,
        isGroup: form.isGroup,
        description: form.description.trim() || null,
      }

      const url = editingAccount
        ? `/api/accounting/accounts/${editingAccount.id}`
        : '/api/accounting/accounts'
      const method = editingAccount ? 'PUT' : 'POST'

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

      if (res.ok) {
        toast.success(editingAccount ? t('chartOfAccounts.accountUpdated') : t('chartOfAccounts.accountCreated'))
        handleCloseModal()
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || t('chartOfAccounts.saveFailed'))
      }
    } catch {
      toast.error(t('chartOfAccounts.saveError'))
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete() {
    if (!deleteAccount) return
    setDeleting(true)
    try {
      const res = await fetch(`/api/accounting/accounts/${deleteAccount.id}`, {
        method: 'DELETE',
      })
      if (res.ok) {
        toast.success(t('chartOfAccounts.accountDeleted'))
        setDeleteAccount(null)
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || t('chartOfAccounts.deleteFailed'))
      }
    } catch {
      toast.error(t('chartOfAccounts.deleteError'))
    } finally {
      setDeleting(false)
    }
  }

  // Filter parent account options based on selected rootType (only groups)
  const parentOptions = flatAccounts.filter(
    (a) => a.isGroup && a.rootType === form.rootType && a.id !== editingAccount?.id
  )

  if (loading && accounts.length === 0) {
    return <PageLoading text={t('chartOfAccounts.loading')} />
  }

  const selectClass =
    'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg'
  const inputClass =
    'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-primary'

  return (
    <ListPageLayout
      module={t('common.module')}
      moduleHref="/accounting"
      title={t('chartOfAccounts.title')}
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('chartOfAccounts.searchPlaceholder')}
      actionContent={
        <button
          onClick={handleAdd}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          {t('chartOfAccounts.addAccount')}
        </button>
      }
    >
      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">{t('chartOfAccounts.caption')}</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('chartOfAccounts.accountNameColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('chartOfAccounts.numberColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('chartOfAccounts.typeColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('chartOfAccounts.balanceColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('chartOfAccounts.actionsColumn')}
              </th>
            </tr>
          </thead>
          <tbody>
            {accounts.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-12 text-center">
                  <div className="flex flex-col items-center gap-3">
                    <Sparkles size={32} className="text-pp-primary" />
                    <p className="text-pp-fg-soft text-sm">
                      {t('chartOfAccounts.empty')}
                    </p>
                    <button
                      onClick={async () => {
                        setSettingUp(true)
                        try {
                          const res = await fetch('/api/accounting/setup', { method: 'POST' })
                          if (res.ok) {
                            const data = await res.json()
                            if (data.alreadySetup) {
                              toast.success(t('chartOfAccounts.alreadySetup'))
                            } else {
                              toast.success(t('chartOfAccounts.setupCreated', { count: data.accountsCreated }))
                            }
                            refresh()
                          } else {
                            const data = await res.json()
                            toast.error(data.error || t('chartOfAccounts.setupFailed'))
                          }
                        } catch {
                          toast.error(t('chartOfAccounts.setupError'))
                        } finally {
                          setSettingUp(false)
                        }
                      }}
                      disabled={settingUp}
                      className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 justify-center inline-flex items-center gap-2 px-4 py-2 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                    >
                      {settingUp ? (
                        <>
                          <Loader2 size={16} className="animate-spin" />
                          {t('chartOfAccounts.settingUp')}
                        </>
                      ) : (
                        <>
                          <Sparkles size={16} />
                          {t('chartOfAccounts.setupDefaultAccounts')}
                        </>
                      )}
                    </button>
                  </div>
                </td>
              </tr>
            ) : (
              accounts.map((account) => (
                <AccountTreeNode
                  key={account.id}
                  account={account}
                  depth={0}
                  expandedIds={expandedIds}
                  toggleExpand={toggleExpand}
                  onEdit={handleEdit}
                  onDelete={setDeleteAccount}
                  search={search}
                  currency={currency}
                  tenantSlug={tenantSlug}
                  accountTypeLabels={accountTypeLabels}
                />
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Add/Edit Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-[var(--pp-overlay)] flex items-center justify-center z-50">
          <div className="bg-pp-surface rounded shadow-xl w-full max-w-md p-6">
            <h2 className="text-lg font-semibold text-pp-fg mb-4">
              {editingAccount ? t('chartOfAccounts.editTitle') : t('chartOfAccounts.addTitle')}
            </h2>
            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('chartOfAccounts.accountNameLabel')}
                </label>
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className={inputClass}
                  placeholder={t('chartOfAccounts.accountNamePlaceholder')}
                  required
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('chartOfAccounts.accountNumberLabel')}
                </label>
                <input
                  type="text"
                  value={form.accountNumber}
                  onChange={(e) => setForm({ ...form, accountNumber: e.target.value })}
                  className={inputClass}
                  placeholder={t('chartOfAccounts.accountNumberPlaceholder')}
                  required
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('chartOfAccounts.rootTypeLabel')}
                </label>
                <select
                  value={form.rootType}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      rootType: e.target.value as Account['rootType'],
                      accountType: '',
                      parentId: '',
                    })
                  }
                  className={selectClass}
                >
                  {rootTypes.map((rt) => (
                    <option key={rt} value={rt}>
                      {rootTypeLabels[rt] || rt}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('chartOfAccounts.accountTypeLabel')}
                </label>
                <select
                  value={form.accountType}
                  onChange={(e) => setForm({ ...form, accountType: e.target.value })}
                  className={selectClass}
                  required
                >
                  <option value="">{t('chartOfAccounts.selectAccountType')}</option>
                  {(accountTypes[form.rootType] || []).map((at) => (
                    <option key={at} value={at}>
                      {accountTypeLabels[at] || at}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('chartOfAccounts.parentAccountLabel')}
                </label>
                <select
                  value={form.parentId}
                  onChange={(e) => {
                    const parentId = e.target.value
                    const parent = flatAccounts.find(a => a.id === parentId)
                    setForm({
                      ...form,
                      parentId,
                      ...(parent ? { accountType: parent.accountType } : {}),
                    })
                  }}
                  className={selectClass}
                >
                  <option value="">{t('chartOfAccounts.noneRootLevel')}</option>
                  {parentOptions.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.accountNumber} - {a.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="isGroup"
                  checked={form.isGroup}
                  onChange={(e) => setForm({ ...form, isGroup: e.target.checked })}
                  className="w-4 h-4 rounded border-pp-border-strong text-pp-primary focus:ring-pp-ring"
                />
                <label htmlFor="isGroup" className="text-sm text-pp-fg-soft">
                  {t('chartOfAccounts.isGroupLabel')}
                </label>
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('chartOfAccounts.descriptionLabel')}
                </label>
                <textarea
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className={inputClass}
                  rows={2}
                  placeholder={t('chartOfAccounts.descriptionPlaceholder')}
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleCloseModal}
                  className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center px-4 py-2 text-sm border border-pp-border text-pp-fg-soft rounded hover:bg-pp-surface-2 transition-colors"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {saving && <Loader2 size={14} className="animate-spin" />}
                  {editingAccount ? t('common.update') : t('common.create')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirm */}
      <ConfirmModal
        isOpen={!!deleteAccount}
        onClose={() => setDeleteAccount(null)}
        onConfirm={handleDelete}
        title={t('chartOfAccounts.deleteTitle')}
        message={t('chartOfAccounts.deleteMessage', { name: deleteAccount?.name ?? '' })}
        confirmText={t('chartOfAccounts.deleteConfirmText')}
        variant="danger"
        processing={deleting}
      />
    </ListPageLayout>
  )
}

export default function ChartOfAccountsPage() {
  return (
    <CompanyScopeGuard>
      <ChartOfAccountsPageInner />
    </CompanyScopeGuard>
  )
}