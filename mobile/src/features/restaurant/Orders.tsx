import { Button } from '@ui-sdk/react/button'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import { useState } from 'react'
import type { BridgeFailure } from '../../api/bridge'
import type { RestaurantOrder, RestaurantOrderType, RestaurantState } from '../../api/restaurant'
import { restaurantBridge } from '../../api/restaurant'
import { kwdFromMills, kwdMills } from '../../api/protocol'
import { useI18n } from '../../i18n'
import { Kwd } from '../pos/Draft'
import { XIcon } from '../shell/icons'
import { orderTypeLabel, tableStatusLabel } from './labels'

// Touch order flows (FR-015/FR-016): pick one of the role's allowed order
// types, tap menu lines onto the draft, claim a free table for dine-in or
// enter a delivery destination, then create the order in one explicit step.
// The draft lives only here; nothing is sent until "Create order" is tapped.
type NewOrderProps = {
  snapshot: RestaurantState
  disabled: boolean
  onCreated(order: RestaurantOrder): void
  onFailure(failure: BridgeFailure): void
}

export function NewOrder({ snapshot, disabled, onCreated, onFailure }: NewOrderProps) {
  const { t } = useI18n()
  const [chosen, setChosen] = useState<RestaurantOrderType | null>(null)
  const [quantities, setQuantities] = useState<Record<string, number>>({})
  const [tableId, setTableId] = useState<string | null>(null)
  const [address, setAddress] = useState('')
  const [phone, setPhone] = useState('')
  const [creating, setCreating] = useState(false)
  const busy = disabled || creating

  function addLine(itemId: string) {
    setQuantities((current) => ({ ...current, [itemId]: (current[itemId] ?? 0) + 1 }))
  }

  function removeLine(itemId: string) {
    setQuantities((current) => {
      const next = { ...current }
      delete next[itemId]
      return next
    })
  }

  const lines = snapshot.menu.flatMap((item) => {
    const quantity = quantities[item.id] ?? 0
    return quantity > 0 ? [{ item, quantity }] : []
  })
  const totalMills = lines.reduce((sum, { item, quantity }) => sum + (kwdMills(item.price) ?? 0) * quantity, 0)
  const deliveryChosen = chosen === 'delivery'
  const ready = lines.length > 0 && (chosen !== 'dine_in' || tableId !== null) && (!deliveryChosen || address.trim().length > 0)

  async function create() {
    if (chosen === null || !ready) return
    setCreating(true)
    const result = await restaurantBridge.orderCreate({
      orderType: chosen,
      items: lines.map(({ item, quantity }) => ({ itemId: item.id, quantity })),
      ...(chosen === 'dine_in' && tableId !== null ? { tableId } : {}),
      ...(deliveryChosen ? {
        deliveryAddress: address.trim(),
        ...(phone.trim().length > 0 ? { deliveryPhone: phone.trim() } : {}),
      } : {}),
    })
    setCreating(false)
    if (!result.ok) {
      onFailure(result.failure)
      return
    }
    setQuantities({})
    setTableId(null)
    setAddress('')
    setPhone('')
    onCreated(result.value)
  }

  return (
    <div className="restaurant-new">
      <div className="restaurant-types" role="group" aria-label={t('restaurant.types')}>
        {snapshot.orderTypes.map((type) => (
          <button key={type} type="button" className="restaurant-type" data-selected={chosen === type ? 'true' : 'false'}
            disabled={busy} onClick={() => setChosen(type)}>
            {orderTypeLabel(type, t)}
          </button>
        ))}
      </div>
      {/* The table map is part of the dine-in surface itself: it shows the
          branch's tables with their live status before any draft starts, so a
          waiter can read the floor without opening a new order first. */}
      {snapshot.orderTypes.includes('dine_in') && snapshot.tables.length > 0 && (
        <div className="restaurant-tables" role="group" aria-label={t('restaurant.tables')}>
          {snapshot.tables.map((table) => (
            <button key={table.id} type="button" className="restaurant-table" disabled={busy || table.status !== 'available'}
              aria-pressed={tableId === table.id}
              onClick={() => setTableId((current) => (current === table.id ? null : table.id))}>
              <bdi>{table.name}</bdi> <span className="pos-item-meta">{tableStatusLabel(table.status === 'available', t)}</span>
            </button>
          ))}
        </div>
      )}
      {chosen !== null && (
        <>
          <div data-testid="restaurant-menu" className="restaurant-menu">
            {snapshot.menu.map((item) => (
              <button key={item.id} type="button" className="restaurant-item" disabled={busy} onClick={() => addLine(item.id)}>
                <span className="pos-item-name"><bdi>{item.name}</bdi></span>
                <Kwd value={item.price} className="restaurant-item-price" />
              </button>
            ))}
          </div>
          {deliveryChosen && (
            <div className="restaurant-delivery">
              <Field name="deliveryAddress" className="form-field" disabled={busy}>
                <FieldLabel>{t('restaurant.delivery.address')}</FieldLabel>
                <Input className="text-control" type="text" autoComplete="off" maxLength={500}
                  value={address} onValueChange={setAddress} required />
              </Field>
              <Field name="deliveryPhone" className="form-field" disabled={busy}>
                <FieldLabel>{t('restaurant.delivery.phone')}</FieldLabel>
                <Input className="text-control text-ltr" type="tel" autoComplete="off" dir="ltr" maxLength={20}
                  value={phone} onValueChange={setPhone} />
              </Field>
            </div>
          )}
          {lines.length > 0 && (
            <ul className="pos-rows">
              {lines.map(({ item, quantity }) => (
                <li key={item.id} className="pos-line">
                  <span><bdi>{item.name}</bdi> × {quantity}</span>
                  <span className="restaurant-line-side">
                    <Kwd value={kwdFromMills((kwdMills(item.price) ?? 0) * quantity)} />
                    <button type="button" className="qty-action" disabled={busy} aria-label={t('pos.cart.remove')}
                      onClick={() => removeLine(item.id)}>
                      <XIcon className="size-4" />
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="pos-total-row">
            <span>{t('pos.cart.total')}</span>
            <Kwd value={kwdFromMills(totalMills)} />
          </div>
          <Button className="action action-primary justify-self-start" disabled={busy || !ready} data-pending={creating ? '' : undefined}
            onClick={() => void create()}>
            {t('restaurant.create')}
          </Button>
        </>
      )}
    </div>
  )
}
