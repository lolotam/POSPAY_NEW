'use client'

import { Button } from '@ui-sdk/react/button'
import { useTranslations } from 'next-intl'
import { button } from '@/components/attendance/presentation'
import type { ExcessMethod } from '@/lib/appointments/deposits/checkout-plan'

export function DepositExcess({ amount, currency, methods, selected, choose }: {
  amount: string; currency: string; methods: readonly ExcessMethod[]; selected?: ExcessMethod
  choose: (choice: { amount: string; method: ExcessMethod }) => void
}) {
  const t = useTranslations('serviceAppointments.depositExcess')
  return <fieldset className="flex flex-wrap gap-2">
    <legend>{t('choose', { amount, currency })}</legend>
    {methods.length === 0 && <p role="status">{t('restricted')}</p>}
    {methods.map(method => <Button key={method} className={button} aria-pressed={selected === method}
      onClick={() => choose({ amount, method })}>{t(method)}</Button>)}
  </fieldset>
}
