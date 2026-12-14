'use client'
import {LateSales,type LateSale} from '@/components/pos/LateSales'

import { displayMoney, moneyText } from '@/lib/utils/money-values'
import { resolveReconciledMethods } from '@/lib/utils/pos-calculations'
import { isZeroMoney, moneyInputStep, roundMoney, subMoney, sumMoney } from '@/lib/money'
import { useCurrency } from '@/hooks/useCurrency'
import { DollarSign, CreditCard, Banknote, Landmark } from 'lucide-react'
import { useTranslations } from 'next-intl'

export interface PaymentMethodBreakdown {
  openingBalances: Record<string, number>
  salesByMethod: Record<string, {
    sales: number
    returns: number
    netSales: number
    transactionCount: number
  }>
  expectedAmounts: Record<string, number>
  varianceByMethod: Record<string, number>
  totalVariance: number
}

export interface PaymentReconciliationRow {
  paymentMethod: string
  label: string
  icon: React.ReactNode
  openingBalance: number
  netSales: number
  expectedAmount: number
  actualAmount: number
  variance: number
}

const RECONCILIATION_PAYMENT_METHODS = [
  'cash',
  'card',
  'bank_transfer',
  'credit',
  'gift_card',
  'mobile_payment',
  'knet',
] as const

const PAYMENT_METHOD_ICONS: Record<string, React.ReactNode> = {
  cash: <Banknote size={18} />,
  card: <CreditCard size={18} />,
  bank_transfer: <DollarSign size={18} />,
  credit: <DollarSign size={18} />,
  gift_card: <CreditCard size={18} />,
  mobile_payment: <CreditCard size={18} />,
  knet: <Landmark size={18} />,
}

interface PaymentMethodReconciliationTableProps {
  lateSales?: LateSale[]
  breakdown: PaymentMethodBreakdown
  actualAmounts: Record<string, number>
  onActualAmountChange?: (paymentMethod: string, amount: number) => void
  readOnly?: boolean
}

