'use client'

import { useState } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { useRouter } from 'next/navigation'
import { Plus, Loader2, Landmark, CheckCircle } from 'lucide-react'
import { ListPageLayout } from '@/components/layout/ListPageLayout'
import { usePaginatedData, useCurrency } from '@/hooks'
import { toast } from '@/components/ui/toast'
import { PageLoading } from '@/components/ui/loading-spinner'
import { Pagination, StatusBadge } from '@/components/ui'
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

export default function BankAccountsPage() {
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
      toast.error('Account name is required')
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
        toast.success('Bank account created')
        handleCloseModal()
        refresh()
      } else {
        const data = await res.json()
        toast.error(data.error || 'Failed to create bank account')
      }
    } catch {
      toast.error('Error creating bank account')
    } finally {
      setSaving(false)
    }
  }

  const inputClass =
    'w-full border border-pp-border rounded px-3 py-2 text-sm bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-primary'

  if (loading && bankAccounts.length === 0) {
    return <PageLoading text="Loading bank accounts..." />
  }

  return (
    <ListPageLayout
      module="Accounting"
      moduleHref="/accounting"
      title="Bank Accounts"
      search={search}
      setSearch={setSearch}
      onRefresh={refresh}
      searchPlaceholder="Search bank accounts..."
      actionContent={
        <button
          onClick={handleAdd}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-3 py-1.5 bg-pp-primary text-pp-primary-fg text-sm font-medium rounded hover:bg-pp-primary-hover transition-colors"
        >
          <Plus size={16} />
          Add Bank Account
        </button>
      }
    >
      <div className="bg-pp-surface rounded border border-pp-border list-container-xl overflow-x-auto">
        <table className="w-full">
          <caption className="sr-only">Bank Accounts</caption>
          <thead className="bg-pp-surface-2 table-sticky-header">
            <tr>
              <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">
                Account Name
              </th>
              <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">
                Bank Name
              </th>
              <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">
                Account Number
              </th>
              <th scope="col" className="px-4 py-3 text-start text-sm font-medium text-pp-fg-soft">
                Linked CoA Account
              </th>
              <th scope="col" className="px-4 py-3 text-end text-sm font-medium text-pp-fg-soft">
                Balance
              </th>
              <th scope="col" className="px-4 py-3 text-center text-sm font-medium text-pp-fg-soft">
                Default
              </th>
              <th scope="col" className="px-4 py-3 text-center text-sm font-medium text-pp-fg-soft">
                Status
              </th>
            </tr>
          </thead>
          <tbody>
            {bankAccounts.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-12 text-center text-pp-fg-muted">
                  <Landmark size={40} className="mx-auto mb-3 text-pp-fg-muted" />
                  <p className="font-medium">No bank accounts found</p>
                  <p className="text-sm mt-1">Add your first bank account to get started.</p>
                </td>
              </tr>
            ) : (
              bankAccounts.map((account) => {
                const balance = parseFloat(account.balance || '0')
                return (
                  <tr
                    key={account.id}
                    onClick={() => handleRowClick(account)}
                    className="border-t border-pp-border hover:bg-pp-surface-2 transition-colors cursor-pointer"
                  >
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <Landmark size={16} className="text-pp-primary flex-shrink-0" />
                        <span className="font-medium text-pp-fg text-sm">
                          {account.accountName}
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg-soft">
                      {account.bankName || '-'}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg-soft font-mono">
                      {account.accountNumber || '-'}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-pp-fg-soft">
                      {account.coaAccount ? (
                        <span>
                          <span className="font-mono text-xs text-pp-fg-muted me-1">
                            {account.coaAccount.accountNumber}
                          </span>
                          {account.coaAccount.name}
                        </span>
                      ) : (
                        <span className="text-pp-fg-muted">-</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-sm text-end font-mono tabular-nums">
                      <span className={balance < 0 ? 'text-pp-danger' : 'text-pp-fg'}>
                        {displayMoney(balance, currency, { symbol: true })}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-center">
                      {account.isDefault && (
                        <CheckCircle size={16} className="inline-block text-pp-success" />
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-center">
                      <StatusBadge status={account.isActive ? 'active' : 'inactive'} />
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
              Add Bank Account
            </h2>
            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  Account Name *
                </label>
                <input
                  type="text"
                  value={form.accountName}
                  onChange={(e) => setForm({ ...form, accountName: e.target.value })}
                  className={inputClass}
                  placeholder="e.g. Business Current Account"
                  required
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  Bank Name
                </label>
                <input
                  type="text"
                  value={form.bankName}
                  onChange={(e) => setForm({ ...form, bankName: e.target.value })}
                  className={inputClass}
                  placeholder="e.g. Commercial Bank"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  Account Number
                </label>
                <input
                  type="text"
                  value={form.accountNumber}
                  onChange={(e) => setForm({ ...form, accountNumber: e.target.value })}
                  className={inputClass}
                  placeholder="e.g. 1234567890"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                    Branch Code
                  </label>
                  <input
                    type="text"
                    value={form.branchCode}
                    onChange={(e) => setForm({ ...form, branchCode: e.target.value })}
                    className={inputClass}
                    placeholder="e.g. 001"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                    SWIFT Code
                  </label>
                  <input
                    type="text"
                    value={form.swiftCode}
                    onChange={(e) => setForm({ ...form, swiftCode: e.target.value })}
                    className={inputClass}
                    placeholder="e.g. CABORKLX"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-pp-fg-soft mb-1">
                  IBAN
                </label>
                <input
                  type="text"
                  value={form.iban}
                  onChange={(e) => setForm({ ...form, iban: e.target.value })}
                  className={inputClass}
                  placeholder="e.g. LK12COMB0000001234567890"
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
                  Set as default bank account
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={handleCloseModal}
                  className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center px-4 py-2 text-sm border border-pp-border text-pp-fg-soft rounded hover:bg-pp-surface-2 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  {saving && <Loader2 size={14} className="animate-spin" />}
                  Create
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </ListPageLayout>
  )
}
