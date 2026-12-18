'use client'

import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { button } from '@/components/attendance/presentation'
import { bookingApi, bookingRequest, useBookingError } from '@/components/appointments/booking-ui'
import type { PerformerShare } from './types'
import type { ExcessMethod } from '@/lib/appointments/deposits/checkout-plan'

export type BookingPosDraft = { customerId: string; lines: { itemId: string; performers: PerformerShare[] }[];
  appointment?: { id: string; version: number; depositVersion: number | null };
  deposit?: { available: string; choices: ExcessMethod[]; collectingBranchId: string | null; due: string; excess: string;
    /** The receipts of the deposit, with the money that may still be spent. */
    sources?: { method: string | null; spendable: string }[];
    /** The person may pay the excess out of this branch. */
    payoutAllowed?: boolean } }

export function BookingDraft({ branchId, blocked, unavailable = false, loading = false, accept }: {
  branchId: string | null; blocked: boolean; unavailable?: boolean; loading?: boolean;
  accept: (draft: BookingPosDraft) => 'imported' | 'dirty' | 'unavailable'
}) {
  const t = useTranslations('serviceAppointments')
  const errorText = useBookingError()
  const params = useSearchParams()
  const id = params.get('appointment')
  const version = params.get('version')
  const source = JSON.stringify([id, version, branchId])
  const latest = useRef({ source, blocked, unavailable, loading, accept })
  latest.current = { source, blocked, unavailable, loading, accept }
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
    if (!branchId || blocked || unavailable || loading || request.current || !id || !version) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError('')
    try {
      const query = new URLSearchParams({ branchId, expectedVersion: version })
      const options = { signal: controller.signal }
      const draft = await bookingRequest<BookingPosDraft>(`${bookingApi}/${encodeURIComponent(id)}/pos-draft?${query}`, options)
      if (controller.signal.aborted || latest.current.source !== source || latest.current.loading) return
      const outcome = latest.current.unavailable ? 'unavailable' : latest.current.blocked ? 'dirty' : latest.current.accept(draft)
      if (outcome === 'imported') dismiss()
      else setError(t(outcome === 'dirty' ? 'posBasketProtected' : 'posDraftUnavailable'))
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
    {unavailable ? <p role="status">{t('errors.POS_DRAFT_UNAVAILABLE')}</p> : blocked && <p role="status">{t('posBasketProtected')}</p>}
    {error && <p role="alert">{error}</p>}
    <div className="flex flex-wrap gap-2">
      {!unavailable && <Button className={button} disabled={!branchId || blocked || loading || busy} onClick={prepare}>{t('convertToPos')}</Button>}
      <Button className={button} disabled={busy} onClick={dismiss}>{t('abandonPosDraft')}</Button>
    </div>
  </section>
}
