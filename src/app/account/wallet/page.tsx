'use client'

import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useState, useCallback } from 'react'
import { useRealtimeData } from '@/hooks'
import { useTranslations } from 'next-intl'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'
import {
  Wallet,
  ArrowUpRight,
  ArrowDownRight,
  Clock,
  Loader2,
  TrendingUp,
  Sparkles
} from 'lucide-react'
import { Card } from '@/components/pospay/Card'
import { formatCurrencyWithSymbol } from '@/lib/utils/currency'

interface Transaction {
  id: string
  type: 'credit' | 'debit'
  amount: number
  description: string
  createdAt: string
  balanceAfter: number
}

export default function WalletPage() {
  const moneyLocale = useMoneyLocale()
  const t = useTranslations('account')
  const [balance, setBalance] = useState(0)
  const [currency, setCurrency] = useState(PLATFORM_BILLING_CURRENCY)
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [loading, setLoading] = useState(true)

  const fetchWallet = useCallback(async () => {
    try {
      const res = await fetch('/api/account/wallet')
      if (res.ok) {
        const data = await res.json()
        setBalance(data.balance || 0)
        setCurrency(data.currency || PLATFORM_BILLING_CURRENCY)
        setTransactions(data.transactions || [])
      }
    } catch (error) {
      console.error('Failed to fetch wallet:', error)
    } finally {
      setLoading(false)
    }
  }, [])

  // Real-time updates via WebSocket
  useRealtimeData(fetchWallet, { entityType: 'account-wallet' })

  const formatDate = (date: string) => {
    return new Date(date).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    })
  }

  const formatTime = (date: string) => {
    return new Date(date).toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
    })
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="w-8 h-8 animate-spin text-pp-fg-muted" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-pp-2xl font-semibold tracking-tight text-pp-fg">{t('wallet.title')}</h1>
        <p className="text-pp-sm text-pp-fg-muted mt-1">{t('wallet.subtitle')}</p>
      </div>

      {/* Asymmetric Split: Balanced Balance Hero Card | Transaction History */}
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)] items-start">
        {/* Balance Card */}
        <div className="account-hero-card p-6 relative overflow-hidden">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="account-hero-label account-hero-muted flex items-center gap-2 text-pp-xs font-medium mb-2">
                <Wallet className="w-4 h-4" />
                {t('wallet.availableBalance')}
              </div>
              <p className="text-pp-4xl font-semibold tracking-tight account-ledger-num">
                {formatCurrencyWithSymbol(balance, currency, moneyLocale)}
              </p>
              <p className="account-hero-muted text-pp-xs mt-2">
                {t('wallet.balanceHint')}
              </p>
            </div>
            <div className="w-11 h-11 bg-current/10 rounded-pp-lg flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
          </div>

          {/* Quick Stats */}
          <div className="grid grid-cols-2 gap-4 mt-6 pt-5 border-t border-current/15">
            <div>
              <div className="account-hero-muted text-pp-xs">{t('wallet.thisMonth')}</div>
              <div className="text-pp-lg font-semibold flex items-center gap-1.5 mt-1 account-ledger-num">
                {formatCurrencyWithSymbol(0, currency, moneyLocale)}
                <TrendingUp className="w-4 h-4 account-hero-positive shrink-0" />
              </div>
            </div>
            <div>
              <div className="account-hero-muted text-pp-xs">{t('wallet.totalTransactions')}</div>
              <div className="text-pp-lg font-semibold mt-1 account-ledger-num">{transactions.length}</div>
            </div>
          </div>
        </div>

        {/* Transaction History — Ledger Pro compact rows */}
        <Card className="p-0 overflow-hidden">
          <div className="account-card-header">
            <div className="flex items-center gap-3">
              <span className="account-icon-box account-icon-box-accent">
                <Clock className="w-4 h-4" />
              </span>
              <div>
                <h2 className="text-pp-lg font-semibold text-pp-fg">{t('wallet.transactionHistory')}</h2>
                <p className="text-pp-xs text-pp-fg-muted">{t('wallet.transactionCount', { count: transactions.length, countText: transactions.length })}</p>
              </div>
            </div>
          </div>

          {transactions.length === 0 ? (
            <div className="p-10 text-center">
              <div className="w-12 h-12 bg-pp-surface-2 rounded-pp-lg flex items-center justify-center mx-auto mb-3 text-pp-fg-muted">
                <Clock className="w-6 h-6" />
              </div>
              <p className="text-pp-sm text-pp-fg font-medium">{t('wallet.noTransactions')}</p>
              <p className="text-pp-xs text-pp-fg-muted mt-1">
                {t('wallet.noTransactionsHint')}
              </p>
            </div>
          ) : (
            <div className="account-ledger-list">
              {transactions.map((tx) => (
                <div key={tx.id} className="account-ledger-row flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-pp-md flex items-center justify-center shrink-0 ${
                        tx.type === 'credit'
                          ? 'bg-pp-success-soft text-pp-success'
                          : 'bg-pp-danger-soft text-pp-danger'
                      }`}
                    >
                      {tx.type === 'credit' ? (
                        <ArrowDownRight className="w-4 h-4" />
                      ) : (
                        <ArrowUpRight className="w-4 h-4" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="font-medium text-pp-fg truncate">{tx.description}</p>
                      <p className="text-pp-xs text-pp-fg-muted account-ledger-num">
                        {t('wallet.dateAtTime', {
                          date: formatDate(tx.createdAt),
                          time: formatTime(tx.createdAt),
                        })}
                      </p>
                    </div>
                  </div>
                  <div className="text-end shrink-0 account-ledger-num">
                    <p
                      className={`font-semibold ${
                        tx.type === 'credit' ? 'text-pp-success' : 'text-pp-danger'
                      }`}
                    >
                      {tx.type === 'credit' ? '+' : '-'}
                      {formatCurrencyWithSymbol(Math.abs(tx.amount), currency, moneyLocale)}
                    </p>
                    <p className="text-pp-xs text-pp-fg-muted">
                      {t('wallet.balanceLabel', {
                        amount: formatCurrencyWithSymbol(tx.balanceAfter, currency, moneyLocale),
                      })}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  )
}
