'use client'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { displayMoney } from '@/lib/utils/money-values'
import { useRouter } from 'next/navigation'
import { Plus, Loader2, Landmark, CheckCircle } from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { usePaginatedData, useCurrency } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Pagination } from '@/components/ui'
import { useCompany } from '@/components/providers/CompanyContextProvider'

interface CoAAccount {
  id: string
  name: string
  accountNumber: string
}

interface BankAccount {
  id: string
  accountName: string
  bankName: string | null
  accountNumber: string | null
  branchCode: string | null
  iban: string | null
  swiftCode: string | null
  accountId: string | null
  coaAccount: CoAAccount | null
  balance: string
  isDefault: boolean
  isActive: boolean
  createdAt: string
}

const emptyForm = {
  accountName: '',
  bankName: '',
  accountNumber: '',
  branchCode: '',
  iban: '',
  swiftCode: '',
  isDefault: false,
}

function BankAccountsPageInner() {
  const moneyLocale = useMoneyLocale()
  const t = useTranslations('accountingDocs')

  // The stored status code stays untouched; only its display label is translated.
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
    unmatched: t('statuses.unmatched'),
    matched: t('statuses.matched'),
    reconciled: t('statuses.reconciled'),
  }

  const { tenantSlug } = useCompany()
  const { currency } = useCurrency()
  const router = useRouter()

  const [showModal, setShowModal] = useState(false)
  const [form, setForm] = useState(emptyForm)
  const [saving, setSaving] = useState(false)

  const {
    data: bankAccounts,
    pagination,
    loading,
    search,
    setSearch,
    setPage,
    setPageSize,
    refresh,
  } = usePaginatedData<BankAccount>({
    endpoint: '/api/accounting/bank-accounts',
    entityType: 'bank-account',
    storageKey: 'bank-accounts-page-size',
  })

  function handleAdd() {
    setForm(emptyForm)
    setShowModal(true)
  }

  function handleCloseModal() {
    setShowModal(false)
    setForm(emptyForm)
  }

  function handleRowClick(account: BankAccount) {
    router.push(`/c/${tenantSlug}/accounting/bank-accounts/${account.id}`)
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (!form.accountName.trim()) {
      toast.error(t('bankAccounts.nameRequired'))
      return
    }

    setSaving(true)
    try {
      const body = {
        accountName: form.accountName.trim(),
        bankName: form.bankName.trim() || null,
        accountNumber: form.accountNumber.trim() || null,
        branchCode: form.branchCode.trim() || null,
        iban: form.iban.trim() || null,
        swiftCode: form.swiftCode.trim() || null,
        isDefault: form.isDefault,
      }

      const res = await fetch('/api/accounting/bank-accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })

      if (res.ok) {
        toast.success(t('bankAccounts.created'))
        handleCloseModal()
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || t('bankAccounts.createFailed'))
      }
    } catch {
      toast.error(t('bankAccounts.createError'))
    } finally {
      setSaving(false)
    }
  }

  const inputClass =
    'w-full min-h-[44px] xl:min-h-0 border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-primary'

  if (loading && bankAccounts.length === 0) {
    return <PageLoading text={t('bankAccounts.loading')} />
  }

  return (
    <ListPageLayout
      module={t('common.module')}
      moduleHref="/accounting"
      title={t('bankAccounts.title')}
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder={t('bankAccounts.searchPlaceholder')}
      actionContent={
        <button
          onClick={handleAdd}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          {t('bankAccounts.addAccount')}
        </button>
      }
    >
      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">{t('bankAccounts.caption')}</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('bankAccounts.accountNameColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('bankAccounts.bankNameColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('bankAccounts.accountNumberColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('bankAccounts.linkedCoaColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-end text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('bankAccounts.balanceColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('bankAccounts.defaultColumn')}
              </th>
              <th scope="col" className="px-3 py-2.5 text-start text-[11px] font-medium text-pp-fg-soft whitespace-nowrap sm:px-4 sm:py-3 sm:text-sm">
                {t('bankAccounts.statusColumn')}
              </th>
            </tr>
          </thead>
          <tbody>
            {bankAccounts.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-12 text-center text-pp-fg-muted">
                  <Landmark size={40} className="mx-auto mb-3 text-pp-fg-muted" />
                  <p className="font-medium">{t('bankAccounts.empty')}</p>
                  <p className="text-sm mt-1">{t('bankAccounts.emptyHint')}</p>
                </td>
              </tr>
            ) : (
              bankAccounts.map((account) => {
                const balance = parseFloat(account.balance || '0')
                const status = account.isActive ? 'active' : 'inactive'
                return (
                  <tr
                    key={account.id}
                    onClick={() => handleRowClick(account)}
                    className="border-t border-pp-border hover:bg-pp-surface-2 transition-colors cursor-pointer"
                  >
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm">
                      <div className="flex items-center gap-2">
                        <Landmark size={16} className="text-pp-primary flex-shrink-0" />
                        <span className="font-medium text-pp-fg">
                          {account.accountName}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft">
                      {account.bankName || '-'}
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft font-mono">
                      <bdi dir="ltr">{account.accountNumber || '-'}</bdi>
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-pp-fg-soft">
                      {account.coaAccount ? (
                        <span>
                          <span className="font-mono text-xs text-pp-fg-muted me-1">
                            <bdi dir="ltr">{account.coaAccount.accountNumber}</bdi>
                          </span>
                          {account.coaAccount.name}
                        </span>
                      ) : (
                        <span className="text-pp-fg-muted">-</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-end font-mono tabular-nums">
                      <span className={balance < 0 ? 'text-pp-danger' : 'text-pp-fg'}>
                        {displayMoney(balance, currency, { symbol: true, locale: moneyLocale })}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-start">
                      {account.isDefault && (
                        <CheckCircle size={16} className="inline-block text-pp-success" />
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-[12px] sm:px-4 sm:py-3 sm:text-sm text-start">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ${
                          statusColors[status] ?? 'bg-pp-surface-2 text-pp-fg-soft'
                        }`}
                      >
                        {statusLabels[status] ?? status}
                      </span>
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>

        <Pagination
          page={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          totalPages={pagination.totalPages}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
          className="border-t border-pp-border px-4"
        />
      </div>

      {/* Add Bank Account Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-[var(--pp-overlay)] flex items-center justify-center z-50">
          <div className="bg-pp-surface rounded shadow-xl w-full max-w-md p-6">
            <h2 className="text-lg font-semibold text-pp-fg mb-4">
              {t('bankAccounts.modalTitle')}
            </h2>
            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('bankAccounts.accountNameLabel')}
                </label>
                <input
                  type="text"
                  value={form.accountName}
                  onChange={(e) => setForm({ ...form, accountName: e.target.value })}
                  className={inputClass}
                  placeholder={t('bankAccounts.accountNamePlaceholder')}
                  required
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('bankAccounts.bankNameLabel')}
                </label>
                <input
                  type="text"
                  value={form.bankName}
                  onChange={(e) => setForm({ ...form, bankName: e.target.value })}
                  className={inputClass}
                  placeholder={t('bankAccounts.bankNamePlaceholder')}
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('bankAccounts.accountNumberLabel')}
                </label>
                <input
                  type="text"
                  value={form.accountNumber}
                  onChange={(e) => setForm({ ...form, accountNumber: e.target.value })}
                  className={inputClass}
                  placeholder={t('bankAccounts.accountNumberPlaceholder')}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                    {t('bankAccounts.branchCodeLabel')}
                  </label>
                  <input
                    type="text"
                    value={form.branchCode}
                    onChange={(e) => setForm({ ...form, branchCode: e.target.value })}
                    className={inputClass}
                    placeholder={t('bankAccounts.branchCodePlaceholder')}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                    {t('bankAccounts.swiftCodeLabel')}
                  </label>
                  <input
                    type="text"
                    value={form.swiftCode}
                    onChange={(e) => setForm({ ...form, swiftCode: e.target.value })}
                    className={inputClass}
                    placeholder={t('bankAccounts.swiftCodePlaceholder')}
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  {t('bankAccounts.ibanLabel')}
                </label>
                <input
                  type="text"
                  value={form.iban}
                  onChange={(e) => setForm({ ...form, iban: e.target.value })}
                  className={inputClass}
                  placeholder={t('bankAccounts.ibanPlaceholder')}
                />
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="isDefault"
                  checked={form.isDefault}
                  onChange={(e) => setForm({ ...form, isDefault: e.target.checked })}
                  className="w-4 h-4 rounded border-pp-border-strong text-pp-primary focus:ring-pp-ring"
                />
                <label htmlFor="isDefault" className="text-sm text-pp-fg-soft">
                  {t('bankAccounts.setDefaultLabel')}
                </label>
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
                  {t('bankAccounts.createAction')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </ListPageLayout>
  )
}

export default function BankAccountsPage() {
  return (
    <CompanyScopeGuard>
      <BankAccountsPageInner />
    </CompanyScopeGuard>
  )
}