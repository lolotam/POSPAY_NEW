'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui-sdk/react/dialog'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { Radio, RadioGroup, RadioIndicator } from '@ui-sdk/react/radio'
import { Button } from '@/components/ui/button'
import { DeliveryRefusal, type DeliveryRefusalPayload } from '@/components/pos/DeliveryRefusal'
import { compareMoney, parseMoneyInput, roundMoney, subMoney, sumMoney } from '@/lib/money'
import { displayMoney, moneyText } from '@/lib/utils/money-values'
import { Plus, Trash2 } from 'lucide-react'
import { ServiceChargeRow, type ServiceChargeView } from '@/components/restaurant/ServiceChargeRow'

/** The money tenders a bill can be settled with in the Orders drawer (B9). */
export const DRAWER_TENDER_METHODS = ['cash', 'card', 'knet', 'bank_transfer'] as const

export type DrawerTenderMethod = (typeof DRAWER_TENDER_METHODS)[number]

/** One tender the cashier chose. */
export interface DrawerTender {
  method: DrawerTenderMethod
  /** The amount as it was typed. */
  amount: string
}

interface OrderSettleDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The total of the bill, in exact decimal text. */
  total: string
  currency: string
  /** Station 5.2: the accepted service evidence shown with the total. */
  serviceCharge?: ServiceChargeView | null
  processing: boolean
  onConfirm: (tenders: { method: string; amount: string }[]) => void
  /** The delivery refusal of the last settlement attempt (FR-020–FR-022). */
  refusal?: DeliveryRefusalPayload | null
  onRetry?: () => void
  onEdit?: () => void
}