export function PaymentMethodReconciliationTable({
  breakdown,
  actualAmounts,
  onActualAmountChange,
  readOnly = false,
  lateSales,
}: PaymentMethodReconciliationTableProps) {
  const { currency } = useCurrency()
  const t = useTranslations('posCheckout')
  const openingMethods = Object.keys(breakdown.openingBalances || {})
  // Station 3.4 (decision D1): a card or a KNET terminal that starts the
  // shift at zero has no opening balance, but the money it took is money the
  // shift has to give back at the close: the methods the shift was paid with
  // reconcile too, and so does the cash drawer when the shift took cash.
  const activityMethods = Object.entries(breakdown.salesByMethod || {})
    .filter(([, totals]) => totals.transactionCount > 0)
    .map(([method]) => method)

  // A tender the shift does not know keeps its raw code as its caption.
  const methodLabel = (method: string) =>
    (RECONCILIATION_PAYMENT_METHODS as readonly string[]).includes(method)
      ? t(`paymentMethods.shift.${method}` as Parameters<typeof t>[0])
      : method
  const selectedMethods = resolveReconciledMethods(openingMethods, activityMethods)

  // Transform breakdown into table rows
  const rows: PaymentReconciliationRow[] = selectedMethods.map((method) => {
    const salesData = breakdown.salesByMethod[method] || { sales: 0, returns: 0, netSales: 0, transactionCount: 0 }
    const expectedAmount = Number(roundMoney(breakdown.expectedAmounts[method] ?? 0, currency))
    const actualAmount = Number(roundMoney(actualAmounts[method] ?? 0, currency))
    const variance = Number(subMoney(actualAmount, expectedAmount, currency))

    return {
      paymentMethod: method,
      label: methodLabel(method),
      icon: PAYMENT_METHOD_ICONS[method] || <DollarSign size={18} />,
      openingBalance: Number(roundMoney(breakdown.openingBalances[method] ?? 0, currency)),
      netSales: Number(roundMoney(salesData.netSales, currency)),
      expectedAmount,
      actualAmount,
      variance,
    }
  })

  // Calculate totals
  const totals = {
    openingBalance: Number(sumMoney(rows.map((r) => r.openingBalance), currency)),
    netSales: Number(sumMoney(rows.map((r) => r.netSales), currency)),
    expectedAmount: Number(sumMoney(rows.map((r) => r.expectedAmount), currency)),
    actualAmount: Number(sumMoney(rows.map((r) => r.actualAmount), currency)),
    variance: Number(sumMoney(rows.map((r) => r.variance), currency)),
  }

  return (
    <div className="space-y-4">
      <div className="overflow-x-auto rounded border border-pp-border">
        <table className="w-full">
          <thead className="bg-pp-surface-2">
            <tr>
              <th className="text-start p-3 text-sm font-medium text-pp-fg-muted">
                {t('reconciliation.paymentMethod')}
              </th>
              <th className="text-end p-3 text-sm font-medium text-pp-fg-muted">
                {t('reconciliation.openingBalance')}
              </th>
              <th className="text-end p-3 text-sm font-medium text-pp-fg-muted">
                {t('reconciliation.netSales')}
              </th>
              <th className="text-end p-3 text-sm font-medium text-pp-fg-muted">
                {t('reconciliation.expected')}
              </th>
              <th className="text-end p-3 text-sm font-medium text-pp-fg-muted">
                {t('reconciliation.actual')}
              </th>
              <th className="text-end p-3 text-sm font-medium text-pp-fg-muted">
                {t('reconciliation.variance')}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-pp-border">
            {rows.map((row) => (
              <tr key={row.paymentMethod} className="hover:bg-pp-surface-2">
                <td className="p-3">
                  <div className="flex items-center gap-2">
                    <span className="text-pp-fg-muted">{row.icon}</span>
                    <span className="text-sm font-medium">{row.label}</span>
                  </div>
                </td>
                <td className="p-3 text-end text-sm">
                  {displayMoney(row.openingBalance, currency)}
                </td>
                <td className="p-3 text-end text-sm">
                  {displayMoney(row.netSales, currency)}
                </td>
                <td className="p-3 text-end text-sm font-medium">
                  {displayMoney(row.expectedAmount, currency)}
                </td>
                <td className="p-3 text-end">
                  {readOnly ? (
                    <div className="text-sm font-medium">
                      {displayMoney(row.actualAmount, currency)}
                    </div>
                  ) : (
                    <div className="flex min-h-11 xl:min-h-0 items-center w-36 border rounded focus-within:ring-2 focus-within:ring-pp-ring">
                      {/* The prefix of the counted amount is the currency of the company, not a dollar sign (QA-016).
                          It stands in the flow of the field, beside the digits, so a code of three letters
                          never covers what the cashier types. */}
                      <span className="ps-2.5 pe-1.5 text-pp-fg-muted text-sm select-none shrink-0">
                        {currency}
                      </span>
                      <input
                        type="number"
                        value={row.actualAmount || ''}
                        onChange={(e) =>
                          onActualAmountChange?.(
                            row.paymentMethod,
                            parseFloat(e.target.value) || 0
                          )
                        }
                        className="min-w-0 flex-1 py-1.5 pe-2 border-0 bg-transparent text-sm focus:outline-none focus:ring-0"
                        placeholder={moneyText(0, currency)}
                        min="0"
                        step={moneyInputStep(currency)}
                      />
                    </div>
                  )}
                </td>
                <td className="p-3 text-end">
                  <div
                    className={`text-sm font-medium ${
                      isZeroMoney(row.variance, currency)
                        ? 'text-pp-success'
                        : row.variance > 0
                        ? 'text-pp-primary'
                        : 'text-pp-danger'
                    }`}
                  >
                    {row.variance > 0 ? '+' : ''}
                    {displayMoney(row.variance, currency)}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-pp-surface-2 border-t border-pp-border">
            <tr>
              <td className="p-3 text-sm font-medium">{t('reconciliation.total')}</td>
              <td className="p-3 text-end text-sm font-medium">
                {displayMoney(totals.openingBalance, currency)}
              </td>
              <td className="p-3 text-end text-sm font-medium">
                {displayMoney(totals.netSales, currency)}
              </td>
              <td className="p-3 text-end text-sm font-medium">
                {displayMoney(totals.expectedAmount, currency)}
              </td>
              <td className="p-3 text-end text-sm font-medium">
                {displayMoney(totals.actualAmount, currency)}
              </td>
              <td className="p-3 text-end">
                <div
                  className={`text-sm font-medium ${
                    isZeroMoney(totals.variance, currency)
                      ? 'text-pp-success'
                      : totals.variance > 0
                      ? 'text-pp-primary'
                      : 'text-pp-danger'
                  }`}
                >
                  {totals.variance > 0 ? '+' : ''}
                  {displayMoney(totals.variance, currency)}
                </div>
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-pp-info-soft rounded p-4">
          <div className="text-sm text-pp-primary mb-1">{t('reconciliation.openingBalance')}</div>
          <div className="text-xl font-bold">
            {displayMoney(totals.openingBalance, currency)}
          </div>
        </div>
        <div className="bg-pp-success-soft rounded p-4">
          <div className="text-sm text-pp-success mb-1">{t('reconciliation.netSales')}</div>
          <div className="text-xl font-bold">
            {displayMoney(totals.netSales, currency)}
          </div>
        </div>
        <div className={`p-4 rounded ${
          isZeroMoney(totals.variance, currency)
            ? 'bg-pp-success-soft'
            : totals.variance > 0
            ? 'bg-pp-info-soft'
            : 'bg-pp-danger-soft'
        }`}>
          <div className="text-sm text-pp-fg-soft mb-1">{t('reconciliation.totalVariance')}</div>
          <div className={`text-xl font-bold ${
            isZeroMoney(totals.variance, currency)
              ? 'text-pp-success'
              : totals.variance > 0
              ? 'text-pp-primary'
              : 'text-pp-danger'
          }`}>
            {totals.variance > 0 ? '+' : ''}
            {displayMoney(totals.variance, currency)}
          </div>
          {!isZeroMoney(totals.variance, currency) && (
            <div className="text-xs mt-1 text-pp-fg-soft">
              {totals.variance > 0 ? t('reconciliation.overageDetected') : t('reconciliation.shortageDetected')}
            </div>
          )}
        </div>
      </div>
      <LateSales entries={lateSales}/>
    </div>
  )
}