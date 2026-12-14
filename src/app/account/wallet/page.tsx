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
        <Loader2 className="w-8 h-8 animate-spin text-gray-400 dark:text-gray-500" />
      </div>
    )
  }

  return (
    <div className="space-y-8">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('wallet.title')}</h1>
        <p className="text-gray-500 dark:text-gray-400 mt-1">{t('wallet.subtitle')}</p>
      </div>

      {/* Balance Card */}
      <div className="bg-gradient-to-br from-gray-900 via-gray-800 to-gray-900 rounded-3xl p-8 text-white relative overflow-hidden">
        {/* Decorative elements */}
        <div className="absolute top-0 end-0 w-64 h-64 bg-white/5 rounded-full -translate-y-1/2 translate-x-1/2"></div>
        <div className="absolute bottom-0 start-0 w-48 h-48 bg-white/5 rounded-full translate-y-1/2 -translate-x-1/2"></div>

        <div className="relative flex items-start justify-between">
          <div>
            <div className="flex items-center gap-2 text-gray-400 text-sm font-medium mb-2">
              <Wallet className="w-4 h-4" />
              {t('wallet.availableBalance')}
            </div>
            <p className="text-5xl font-bold tracking-tight">
              {formatCurrencyWithSymbol(balance, currency, moneyLocale)}
            </p>
            <p className="text-gray-400 text-sm mt-3">
              {t('wallet.balanceHint')}
            </p>
          </div>
          <div className="w-16 h-16 bg-white/10 rounded-2xl flex items-center justify-center backdrop-blur-sm">
            <Sparkles className="w-8 h-8" />
          </div>
        </div>

        {/* Quick Stats */}
        <div className="relative grid grid-cols-2 gap-4 mt-8 pt-6 border-t border-white/10">
          <div>
            <div className="text-gray-400 text-sm">{t('wallet.thisMonth')}</div>
            <div className="text-xl font-semibold flex items-center gap-2 mt-1">
              {formatCurrencyWithSymbol(0, currency, moneyLocale)}
              <TrendingUp className="w-4 h-4 text-green-400" />
            </div>
          </div>
          <div>
            <div className="text-gray-400 text-sm">{t('wallet.totalTransactions')}</div>
            <div className="text-xl font-semibold mt-1">{transactions.length}</div>
          </div>
        </div>
      </div>


      {/* Transaction History */}
      <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 overflow-hidden">
        <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-purple-100 dark:bg-purple-900/30 rounded-md flex items-center justify-center">
              <Clock className="w-5 h-5 text-purple-600 dark:text-purple-400" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{t('wallet.transactionHistory')}</h2>
              <p className="text-sm text-gray-500 dark:text-gray-400">{t('wallet.transactionCount', { count: transactions.length, countText: transactions.length })}</p>
            </div>
          </div>
        </div>

        {transactions.length === 0 ? (
          <div className="p-12 text-center">
            <div className="w-16 h-16 bg-gray-100 dark:bg-gray-700 rounded-2xl flex items-center justify-center mx-auto mb-4">
              <Clock className="w-8 h-8 text-gray-300 dark:text-gray-500" />
            </div>
            <p className="text-gray-500 dark:text-gray-400 font-medium">{t('wallet.noTransactions')}</p>
            <p className="text-sm text-gray-400 dark:text-gray-500 mt-1">
              {t('wallet.noTransactionsHint')}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-gray-100 dark:divide-gray-700">
            {transactions.map((tx) => (
              <div key={tx.id} className="px-6 py-4 flex items-center justify-between hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors">
                <div className="flex items-center gap-4">
                  <div
                    className={`w-12 h-12 rounded-md flex items-center justify-center ${
                      tx.type === 'credit' ? 'bg-green-100 dark:bg-green-900/30' : 'bg-red-100 dark:bg-red-900/30'
                    }`}
                  >
                    {tx.type === 'credit' ? (
                      <ArrowDownRight className="w-6 h-6 text-green-600 dark:text-green-400" />
                    ) : (
                      <ArrowUpRight className="w-6 h-6 text-red-600 dark:text-red-400" />
                    )}
                  </div>
                  <div>
                    <p className="font-medium text-gray-900 dark:text-white">{tx.description}</p>
                    <p className="text-sm text-gray-500 dark:text-gray-400">
                      {t('wallet.dateAtTime', {
                        date: formatDate(tx.createdAt),
                        time: formatTime(tx.createdAt),
                      })}
                    </p>
                  </div>
                </div>
                <div className="text-end">
                  <p
                    className={`text-lg font-semibold ${
                      tx.type === 'credit' ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {tx.type === 'credit' ? '+' : '-'}
                    {formatCurrencyWithSymbol(Math.abs(tx.amount), currency, moneyLocale)}
                  </p>
                  <p className="text-sm text-gray-500 dark:text-gray-400">
                    {t('wallet.balanceLabel', {
                      amount: formatCurrencyWithSymbol(tx.balanceAfter, currency, moneyLocale),
                    })}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
