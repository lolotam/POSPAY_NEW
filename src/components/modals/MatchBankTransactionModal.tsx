'use client'

import { useTranslations } from 'next-intl'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useState, useEffect, useCallback } from 'react'
import { displayMoney } from '@/lib/utils/money-values'
import { X, Loader2, Search, Link2, CheckCircle2 } from 'lucide-react'
import { toast } from '@/components/ui/toast'
import { useDebouncedValue, useCurrency } from '@/hooks'

interface BankTransaction {
  id: string
  transactionDate: string
  description: string
  referenceNumber: string | null
  debit: string
  credit: string
  status: string
}

interface MatchCandidate {
  voucherType: string
  voucherId: string
  voucherNumber: string
  postingDate: string
  amount: number
  direction: string
  remarks: string
  partyName: string | null
  referenceNo: string | null
}

interface MatchBankTransactionModalProps {
  isOpen: boolean
  onClose: () => void
  onMatched: () => void
  bankAccountId: string
  transaction: BankTransaction | null
  hasLinkedAccount: boolean
}

export function MatchBankTransactionModal({
  isOpen,
  onClose,
  onMatched,
  bankAccountId,
  transaction,
  hasLinkedAccount,
}: MatchBankTransactionModalProps) {
  const t = useTranslations('accounting')

  const voucherTypeLabels: Record<string, string> = {
    payment_entry: t('matchBankTransactionModal.payment'),
    journal_entry: t('matchBankTransactionModal.journal'),
    sale: t('matchBankTransactionModal.sale'),
    purchase: t('matchBankTransactionModal.purchase'),
    refund: t('matchBankTransactionModal.refund'),
    stock_adjustment: t('matchBankTransactionModal.stockAdjustment'),
  }
  const moneyLocale = useMoneyLocale()
  const { currency } = useCurrency()
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 300)
  const [candidates, setCandidates] = useState<MatchCandidate[]>([])
  const [loading, setLoading] = useState(false)
  const [selectedCandidate, setSelectedCandidate] = useState<MatchCandidate | null>(null)
  const [matching, setMatching] = useState(false)

  const txnAmount = transaction
    ? Math.abs(parseFloat(transaction.debit || '0') - parseFloat(transaction.credit || '0'))
    : 0
  const txnDebit = parseFloat(transaction?.debit || '0')

  const fetchCandidates = useCallback(async () => {
    if (!isOpen || !transaction || !hasLinkedAccount) return

    setLoading(true)
    try {
      const params = new URLSearchParams({ pageSize: '50' })
      if (debouncedSearch) params.set('search', debouncedSearch)

      const res = await fetch(
        `/api/accounting/bank-accounts/${bankAccountId}/match-candidates?${params}`
      )
      if (res.ok) {
        const data = await res.json()
        setCandidates(data.data || [])
      } else {
        toast.error(t('matchBankTransactionModal.loadFailed'))
      }
    } catch {
      toast.error(t('matchBankTransactionModal.loadError'))
    } finally {
      setLoading(false)
    }
  }, [isOpen, transaction, hasLinkedAccount, bankAccountId, debouncedSearch, t])

  useEffect(() => {
    if (isOpen) {
      fetchCandidates()
    }
  }, [fetchCandidates, isOpen])

  useEffect(() => {
    if (!isOpen) {
      setSearch('')
      setCandidates([])
      setSelectedCandidate(null)
    }
  }, [isOpen])

  async function handleConfirmMatch() {
    if (!selectedCandidate || !transaction) return

    setMatching(true)
    try {
      const res = await fetch(
        `/api/accounting/bank-accounts/${bankAccountId}/transactions/${transaction.id}/match`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            voucherType: selectedCandidate.voucherType,
            voucherId: selectedCandidate.voucherId,
          }),
        }
      )

      if (res.ok) {
        toast.success(t('matchBankTransactionModal.matched'))
        onMatched()
        onClose()
      } else {
        const data = await res.json()
        toast.error(data.error || t('matchBankTransactionModal.matchFailed'))
      }
    } catch {
      toast.error(t('matchBankTransactionModal.matchError'))
    } finally {
      setMatching(false)
    }
  }

  function isExactMatch(candidate: MatchCandidate): boolean {
    return Math.abs(candidate.amount - txnAmount) < 0.01
  }

  if (!isOpen || !transaction) return null

  return (
    <div className="fixed inset-0 bg-[var(--pp-overlay)] flex items-center justify-center z-50">
      <div className="bg-pp-surface rounded shadow-xl w-full max-w-2xl max-h-[90dvh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-pp-border">
          <h2 className="text-lg font-semibold text-pp-fg">
            {t('matchBankTransactionModal.title')}
          </h2>
          <button
            onClick={onClose}
            className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-fg-muted hover:text-pp-fg-soft rounded"
          >
            <X size={18} />
          </button>
        </div>

        {/* Transaction details */}
        <div className="p-4 bg-pp-surface-2 border-b border-pp-border">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
            <div>
              <span className="text-pp-fg-muted text-xs">{t('matchBankTransactionModal.date')}</span>
              <p className="font-medium text-pp-fg">
                {new Date(transaction.transactionDate).toLocaleDateString()}
              </p>
            </div>
            <div className="col-span-2 md:col-span-1">
              <span className="text-pp-fg-muted text-xs">{t('matchBankTransactionModal.description')}</span>
              <p className="font-medium text-pp-fg truncate" title={transaction.description}>
                {transaction.description}
              </p>
            </div>
            <div>
              <span className="text-pp-fg-muted text-xs">{t('matchBankTransactionModal.amount')}</span>
              <p className={`font-semibold font-mono ${txnDebit > 0 ? 'text-pp-danger' : 'text-pp-success'}`}>
                {txnDebit > 0 ? '-' : '+'}{displayMoney(txnAmount, currency, { symbol: true, locale: moneyLocale })}
              </p>
            </div>
            {transaction.referenceNumber && (
              <div>
                <span className="text-pp-fg-muted text-xs">{t('matchBankTransactionModal.reference')}</span>
                <p className="font-medium text-pp-fg font-mono text-xs">
                  {transaction.referenceNumber}
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Search and candidates */}
        <div className="flex-1 overflow-hidden flex flex-col p-4">
          {!hasLinkedAccount ? (
            <div className="flex-1 flex items-center justify-center text-center">
              <div>
                <Link2 size={40} className="mx-auto mb-3 text-pp-fg-muted" />
                <p className="text-pp-fg-muted font-medium">
                  {t('matchBankTransactionModal.noLinkedAccount')}
                </p>
                <p className="text-sm text-pp-fg-muted mt-1">
                  {t('matchBankTransactionModal.linkAccount')}
                </p>
              </div>
            </div>
          ) : (
            <>
              {/* Search input */}
              <div className="relative mb-3">
                <Search size={16} className="absolute start-3 top-1/2 -translate-y-1/2 text-pp-fg-muted" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t('matchBankTransactionModal.search')}
                  className="w-full ps-9 pe-3 py-2 text-sm border border-pp-border-strong rounded bg-pp-surface text-pp-fg focus:outline-none focus:ring-1 focus:ring-pp-ring focus:border-pp-primary"
                />
              </div>

              {/* Candidates list */}
              <div className="flex-1 overflow-y-auto border border-pp-border rounded list-container-lg">
                {loading ? (
                  <div className="flex items-center justify-center py-12">
                    <Loader2 size={24} className="animate-spin text-pp-primary" />
                  </div>
                ) : candidates.length === 0 ? (
                  <div className="flex items-center justify-center py-12 text-center">
                    <div>
                      <p className="text-pp-fg-muted text-sm">
                        {debouncedSearch ? t('matchBankTransactionModal.noSearchResults') : t('matchBankTransactionModal.noUnmatchedEntries')}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="divide-y divide-pp-border">
                    {candidates.map((c) => {
                      const exact = isExactMatch(c)
                      const isSelected = selectedCandidate?.voucherId === c.voucherId
                      return (
                        <button
                          key={`${c.voucherType}:${c.voucherId}`}
                          type="button"
                          onClick={() => setSelectedCandidate(isSelected ? null : c)}
                          className={`min-h-[44px] xl:min-h-0 w-full text-start px-4 py-3 hover:bg-pp-surface-2 transition-colors ${
                            isSelected
                              ? 'bg-pp-info-soft ring-1 ring-inset ring-pp-ring'
                              : ''
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 mb-0.5">
                                <span className="font-medium text-sm text-pp-fg">
                                  {c.voucherNumber || c.voucherId.slice(0, 8)}
                                </span>
                                <span className="px-1.5 py-0.5 text-xs rounded bg-pp-surface-2 text-pp-fg-soft">
                                  {voucherTypeLabels[c.voucherType] || c.voucherType}
                                </span>
                                {exact && (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-xs rounded-full bg-pp-success-soft text-pp-success font-medium">
                                    <CheckCircle2 size={10} />
                                    {t('matchBankTransactionModal.exactMatch')}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-3 text-xs text-pp-fg-muted">
                                <span>{new Date(c.postingDate).toLocaleDateString()}</span>
                                {c.partyName && <span>{c.partyName}</span>}
                                {c.referenceNo && <span className="font-mono">{t('matchBankTransactionModal.referenceNumber', { reference: c.referenceNo })}</span>}
                              </div>
                              {c.remarks && (
                                <p className="text-xs text-pp-fg-muted mt-1 truncate">
                                  {c.remarks}
                                </p>
                              )}
                            </div>
                            <div className="text-end shrink-0">
                              <span className={`font-mono font-semibold text-sm ${
                                c.direction === 'debit'
                                  ? 'text-pp-danger'
                                  : 'text-pp-success'
                              }`}>
                                {c.direction === 'debit' ? '-' : '+'}{displayMoney(c.amount, currency, { symbol: true, locale: moneyLocale })}
                              </span>
                            </div>
                          </div>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex justify-end gap-2 p-4 border-t border-pp-border">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center px-4 py-2 text-sm border border-pp-border text-pp-fg-soft rounded hover:bg-pp-surface-2 transition-colors"
          >
            {t('matchBankTransactionModal.cancel')}
          </button>
          <button
            type="button"
            onClick={handleConfirmMatch}
            disabled={!selectedCandidate || matching}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {matching ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <Link2 size={14} />
            )}
            {t('matchBankTransactionModal.confirm')}
          </button>
        </div>
      </div>
    </div>
  )
}
