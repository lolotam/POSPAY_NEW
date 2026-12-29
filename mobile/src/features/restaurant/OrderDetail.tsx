import { Button } from '@ui-sdk/react/button'
import { Field, FieldLabel } from '@ui-sdk/react/field'
import { Input } from '@ui-sdk/react/input'
import type { DeliveryStatus, RestaurantOrder, RestaurantState } from '../../api/restaurant'
import { useI18n } from '../../i18n'
import { PrintControls } from '../print/PrintControls'
import { Kwd } from '../pos/Draft'
import { cx } from '../shell/styles'
import { deliveryStatusLabel, orderTypeLabel, ticketStatusLabel } from './labels'

// One selected order: its lines with stations, its kitchen tickets, the
// delivery progress and the split panel. The parent owns every bridge call;
// this view decides only which controls the role and the order state allow.
type OrderDetailProps = {
  order: RestaurantOrder
  snapshot: RestaurantState
  sendFailed: boolean
  pending: 'send' | 'check' | 'delivery' | 'split' | null
  splitParts: string
  splitPreview: string[] | null
  /** Bumped once per successful authoritative send: the print controls of the sent tickets dispatch automatically on it. */
  printToken: number
  /** Ticket ids the last successful send created: the only portions that token may auto print. */
  printTargets: readonly string[]
  onSplitParts(value: string): void
  onSend(): void
  onCheck(): void
  onDelivery(next: Exclude<DeliveryStatus, 'pending'>): void
  onPreviewSplit(partCount: number): void
  onConfirmSplit(partCount: number): void
}

export function OrderDetail(props: OrderDetailProps) {
  const { t } = useI18n()
  const { order, snapshot, sendFailed } = props
  const typeAllowed = snapshot.orderTypes.includes(order.orderType)
  // Station 006 keeps the send control tappable: the service answers a repeat
  // send with the existing tickets, so an unstable connection can never forge
  // a second kitchen batch. Elsewhere the control closes once tickets exist.
  const showSend = !sendFailed && typeAllowed && (snapshot.station006 || order.kitchen.length === 0)
  const showCheck = sendFailed && typeAllowed
  const busy = props.pending !== null
  const splitCount = Number.parseInt(props.splitParts.trim(), 10)
  const splitValid = Number.isInteger(splitCount) && splitCount >= 2 && splitCount <= 50

  return (
    <div className="restaurant-detail">
      <h3 className="restaurant-detail-title">
        <bdi dir="ltr">{order.orderNo}</bdi> · {orderTypeLabel(order.orderType, t)}
        {order.tableName !== undefined && <> · <bdi>{order.tableName}</bdi></>}
      </h3>
      <ul className="pos-rows">
        {order.items.map((line) => (
          <li key={line.itemId} className="pos-line">
            <span className="pos-item-main">
              <bdi>{line.name}</bdi> × {line.quantity}
              <span className="pos-item-meta"><bdi>{line.stationName}</bdi></span>
            </span>
            <Kwd value={line.subtotal} />
          </li>
        ))}
      </ul>
      <div className="pos-total-row">
        <span>{t('pos.cart.total')}</span>
        <Kwd value={order.total} />
      </div>
      {order.orderType === 'delivery' && order.deliveryStatus !== undefined && (
        <div className="restaurant-delivery-state">
          {order.deliveryAddress !== undefined && <p className="pos-item-meta"><bdi>{order.deliveryAddress}</bdi></p>}
          <p className="pos-item-meta">{deliveryStatusLabel(order.deliveryStatus, t)}</p>
        </div>
      )}
      {order.kitchen.length > 0 && (
        <ul className="pos-rows">
          {order.kitchen.map((ticket) => (
            <li key={ticket.ticketId} className="grid gap-2">
              <div className="pos-line">
                <span className="pos-item-main">
                  <bdi>{ticket.stationName}</bdi>
                  <span className="pos-item-meta">
                    {ticket.items.map((item) => <span key={item.itemId}><bdi>{item.name}</bdi> × {item.quantity}</span>)}
                  </span>
                </span>
                <span className="pos-item-meta">{ticketStatusLabel(ticket.status, t)}</span>
              </div>
              {/* Kitchen print controls of one station portion
              (documentId = ticketId, FR-020). The token plus the send's own
              ticket ids fire the single automatic pass on the authoritative
              send only; every other path is a manual action. */}
              <PrintControls documentKind="kitchen" documentId={ticket.ticketId}
                autoToken={props.printToken} autoTargets={props.printTargets} />
            </li>
          ))}
        </ul>
      )}
      <div className="draft-actions">
        {showSend && (
          <Button className="action action-primary" disabled={busy} data-pending={props.pending === 'send' ? '' : undefined}
            onClick={props.onSend}>{t('restaurant.send')}</Button>
        )}
        {showCheck && (
          <Button className="action action-secondary" disabled={busy} data-pending={props.pending === 'check' ? '' : undefined}
            onClick={props.onCheck}>{t('restaurant.send.check')}</Button>
        )}
        {order.orderType === 'delivery' && snapshot.permissions.manageKitchen && typeAllowed && order.deliveryStatus === 'pending' && (
          <Button className="action action-secondary" disabled={busy} data-pending={props.pending === 'delivery' ? '' : undefined}
            onClick={() => props.onDelivery('dispatched')}>{t('restaurant.delivery.dispatch')}</Button>
        )}
        {order.orderType === 'delivery' && snapshot.permissions.manageKitchen && typeAllowed && order.deliveryStatus === 'dispatched' && (
          <Button className="action action-secondary" disabled={busy} data-pending={props.pending === 'delivery' ? '' : undefined}
            onClick={() => props.onDelivery('delivered')}>{t('restaurant.delivery.deliver')}</Button>
        )}
      </div>
      {order.split !== null && <SplitPartsList parts={order.split.parts.map((part) => part.total)} />}
      {snapshot.permissions.split && order.split === null && order.status === 'open' && (
        <div className="restaurant-split">
          <Field name="splitParts" className="form-field" disabled={busy}>
            <FieldLabel>{t('restaurant.split.parts')}</FieldLabel>
            <Input className="text-control text-ltr" type="text" inputMode="numeric" autoComplete="off" dir="ltr"
              maxLength={2} value={props.splitParts} onValueChange={props.onSplitParts} />
          </Field>
          <div className="draft-actions">
            <Button className="action action-secondary" disabled={busy || !splitValid}
              onClick={() => props.onPreviewSplit(splitCount)}>{t('restaurant.split.preview')}</Button>
            <Button className="action action-primary" disabled={busy || !splitValid}
              data-pending={props.pending === 'split' ? '' : undefined}
              onClick={() => props.onConfirmSplit(splitCount)}>{t('restaurant.split.confirm')}</Button>
          </div>
          {props.splitPreview !== null && <SplitPartsList parts={props.splitPreview} preview />}
        </div>
      )}
    </div>
  )
}

function SplitPartsList({ parts, preview }: { parts: string[]; preview?: boolean }) {
  const { t } = useI18n()
  return (
    <ul className={cx('pos-rows', preview && 'restaurant-split-preview')} aria-label={t('restaurant.split.partsList')}>
      {parts.map((total, index) => (
        <li key={index} className="pos-line">
          <span>{t('restaurant.split.part')} {index + 1}</span>
          <Kwd value={total} />
        </li>
      ))}
    </ul>
  )
}
