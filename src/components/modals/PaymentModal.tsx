'use client'

import { useState, useEffect } from 'react'
import { moneyInputStep } from '@/lib/money'
import { displayMoney, moneyText } from '@/lib/utils/money-values'
import { useCurrency } from '@/hooks/useCurrency'
import { X, Banknote, CreditCard, Building2, Trash2, Clock } from 'lucide-react'
import { formatDate } from '@/lib/utils/date-format'

export type PaymentMethod = 'cash' | 'card' | 'bank_transfer'

// Payment history item
export interface PaymentHistoryItem {
  id: string
  amount: string | number
  method: PaymentMethod
  reference?: string | null
  createdAt: string
  createdByName?: string | null
  voided?: boolean
}

interface PaymentModalProps {
  isOpen: boolean
  onClose: () => void
  onSubmit: (payment: PaymentResult) => void
  /** Total amount to be paid */
  total: number
  /** Already paid amount (for partial payments) */
  paidAmount?: number
  /** Customer credit available (optional) */
  customerCredit?: number
  /** Title for the modal */
  title?: string
  /** Description or entity being paid */
  description?: string
  /** Show customer credit options */
  showCreditOptions?: boolean
  /** Allow overpayment for cash */
  allowOverpayment?: boolean
  /** Processing state */
  processing?: boolean
  /** Submit button text */
  submitText?: string
  /** Payment history for display */
  payments?: PaymentHistoryItem[]
  /** Callback to void a payment */
  onVoidPayment?: (paymentId: string) => void
}

export interface PaymentResult {
  method: PaymentMethod
  amount: number
  reference: string | null
  creditUsed: number
  overpaymentAction: 'return' | 'credit'
}

const paymentMethods: { value: PaymentMethod; label: string; icon: typeof Banknote }[] = [
  { value: 'cash', label: 'Cash', icon: Banknote },
  { value: 'card', label: 'Card', icon: CreditCard },
  { value: 'bank_transfer', label: 'Transfer', icon: Building2 },
]

