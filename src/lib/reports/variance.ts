import type { Formatting } from '@/i18n/formatting'
import { absMoney, compareMoney, subMoney, type MoneyInput } from '@/lib/money'

export function reportVariance(
  current: MoneyInput,
  comparison: MoneyInput,
  currency: string,
  formatting: Formatting,
) {
  const difference = subMoney(current, comparison, currency)
  const direction = compareMoney(difference, '0', currency)
  const baseline = Number(absMoney(comparison, currency))
  const sign = direction > 0 ? '+' : ''
  return {
    direction,
    amount: sign + formatting.formatMoney(difference, { currency, symbol: true }),
    percent: baseline === 0 ? '-' : sign + formatting.formatPercent(Number(difference) / baseline, {
      ratio: true,
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }),
  }
}
