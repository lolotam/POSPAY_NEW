import { Button } from '@ui-sdk/react/button'
import { useEffect, useState } from 'react'
import type { BridgeFailure, BridgeResult } from '../../api/bridge'
import type { KitchenTicket } from '../../api/restaurant'
import { restaurantBridge } from '../../api/restaurant'
import { useI18n } from '../../i18n'
import { PrintControls } from '../print/PrintControls'
import { Notice } from '../shell/Notice'
import { restaurantError } from './errors'
import { ticketStatusLabel } from './labels'

// The kitchen board (FR-016): every routed ticket of the branch with its
// station, its order context and the one action the ticket state allows.
// The board loads once on open and merges each action answer locally — no
// refetch follows an action, so a fast second action is never overwritten
// by a stale snapshot.
type KitchenProps = {
  onClose(): void
  onFailure(failure: BridgeFailure): void
}

export function Kitchen({ onClose, onFailure }: KitchenProps) {
  const { t } = useI18n()
  const [loaded, setLoaded] = useState<BridgeResult<{ tickets: KitchenTicket[] }> | null>(null)
  const [pendingId, setPendingId] = useState<string | null>(null)

  useEffect(() => {
    let current = true
    void restaurantBridge.kitchenState().then((result) => { if (current) setLoaded(result) })
    return () => { current = false }
  }, [])

  async function act(ticket: KitchenTicket, action: 'all_ready' | 'mark_served') {
    setPendingId(ticket.ticketId)
    const result = await restaurantBridge.kitchenAction(ticket.ticketId, action)
    setPendingId(null)
    if (!result.ok) {
      onFailure(result.failure)
      return
    }
    setLoaded((current) => {
      if (!current?.ok) return current
      const tickets = current.value.tickets.map((entry) => entry.ticketId === result.value.ticketId
        ? {
          ...entry, status: result.value.status,
          items: entry.items.map((item) => ({ ...item, status: result.value.status })),
        }
        : entry)
      return { ok: true, value: { tickets } }
    })
  }

  const failure = loaded !== null && !loaded.ok ? restaurantError(loaded.failure) : null

  return (
    <section className="card pos-card restaurant-kitchen" aria-label={t('restaurant.kitchen.title')}>
      <div className="pos-card-head">
        <h3 className="text-lg font-semibold leading-snug">{t('restaurant.kitchen.title')}</h3>
        <Button className="action action-secondary justify-self-start" disabled={pendingId !== null} onClick={onClose}>
          {t('common.cancel')}
        </Button>
      </div>
      {failure && <Notice tone="error" message={t(failure)} />}
      {loaded?.ok && loaded.value.tickets.length === 0 && <p className="pos-item-meta">{t('restaurant.kitchen.empty')}</p>}
      {loaded?.ok && loaded.value.tickets.length > 0 && (
        <ul className="pos-rows">
          {loaded.value.tickets.map((ticket) => (
            <li key={ticket.ticketId} className="pos-row">
              <div className="pos-item-main">
                <p className="pos-item-name"><bdi>{ticket.stationName}</bdi> · <bdi dir="ltr">{ticket.orderNo}</bdi></p>
                <p className="pos-item-meta">
                  <span>{ticketStatusLabel(ticket.status, t)}</span>
                  {ticket.items.map((item) => (
                    <span key={item.itemId}><bdi>{item.name}</bdi> × {item.quantity}</span>
                  ))}
                </p>
              </div>
              <div className="flex w-full flex-col gap-2">
                {ticket.status === 'pending' && (
                  <Button className="action action-secondary justify-self-start" disabled={pendingId !== null} data-pending={pendingId === ticket.ticketId ? '' : undefined}
                    onClick={() => void act(ticket, 'all_ready')}>{t('restaurant.kitchen.markReady')}</Button>
                )}
                {ticket.status === 'ready' && (
                  <Button className="action action-secondary justify-self-start" disabled={pendingId !== null} data-pending={pendingId === ticket.ticketId ? '' : undefined}
                    onClick={() => void act(ticket, 'mark_served')}>{t('restaurant.kitchen.markServed')}</Button>
                )}
                {/* Kitchen print controls of one station portion (FR-020).
                The board is a status surface, not an authoritative send, so
                no automatic token is passed: only manual actions appear. */}
                <PrintControls documentKind="kitchen" documentId={ticket.ticketId} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
