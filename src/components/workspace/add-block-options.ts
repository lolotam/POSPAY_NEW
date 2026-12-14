// Client-side list of available metric/chart/list keys for the block customizer
// These must stay in sync with the server-side registry in lib/workspace/metrics.ts

import { isServiceCapableBusinessType } from '@/lib/business-type'

/** The metric of the appointments of the day. */
export const APPOINTMENTS_METRIC_KEY = 'today_appointments'

/**
 * What the reader of the list knows about the company and about the person.
 *
 * The appointments belong to the module of the service center: only the
 * companies of that module have them, and only a person that manages the
 * appointments of the company may read their number. The option of the card
 * is therefore hidden from the others.
 */
export interface MetricKeyOptions {
  /** The business type of the company. */
  businessType?: string
  /** True when the person manages the appointments of the company. */
  canManageAppointments?: boolean
}

export function getMetricKeys(options?: MetricKeyOptions): string[] {
  const keys = [
    'today_appointments',
    'draft_work_orders',
    'pending_work_orders',
    'pending_estimates',
    'low_stock_items',
    'total_items',
    'total_customers',
    'today_sales_count',
    'today_sales_total',
    'month_sales_total',
    'total_suppliers',
    'pending_purchase_orders',
    'total_vehicles',
    'total_warehouses',
  ]

  if (!options) return keys

  const maySeeAppointments =
    isServiceCapableBusinessType(options.businessType) &&
    options.canManageAppointments === true
  if (maySeeAppointments) return keys

  return keys.filter((key) => key !== APPOINTMENTS_METRIC_KEY)
}

export function getChartKeys(): string[] {
  return [
    'sales_last_7_days',
    'sales_by_payment_method',
    'work_orders_by_status',
    'top_selling_items',
    'monthly_revenue',
    'purchase_orders_by_status',
    'stock_value_by_warehouse',
  ]
}

export function getQuickListKeys(): string[] {
  return [
    'recent_sales',
    'recent_work_orders',
    'recent_customers',
    'recent_purchase_orders',
    'recent_estimates',
    'recent_appointments',
    'low_stock_items',
  ]
}
