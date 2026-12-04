'use client'

import { displayMoney, moneyText } from '@/lib/utils/money-values'
import { isZeroMoney, moneyInputStep, roundMoney, subMoney, sumMoney } from '@/lib/money'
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
  const openingMethods = Object.keys(breakdown.openingBalances || {})
  const activeMethods = Array.from(
    new Set([
      ...Object.entries(breakdown.salesByMethod || {})
        .filter(([, data]) => data.sales !== 0 || data.returns !== 0 || data.netSales !== 0 || data.transactionCount > 0)
        .map(([method]) => method),
      ...Object.entries(breakdown.expectedAmounts || {})
        .filter(([, amount]) => amount !== 0)
        .map(([method]) => method),
    ])
  ).filter((method) => method !== 'credit')
  const selectedMethods = openingMethods.length > 0 ? openingMethods : activeMethods

  // Transform breakdown into table rows
  const rows: PaymentReconciliationRow[] = selectedMethods.map((method) => {
    const salesData = breakdown.salesByMethod[method] || { sales: 0, returns: 0, netSales: 0, transactionCount: 0 }
    const expectedAmount = Number(roundMoney(breakdown.expectedAmounts[method] ?? 0, currency))
    const actualAmount = Number(roundMoney(actualAmounts[method] ?? 0, currency))
    const variance = Number(subMoney(actualAmount, expectedAmount, currency))

    return {
      paymentMethod: method,
      label: PAYMENT_METHOD_LABELS[method] || method,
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
          isZeroMoney(totals.variance, currency)
            ? 'bg-pp-success-soft'
            : totals.variance > 0
            ? 'bg-pp-info-soft'
            : 'bg-pp-danger-soft'
        }`}>
          <div className="text-sm text-pp-fg-soft mb-1">Total Variance</div>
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
              {totals.variance > 0 ? 'Overage' : 'Shortage'} detected
            </div>
          )}
        </div>
      </div>
    </div>
  )
}