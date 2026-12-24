'use client'

import { useState, useSyncExternalStore } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox'
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '@ui-sdk/react/dialog'
import { Input } from '@ui-sdk/react/input'
import { useCanOverrideDelivery } from '@/hooks/usePermission'
import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { addMoney, roundMoney } from '@/lib/money'
import type { DeliveryExceptionRequest, DeliveryExceptionType } from '@/lib/pos/delivery/types'
import { strictDeliveryAmountSchema } from '@/lib/validation/schemas/restaurant-delivery'
import { displayMoney } from '@/lib/utils/money-values'
import type { DeliveryQuoteData } from './DeliveryQuote'

type Props = {
  quote: DeliveryQuoteData
  onPrepare?: () => void
  onConfirm?: (request: DeliveryExceptionRequest, fee: string) => void
}

function subscribe(listener: () => void) {
  window.addEventListener('online', listener)
  window.addEventListener('offline', listener)
  return () => {
    window.removeEventListener('online', listener)
    window.removeEventListener('offline', listener)
  }
}

export function DeliveryExceptionDialog({ quote, onPrepare, onConfirm }: Props) {
  const allowed = useCanOverrideDelivery()
  const online = useSyncExternalStore(subscribe, () => navigator.onLine, () => false)
  const t = useTranslations('pos.deliveryException')
  if (!allowed || quote.policyMode !== 'governed' || !quote.exceptionReview) return null
  if (!online) return <p role="status">{t('offline')}</p>
  if (onPrepare) return (
    <Button type="button" className="min-h-11 px-3" onClick={() => { if (navigator.onLine) onPrepare() }}>
      {t('prepare')}
    </Button>
  )
  return onConfirm ? <Grant key={quote.quoteFingerprint} quote={quote} onConfirm={onConfirm} /> : null
}

function Grant({ quote, onConfirm }: Required<Pick<Props, 'quote' | 'onConfirm'>>) {
  const t = useTranslations('pos.deliveryException')
  const labels = useTranslations('pos.deliveryRefusal')
  const locale = useMoneyLocale()
  const [open, setOpen] = useState(false)
  const [types, select] = useState<DeliveryExceptionType[]>([])
  const [reason, setReason] = useState('')
  const [fee, setFee] = useState('')
  const { required, totalBeforeDelivery } = quote.exceptionReview!
  const { currency, ordinaryFee } = quote
  const choices: DeliveryExceptionType[] = ordinaryFee === null ? required : [...required, 'FEE_CHANGE']
  const replace = types.includes('FEE_CHANGE') || types.includes('OUT_OF_ZONE')
  const parsed = strictDeliveryAmountSchema(currency).safeParse(fee)
  const finalFee = replace ? (parsed.success ? roundMoney(parsed.data, currency) : null) : ordinaryFee
  const valid = types.length > 0 && required.every(type => types.includes(type)) &&
    reason.trim().length > 0 && reason.trim().length <= 500 && finalFee !== null &&
    (!replace || finalFee !== ordinaryFee)
  const money = (value: string | null) => value === null ? t('unknown') :
    displayMoney(value, currency, { symbol: true, locale })

  function toggle(next: boolean) {
    setOpen(next)
    select([])
    setReason('')
    setFee('')
  }

  return (
    <Dialog open={open} onOpenChange={toggle}>
      <DialogTrigger className="min-h-11 px-3 text-sm underline">{t('review')}</DialogTrigger>
      <DialogBackdrop className="fixed inset-0 bg-[var(--pp-overlay)]" />
      <DialogContent className="fixed inset-0 m-auto max-h-[90dvh] w-[min(94vw,28rem)] space-y-3 overflow-y-auto rounded-lg bg-pp-surface p-4 text-sm text-pp-fg">
        <DialogTitle className="text-lg font-semibold">{t('title')}</DialogTitle>
        <dl className="grid grid-cols-2 gap-2">
          <dt>{labels('eligibleAmount')}</dt><dd><bdi>{money(quote.eligibleAmount)}</bdi></dd>
          {quote.minimum && <><dt>{labels('minimum')}</dt><dd><bdi>{money(quote.minimum)}</bdi></dd></>}
          {quote.shortfall && <><dt>{labels('shortfall')}</dt><dd><bdi>{money(quote.shortfall)}</bdi></dd></>}
          <dt>{labels('previousFee')}</dt><dd><bdi>{money(ordinaryFee)}</bdi></dd>
        </dl>
        {choices.map(type => (
          <label key={type} className="flex min-h-11 items-center gap-2">
            <Checkbox aria-label={t(type)} checked={types.includes(type)}
              className="size-6 rounded border border-current"
              onCheckedChange={checked => select(current => checked === true
                ? [...current, type] : current.filter(value => value !== type))}>
              <CheckboxIndicator>✓</CheckboxIndicator>
            </Checkbox>
            {t(type)}
          </label>
        ))}
        {replace && <label className="block">{t('fee')}
          <Input inputMode="decimal" value={fee} onValueChange={setFee} required
            className="block min-h-11 w-full rounded border border-current px-2" />
        </label>}
        {replace && (finalFee === null || finalFee === ordinaryFee) && <p role="alert">{t('invalidFee')}</p>}
        <label className="block">{t('reason')}
          <Input value={reason} onValueChange={setReason} maxLength={500} required autoComplete="off"
            data-agent-secret="" className="block min-h-11 w-full rounded border border-current px-2" />
        </label>
        <p>{t('finalFee')} <bdi>{money(finalFee)}</bdi></p>
        <p className="font-semibold">{t('total')} <bdi>
          {money(finalFee === null ? null : addMoney(totalBeforeDelivery, finalFee, currency))}
        </bdi></p>
        <div className="flex flex-wrap justify-end gap-2">
          <DialogClose className="min-h-11 px-3">{t('cancel')}</DialogClose>
          <Button type="button" disabled={!valid} data-agent-confirm={t('confirm')}
            className="min-h-11 rounded bg-pp-primary px-3 text-pp-primary-fg disabled:opacity-50"
            onClick={() => {
              if (!valid || finalFee === null || !navigator.onLine) return
              onConfirm({ types: choices.filter(type => types.includes(type)), reason: reason.trim(), ...(replace && { newFee: finalFee }) }, finalFee)
              toggle(false)
            }}>{t('confirm')}</Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
