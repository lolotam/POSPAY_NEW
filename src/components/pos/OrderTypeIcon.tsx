'use client'
import { Car, ShoppingBag, Truck, UtensilsCrossed } from 'lucide-react'

/**
 * The icon of the type of the order: the card of the cars shows the car.
 *
 * The map lives here, and not in every screen of the restaurant, so the
 * screens of the same order type always show the same sign.
 */
export const orderTypeIcons: Record<string, typeof Car> = {
  dine_in: UtensilsCrossed,
  takeaway: ShoppingBag,
  delivery: Truck,
  drive_through: Car,
}

/**
 * The icon of the type of the order, or nothing when the type is unknown.
 */
export function OrderTypeIcon({ type, size = 12 }: { type: string; size?: number }) {
  const Icon = orderTypeIcons[type]
  return Icon ? <Icon size={size} aria-hidden="true" /> : null
}
