'use client'

import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { button } from '@/components/attendance/presentation'
import { bookingApi, bookingRequest, useBookingError } from '@/components/appointments/booking-ui'
import type { Customer, Item, PerformerShare } from './types'

export type BookingPosDraft = { customerId: string; lines: { itemId: string; performers: PerformerShare[] }[] }

export function BookingDraft({ branchId, blocked, accept }: {
  branchId: string | null; blocked: boolean; accept: (draft: BookingPosDraft, customer: Customer, items: Item[]) => boolean
}) {
  const t = useTranslations('serviceAppointments')
  const errorText = useBookingError()
  const params = useSearchParams()
  const id = params.get('appointment')
  const version = params.get('version')
  const source = JSON.stringify([id, version, branchId])
  const latest = useRef({ source, blocked, accept })
  latest.current = { source, blocked, accept }
  const [dismissed, setDismissed] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const request = useRef<AbortController>(null)
  useEffect(() => () => request.current?.abort(), [source])
  if (!id || !version || dismissed === source) return null

  function dismiss() {
    const url = new URL(window.location.href)
    url.searchParams.delete('appointment')
    url.searchParams.delete('version')
    window.history.replaceState(null, '', url)
    setDismissed(source)
  }

  async function prepare() {
    if (!branchId || blocked || request.current || !id || !version) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError('')
    try {
      const query = new URLSearchParams({ branchId, expectedVersion: version })
      const options = { signal: controller.signal }
      const draft = await bookingRequest<BookingPosDraft>(`${bookingApi}/${encodeURIComponent(id)}/pos-draft?${query}`, options)
      if (controller.signal.aborted) return
      const itemIds = [...new Set(draft.lines.map(line => line.itemId))]
      const [customer, items] = await Promise.all([
        bookingRequest<Customer>(`/api/customers/${encodeURIComponent(draft.customerId)}`, options),
        Promise.all(itemIds.map(itemId => bookingRequest<Item>(`/api/items/${encodeURIComponent(itemId)}`, options))),
      ])
      if (controller.signal.aborted || latest.current.source !== source) return
      if (latest.current.blocked) setError(t('posBasketProtected'))
      else if (latest.current.accept(draft, customer, items)) dismiss()
      else setError(t('posDraftUnavailable'))
    } catch (cause) {
      if (!controller.signal.aborted && latest.current.source === source) setError(errorText(cause))
    } finally {
      if (request.current === controller) {
        request.current = null
        setBusy(false)
      }
    }
  }

  return <section aria-label={t('convertToPos')} className="grid gap-2 p-3">
    {blocked && <p role="status">{t('posBasketProtected')}</p>}
    {error && <p role="alert">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <Button className={button} disabled={!branchId || blocked || busy} onClick={prepare}>{t('convertToPos')}</Button>
      <Button className={button} disabled={busy} onClick={dismiss}>{t('abandonPosDraft')}</Button>
    </div>
  </section>
}
