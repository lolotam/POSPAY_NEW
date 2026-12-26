// Platform tables and these tenant tables are outside the tenant write policy.
export const RLS_EXEMPT_TENANT_TABLES = [
  'account_sessions',
  'account_tenants',
  'subscription_payments',
  'subscriptions',
  'tenant_usage',
]

/** Tenant tables whose migrations give app_user no UPDATE privilege. */
export const TENANT_TABLES_WITHOUT_APP_USER_UPDATE = [
  'service_appointment_lines', 'service_appointment_events',
  'salon_commission_activations', // 0158
  'salon_commission_entries', // 0158
  'attendance_window_consumptions', // 0170
  'leave_allowances', 'leave_movements', 'leave_events', 'leave_decision_notices', 'overtime_decisions', // 0176
  'pos_offline_action_events', // 0171
  'customer_source_reviews', 'customer_order_operations', 'pos_offline_policy_receipts',
  'customer_tag_links', 'customer_tags', 'customer_policy_events',
  'restaurant_platform_financials', 'restaurant_platform_financial_lines', // 0192
] as const

/** Historical station and portion deletion belongs to tenant erasure. */
export const STATION_WRITES: Record<string, readonly string[]> = {
  kitchen_stations: ['SELECT', 'INSERT', 'UPDATE'],
  kitchen_station_assignments: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
  kitchen_station_portions: ['SELECT', 'INSERT', 'UPDATE'],
}

/**
 * The writes app_user keeps on the tables of the delivery platforms (0192).
 * The statements and their lines are evidence: a tenant session appends them
 * and never rewrites them. Deletion of every table belongs to tenant erasure.
 */
export const DELIVERY_PLATFORM_WRITES: Record<string, readonly string[]> = {
  restaurant_delivery_platforms: ['SELECT', 'INSERT', 'UPDATE'],
  restaurant_delivery_platform_branches: ['SELECT', 'INSERT', 'UPDATE'],
  restaurant_platform_financials: ['SELECT', 'INSERT'],
  restaurant_platform_financial_lines: ['SELECT', 'INSERT'],
}

/** Writes app_user keeps for specific tenant routes. */
export const TENANT_PATH_WRITES: Record<string, readonly string[]> = {
  tenants: ['UPDATE'], // api/tenant PUT, api/settings/logo
  collection_files: ['DELETE', 'INSERT'], // api/collections/[id]/files
  account_tenants: ['UPDATE'], // api/users/[id] keeps isActive in sync
}