export function OrderSettleDialog({
  open,
  onOpenChange,
  total,
  currency,
  serviceCharge,
  processing,
  onConfirm,
  refusal = null,
  onRetry,
  onEdit,
}: OrderSettleDialogProps) {
  const t = useTranslations('restaurant')
  const totalText = moneyText(total, currency)
  const zeroText = roundMoney('0', currency)
  // B9: a bill of zero takes no money. The order still completes and its goods
  // still leave the stock, so the dialog offers no tender at all for it.
  const isZeroBill = compareMoney(totalText, zeroText, currency) <= 0
  const [tenders, setTenders] = useState<DrawerTender[]>([{ method: 'cash', amount: totalText }])

  // Every opening starts with the whole bill in cash, the way the POS does.
  // The list is reset while the dialog opens, not in an effect.
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setTenders([{ method: 'cash', amount: moneyText(total, currency) }])
  }

  // B9: a typed amount is read the way the POS reads it: exact decimal text at
  // the decimals of the currency of the company. A value with more decimals
  // than the currency has is refused here, never rounded away (FR-017).
  const parsedAmounts = tenders.map((tender) => parseMoneyInput(tender.amount, currency))
  const everyAmountValid = parsedAmounts.every((parsed) => parsed.ok)
  const amounts = parsedAmounts.map((parsed) => (parsed.ok ? parsed.value : zeroText))
  const paidText = sumMoney(amounts, currency)
  const nonCashText = sumMoney(
    tenders
      .map((tender, index) => ({ tender, parsed: parsedAmounts[index] }))
      .filter(({ tender }) => tender.method !== 'cash')
      .map(({ parsed }) => (parsed.ok ? parsed.value : zeroText)),
    currency,
  )
  const remainingText = compareMoney(subMoney(totalText, paidText, currency), zeroText, currency) > 0
    ? subMoney(totalText, paidText, currency)
    : zeroText
  const changeText = compareMoney(subMoney(paidText, totalText, currency), zeroText, currency) > 0
    ? subMoney(paidText, totalText, currency)
    : zeroText
  const everyTenderPositive = amounts.every((amount) => compareMoney(amount, zeroText, currency) > 0)
  const covers = compareMoney(paidText, totalText, currency) >= 0
  // The rule of the POS: only the cash may be handed over too much.
  const overTendered = compareMoney(nonCashText, totalText, currency) > 0
  const canConfirm = isZeroBill
    ? !processing && !refusal
    : everyAmountValid && everyTenderPositive && covers && !overTendered && !processing && !refusal

  const updateTender = (index: number, patch: Partial<DrawerTender>) => {
    setTenders((current) => current.map((tender, i) => (i === index ? { ...tender, ...patch } : tender)))
  }

  // A new tender takes what is still due (PR #139), never the whole bill.
  const addTender = () => {
    setTenders((current) => [
      ...current,
      {
        method: 'card' as DrawerTenderMethod,
        amount: remainingText,
      },
    ])
  }

  const removeTender = (index: number) => {
    setTenders((current) => current.filter((_, i) => i !== index))
  }

  // What the confirm sends: the amounts as exact decimal text at the decimals
  // of the currency, the way the POS sends them.
  const confirmedTenders = tenders.map((tender, index) => {
    const parsed = parsedAmounts[index]
    return { method: tender.method as string, amount: parsed.ok ? parsed.value : zeroText }
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogBackdrop className="fixed inset-0 z-50 bg-[color:var(--pp-overlay)]" />
      <DialogContent className="fixed inset-x-0 bottom-0 z-50 mx-auto w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-t-xl bg-pp-surface p-4 text-pp-fg shadow-xl sm:bottom-auto sm:top-1/2 sm:-translate-y-1/2 sm:rounded-xl">
        <div className="space-y-4">
          <div className="space-y-1">
            <DialogTitle className="text-base font-semibold">{t('drawer.settle.title')}</DialogTitle>
            <DialogDescription className="text-sm text-pp-fg-muted">
              {t('drawer.settle.description')}
            </DialogDescription>
          </div>

          <div className="flex items-center justify-between rounded bg-pp-surface-2 px-3 py-2 text-sm">
            <span className="text-pp-fg-muted">{t('drawer.settle.total')}</span>
            <span className="font-semibold tabular-nums"><bdi>{displayMoney(totalText, currency)}</bdi></span>
          </div>
          <ServiceChargeRow view={serviceCharge} className="rounded bg-pp-surface-2 px-3 py-2 text-sm" />

          {refusal && (
            <DeliveryRefusal
              refusal={refusal}
              currency={currency}
              onRetry={onRetry}
              onEdit={onEdit}
              retrying={processing}
            />
          )}

          {isZeroBill ? (
            <p className="rounded bg-pp-surface-2 px-3 py-2 text-sm text-pp-fg-muted">
              {t('drawer.settle.zeroBill')}
            </p>
          ) : (
            <>
              <div className="space-y-3">
                {tenders.map((tender, index) => (
                  <div key={index} className="space-y-2 rounded border border-pp-border p-3">
                    <Field>
                      <FieldLabel className="text-sm font-medium">{t('drawer.settle.method')}</FieldLabel>
                      <RadioGroup
                        value={tender.method}
                        onValueChange={(value) => updateTender(index, { method: value as DrawerTenderMethod })}
                        className="mt-1 flex flex-wrap gap-2"
                      >
                        {DRAWER_TENDER_METHODS.map((method) => (
                          <label
                            key={method}
                            className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded border border-pp-border px-3 py-2 text-sm"
                          >
                            <Radio value={method}>
                              <RadioIndicator />
                            </Radio>
                            {t(`drawer.settle.methods.${method}`)}
                          </label>
                        ))}
                      </RadioGroup>
                    </Field>

                    <Field>
                      <FieldLabel className="text-sm font-medium">{t('drawer.settle.amount')}</FieldLabel>
                      <Input
                        className="min-h-[44px] w-full rounded border border-pp-border px-3 py-2 text-sm tabular-nums"
                        inputMode="decimal"
                        dir="ltr"
                        value={tender.amount}
                        onChange={(event) => updateTender(index, { amount: event.target.value })}
                      />
                    </Field>

                    {tenders.length > 1 && (
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => removeTender(index)}
                        className="min-h-[44px] px-3 py-2 text-sm text-pp-danger"
                      >
                        <Trash2 size={16} aria-hidden="true" />
                        {t('drawer.settle.removeTender')}
                      </Button>
                    )}
                  </div>
                ))}
              </div>

              <Button
                type="button"
                variant="outline"
                onClick={addTender}
                className="min-h-[44px] w-full px-3 py-2 text-sm"
              >
                <Plus size={16} aria-hidden="true" />
                {t('drawer.settle.addTender')}
              </Button>

              <div className="space-y-1 text-sm">
                <div className="flex justify-between">
                  <span className="text-pp-fg-muted">{t('drawer.settle.remaining')}</span>
                  <span className="tabular-nums"><bdi>{displayMoney(remainingText, currency)}</bdi></span>
                </div>
                <div className="flex justify-between">
                  <span className="text-pp-fg-muted">{t('drawer.settle.change')}</span>
                  <span className="tabular-nums"><bdi>{displayMoney(changeText, currency)}</bdi></span>
                </div>
              </div>

              {!everyAmountValid && (
                <p role="alert" className="text-sm text-pp-danger">{t('drawer.settle.invalidAmount')}</p>
              )}
              {!covers && (
                <p role="alert" className="text-sm text-pp-danger">{t('drawer.settle.notCovered')}</p>
              )}
              {overTendered && (
                <p role="alert" className="text-sm text-pp-danger">{t('drawer.settle.overTender')}</p>
              )}
            </>
          )}

          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={processing}
              className="min-h-[44px] px-4 py-2 text-sm"
            >
              {t('drawer.settle.cancel')}
            </Button>
            <Button
              type="button"
              onClick={() => onConfirm(isZeroBill ? [] : confirmedTenders)}
              disabled={!canConfirm}
              className="min-h-[44px] bg-pp-success px-4 py-2 text-sm text-pp-primary-fg"
            >
              {processing ? t('drawer.processing') : t('drawer.settle.confirm')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}