import type { RestaurantOrder } from '../../api/restaurant'
import { useI18n } from '../../i18n'
import { Kwd } from '../pos/Draft'
import { cx } from '../shell/styles'
import { orderTypeLabel } from './labels'

// The branch's open orders, narrowed to the order types this role may work
// with. The accessible name of a row is its order number and type alone — the
// table or destination context stays visible text, so screen readers and the
// tests address rows by order number without other controls colliding.
type OrderListProps = {
  orders: RestaurantOrder[]
  selectedId: string | null
  onSelect(orderId: string): void
}

export function OrderList({ orders, selectedId, onSelect }: OrderListProps) {
  const { t } = useI18n()
  return (
    <ul className="pos-rows" aria-label={t('restaurant.orders')}>
      {orders.length === 0 && <li className="pos-item-meta">{t('restaurant.orders.empty')}</li>}
      {orders.map((order) => (
        <li key={order.orderId}>
          <button type="button"
            className={cx('restaurant-order', selectedId === order.orderId && 'restaurant-order-active')}
            aria-label={`${order.orderNo} ${orderTypeLabel(order.orderType, t)}`}
            onClick={() => onSelect(order.orderId)}>
            <span className="pos-item-main">
              <span className="pos-item-name"><bdi dir="ltr">{order.orderNo}</bdi> {orderTypeLabel(order.orderType, t)}</span>
              <span className="pos-item-meta">
                {order.tableName !== undefined && <bdi>{order.tableName}</bdi>}
                {order.deliveryAddress !== undefined && <bdi>{order.deliveryAddress}</bdi>}
              </span>
            </span>
            <Kwd value={order.total} />
          </button>
        </li>
      ))}
    </ul>
  )
}