export function PaymentModal({
  isOpen,
  onClose,
  onSubmit,
  total,
  paidAmount = 0,
  customerCredit = 0,
  title = 'Record Payment',
  description,
  showCreditOptions = true,
  allowOverpayment = true,
  processing = false,
  submitText = 'Record Payment',
  payments = [],
  onVoidPayment,
}: PaymentModalProps) {
  const { currency } = useCurrency()
  const [method, setMethod] = useState<PaymentMethod>('cash')
  const [amount, setAmount] = useState('')
  const [reference, setReference] = useState('')
  const [creditAmount, setCreditAmount] = useState('')
  const [overpaymentAction, setOverpaymentAction] = useState<'return' | 'credit'>('return')

  const remainingBalance = total - paidAmount
  const creditUsed = parseFloat(creditAmount) || 0
  const paymentAmount = parseFloat(amount) || 0
  const effectiveCredit = showCreditOptions ? Math.min(creditUsed, customerCredit, remainingBalance) : 0
  const amountAfterCredit = Math.max(0, remainingBalance - effectiveCredit)

  // For card/bank, cap at remaining amount. For cash, allow overpayment
  const effectivePayment = method === 'cash' && allowOverpayment
    ? paymentAmount
    : Math.min(paymentAmount, amountAfterCredit)

  const totalPayment = effectivePayment + effectiveCredit
  const overpayment = method === 'cash' && allowOverpayment
    ? Math.max(0, totalPayment - remainingBalance)
    : 0
  const balanceDue = Math.max(0, remainingBalance - totalPayment)

  // Reset form when modal opens (not when remainingBalance changes mid-session)
  useEffect(() => {
    if (isOpen) {
      setMethod('cash')
      setAmount(moneyText((total - paidAmount), currency))
      setReference('')
      setCreditAmount('')
      setOverpaymentAction('return')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen])

  function handleSubmit() {
    if (paymentAmount <= 0 && effectiveCredit <= 0) return

    onSubmit({
      method,
      amount: effectivePayment,
      reference: method !== 'cash' ? reference : null,
      creditUsed: effectiveCredit,
      overpaymentAction,
    })
  }

  function handleUseCredit() {
    const useAmount = Math.min(customerCredit, remainingBalance)
    setCreditAmount(moneyText(useAmount, currency))
    const remaining = remainingBalance - useAmount
    setAmount(remaining > 0 ? moneyText(remaining, currency) : '0')
  }

  if (!isOpen) return null

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[var(--pp-overlay)]">
      <div className="bg-pp-surface rounded shadow-xl w-full max-w-md mx-4 max-h-[90dvh] overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-pp-border">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button
            onClick={onClose}
            className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 hover:bg-pp-surface-2 rounded"
          >
            <X size={20} className="text-pp-fg-muted" />
          </button>
        </div>

        {/* Content */}
        <div className="p-4 overflow-y-auto flex-1 space-y-4">
          {/* Summary */}
          <div className="bg-pp-surface-2 rounded p-3">
            {description && (
              <div className="flex justify-between text-sm mb-1">
                <span>Description:</span>
                <span className="font-medium">{description}</span>
              </div>
            )}
            <div className="flex justify-between text-lg font-bold">
              <span>{paidAmount > 0 ? 'Balance Due:' : 'Total:'}</span>
              <span>{displayMoney(remainingBalance, currency)}</span>
            </div>
            {paidAmount > 0 && (
              <div className="flex justify-between text-sm text-pp-fg-muted">
                <span>Previously paid:</span>
                <span>{displayMoney(paidAmount, currency)}</span>
              </div>
            )}
          </div>

          {/* Payment History */}
          {payments.length > 0 && (
            <div>
              <div className="flex items-center gap-2 text-sm font-medium text-pp-fg-soft mb-2">
                <Clock size={14} />
                Payment History
              </div>
              <div className="space-y-2 max-h-32 overflow-y-auto">
                {payments.map((payment) => {
                  const amt = typeof payment.amount === 'string' ? parseFloat(payment.amount) : payment.amount
                  return (
                    <div
                      key={payment.id}
                      className={`flex items-center justify-between p-2 rounded bg-pp-surface-2 ${
                        payment.voided ? 'opacity-50' : ''
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span className="text-pp-fg-muted">
                          {payment.method === 'cash' && <Banknote size={16} />}
                          {payment.method === 'card' && <CreditCard size={16} />}
                          {payment.method === 'bank_transfer' && <Building2 size={16} />}
                        </span>
                        <div>
                          <div className={`text-sm font-medium ${payment.voided ? 'line-through' : ''}`}>
                            {displayMoney(amt, currency)}
                            {payment.voided && <span className="ms-2 text-pp-danger text-xs">(Voided)</span>}
                          </div>
                          <div className="text-xs text-pp-fg-muted">
                            {formatDate(payment.createdAt)}
                            {payment.reference && ` - ${payment.reference}`}
                          </div>
                        </div>
                      </div>
                      {onVoidPayment && !payment.voided && (
                        <button
                          onClick={() => onVoidPayment(payment.id)}
                          className="min-h-[44px] xl:min-h-0 min-w-[44px] xl:min-w-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center p-1 text-pp-danger hover:bg-pp-danger-soft rounded"
                          title="Void payment"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* Customer Credit */}
          {showCreditOptions && customerCredit > 0 && (
            <div className="bg-pp-success-soft border border-pp-success rounded p-3">
              <div className="flex justify-between items-center">
                <div>
                  <div className="text-sm font-medium text-pp-success">
                    Customer Credit Available
                  </div>
                  <div className="text-lg font-bold text-pp-success">
                    {displayMoney(customerCredit, currency)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleUseCredit}
                  className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center px-3 py-1 text-xs bg-pp-success text-pp-primary-fg rounded hover:brightness-95"
                >
                  Use Credit
                </button>
              </div>
              {effectiveCredit > 0 && (
                <div className="mt-2">
                  <label className="block text-sm font-medium mb-1 text-pp-success">
                    Credit to Use
                  </label>
                  <input
                    type="number"
                    step={moneyInputStep(currency)}
                    min="0"
                    max={Math.min(customerCredit, remainingBalance)}
                    value={creditAmount}
                    onChange={(e) => setCreditAmount(e.target.value)}
                    className="w-full px-3 py-2 border border-pp-success rounded focus:outline-none focus:ring-2 focus:ring-pp-ring"
                  />
                </div>
              )}
            </div>
          )}

          {/* Payment Method */}
          <div>
            <label className="block text-sm font-medium mb-1">
              Payment Method
            </label>
            <div className="grid grid-cols-3 gap-2">
              {paymentMethods.map(({ value, label, icon: Icon }) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setMethod(value)}
                  className={`min-h-[44px] xl:min-h-0 p-2 border rounded flex flex-col items-center gap-1 text-sm ${
                    method === value
                      ? 'border-pp-info bg-pp-info-soft text-pp-info'
                      : 'border-pp-border hover:bg-pp-surface-2'
                  }`}
                >
                  <Icon size={20} />
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Amount */}
          <div>
            <label className="block text-sm font-medium mb-1">
              Amount
            </label>
            <input
              type="number"
              step={moneyInputStep(currency)}
              min="0"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full px-3 py-2 border border-pp-border-strong rounded focus:outline-none focus:ring-2 focus:ring-pp-ring"
            />
          </div>

          {/* Reference - Only for Card and Bank Transfer */}
          {method !== 'cash' && (
            <div>
              <label className="block text-sm font-medium mb-1">
                Reference {method === 'card' ? '(Transaction ID)' : '(Transfer Ref)'}
              </label>
              <input
                type="text"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder={method === 'card' ? 'Card approval code...' : 'Bank reference...'}
                className="w-full px-3 py-2 border border-pp-border-strong rounded focus:outline-none focus:ring-2 focus:ring-pp-ring"
              />
            </div>
          )}

          {/* Overpayment Options (Cash only) */}
          {method === 'cash' && allowOverpayment && overpayment > 0 && (
            <div className="bg-pp-warning-soft border border-pp-warning rounded p-3">
              <p className="text-pp-warning text-sm font-medium mb-2">
                Overpayment: {displayMoney(overpayment, currency)}
              </p>
              <div className="flex gap-3">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="radio"
                    checked={overpaymentAction === 'return'}
                    onChange={() => setOverpaymentAction('return')}
                  />
                  <span className="text-sm">Return as change</span>
                </label>
                {showCreditOptions && (
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      checked={overpaymentAction === 'credit'}
                      onChange={() => setOverpaymentAction('credit')}
                    />
                    <span className="text-sm">Add to credit</span>
                  </label>
                )}
              </div>
            </div>
          )}

          {/* Payment Summary */}
          <div className="bg-pp-surface-2 rounded p-3 space-y-1">
            <div className="flex justify-between text-sm">
              <span>Payment:</span>
              <span>{displayMoney(effectivePayment, currency)}</span>
            </div>
            {effectiveCredit > 0 && (
              <div className="flex justify-between text-sm text-pp-success">
                <span>Credit Used:</span>
                <span>-{displayMoney(effectiveCredit, currency)}</span>
              </div>
            )}
            {overpayment > 0 && (
              <div className="flex justify-between text-sm text-pp-warning">
                <span>Change:</span>
                <span>{displayMoney(overpayment, currency)}</span>
              </div>
            )}
            <div className="flex justify-between font-bold pt-1 border-t border-pp-border">
              <span>{balanceDue > 0 ? 'Remaining Balance:' : 'Fully Paid'}</span>
              <span className={balanceDue > 0 ? 'text-pp-danger' : 'text-pp-success'}>
                {balanceDue > 0 ? displayMoney(balanceDue, currency) : displayMoney(totalPayment, currency)}
              </span>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex gap-2 justify-end p-4 border-t border-pp-border">
          <button
            onClick={onClose}
            className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center px-4 py-2 border border-pp-border rounded hover:bg-pp-surface-2"
          >
            Cancel
          </button>
          <button
            onClick={handleSubmit}
            disabled={processing || (paymentAmount <= 0 && effectiveCredit <= 0)}
            className="min-h-[44px] xl:min-h-0 max-xl:inline-flex max-xl:items-center max-xl:justify-center px-4 py-2 bg-pp-success text-pp-primary-fg rounded hover:brightness-95 disabled:opacity-50"
          >
            {processing ? 'Processing...' : submitText}
          </button>
        </div>
      </div>
    </div>
  )
}
