'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Wallet } from 'lucide-react'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'
import { formatCurrencyWithSymbol } from '@/lib/utils/currency'
import { cn } from '@/lib/utils'

/**
 * The wallet balance of the account, as a link to the wallet page.
 *
 * Wallet top-ups are paused, so it only shows the balance. There is no "Add"
 * link here.
 */
export function AccountWalletBalance({
  className,
  onNavigate,
}: {
  className?: string
  onNavigate?: () => void
}) {
  const moneyLocale = useMoneyLocale()
  const t = useTranslations('account')
  const [balance, setBalance] = useState(0)
  const [currency, setCurrency] = useState(PLATFORM_BILLING_CURRENCY)

  useEffect(() => {
    async function fetchWallet() {
      try {
        const res = await fetch('/api/account/wallet')
        if (res.ok) {
          const data = await res.json()
          setBalance(data.balance || 0)
          setCurrency(data.currency || PLATFORM_BILLING_CURRENCY)
        }
      } catch (error) {
        console.error('Failed to fetch wallet:', error)
      }
    }
    fetchWallet()
  }, [])

  return (
    <Link
      href="/account/wallet"
      onClick={onNavigate}
      title={t('sidebar.walletBalance')}
      className={cn(
        'flex min-h-[44px] items-center gap-[8px] rounded-pp-md px-[8px] text-pp-sm text-pp-fg-soft hover:bg-pp-surface-2 hover:text-pp-fg xl:min-h-[32px]',
        className,
      )}
    >
      <Wallet aria-hidden="true" className="size-[16px] shrink-0" />
      <span className="text-pp-xs text-pp-fg-muted">{t('sidebar.walletBalance')}</span>
      <span className="font-semibold tabular-nums text-pp-fg">
        {formatCurrencyWithSymbol(balance, currency, moneyLocale)}
      </span>
    </Link>
  )
}
