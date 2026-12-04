'use client'

import { displayMoney, moneyText } from '@/lib/utils/money-values'
import { moneyInputStep } from '@/lib/money'
import { useCurrency } from '@/hooks/useCurrency'
import { DollarSign, CreditCard, Banknote } from 'lucide-react'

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

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: 'Cash',
  card: 'Card',
  bank_transfer: 'Bank Transfer',
  credit: 'Store Credit',
  gift_card: 'Gift Card',
  mobile_payment: 'Mobile Payment',
}

const PAYMENT_METHOD_ICONS: Record<string, React.ReactNode> = {
  cash: <Banknote size={18} />,
  card: <CreditCard size={18} />,
  bank_transfer: <DollarSign size={18} />,
  credit: <DollarSign size={18} />,
  gift_card: <CreditCard size={18} />,
  mobile_payment: <CreditCard size={18} />,
}

interface PaymentMethodReconciliationTableProps {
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
}: PaymentMethodReconciliationTableProps) {
  const { currency } = useCurrency()
  // Collect all payment methods from any source (openingBalances, salesByMethod, expectedAmounts)
  const allMethods = Array.from(new Set([
    ...Object.keys(breakdown.openingBalances || {}),
    ...Object.keys(breakdown.salesByMethod || {}),
    ...Object.keys(breakdown.expectedAmounts || {}),
  ]))

  // Transform breakdown into table rows
  const rows: PaymentReconciliationRow[] = allMethods.map((method) => {
    const salesData = breakdown.salesByMethod[method] || { sales: 0, returns: 0, netSales: 0, transactionCount: 0 }
    const expectedAmount = breakdown.expectedAmounts[method] || 0
    const actualAmount = actualAmounts[method] || 0
    const variance = actualAmount - expectedAmount

    return {
      paymentMethod: method,
      label: PAYMENT_METHOD_LABELS[method] || method,
      icon: PAYMENT_METHOD_ICONS[method] || <DollarSign size={18} />,
      openingBalance: breakdown.openingBalances[method] || 0,
      netSales: salesData.netSales,
      expectedAmount,
      actualAmount,
      variance,
    }
  })

  // Calculate totals
  const totals = rows.reduce(
    (acc, row) => ({
      openingBalance: acc.openingBalance + row.openingBalance,
      netSales: acc.netSales + row.netSales,
      expectedAmount: acc.expectedAmount + row.expectedAmount,
      actualAmount: acc.actualAmount + row.actualAmount,
      variance: acc.variance + row.variance,
    }),
    { openingBalance: 0, netSales: 0, expectedAmount: 0, actualAmount: 0, variance: 0 }
  )

  return (
    <div className="space-y-4">
      <div className="overflow-x-auto rounded border border-pp-border">
        <table className="w-full">
          <thead className="bg-pp-surface-2">
            <tr>
              <th className="text-start p-3 text-sm font-medium text-pp-fg-muted">
                Payment Method
              </th>
              <th className="text-end p-3 text-sm font-medium text-pp-fg-muted">
                Opening Balance
              </th>
              <th className="text-end p-3 text-sm font-medium text-pp-fg-muted">
                Net Sales
              </th>
              <th className="text-end p-3 text-sm font-medium text-pp-fg-muted">
                Expected
              </th>
              <th className="text-end p-3 text-sm font-medium text-pp-fg-muted">
                Actual
              </th>
              <th className="text-end p-3 text-sm font-medium text-pp-fg-muted">
                Variance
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
                    <div className="relative">
                      <span className="absolute start-2 top-1/2 -translate-y-1/2 text-pp-fg-muted text-sm">
                        $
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
                        className="w-32 ps-6 pe-2 py-1.5 border rounded text-sm focus:outline-none focus:ring-2 focus:ring-pp-ring"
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
                      Math.abs(row.variance) < 0.01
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
              <td className="p-3 text-sm font-medium">Total</td>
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
                    Math.abs(totals.variance) < 0.01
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
          <div className="text-sm text-pp-primary mb-1">Opening Balance</div>
          <div className="text-xl font-bold">
            {displayMoney(totals.openingBalance, currency)}
          </div>
        </div>
        <div className="bg-pp-success-soft rounded p-4">
          <div className="text-sm text-pp-success mb-1">Net Sales</div>
          <div className="text-xl font-bold">
            {displayMoney(totals.netSales, currency)}
          </div>
        </div>
        <div className={`p-4 rounded ${
          Math.abs(totals.variance) < 0.01
            ? 'bg-pp-success-soft'
            : totals.variance > 0
            ? 'bg-pp-info-soft'
            : 'bg-pp-danger-soft'
        }`}>
          <div className="text-sm text-pp-fg-soft mb-1">Total Variance</div>
          <div className={`text-xl font-bold ${
            Math.abs(totals.variance) < 0.01
              ? 'text-pp-success'
              : totals.variance > 0
              ? 'text-pp-primary'
              : 'text-pp-danger'
          }`}>
            {totals.variance > 0 ? '+' : ''}
            {displayMoney(totals.variance, currency)}
          </div>
          {Math.abs(totals.variance) > 0.01 && (
            <div className="text-xs mt-1 text-pp-fg-soft">
              {totals.variance > 0 ? 'Overage' : 'Shortage'} detected
            </div>
          )}
        </div>
      </div>
    </div>
  )
}