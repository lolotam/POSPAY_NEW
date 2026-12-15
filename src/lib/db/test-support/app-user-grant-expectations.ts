// Platform tables and these tenant tables are outside the tenant write policy.
export const RLS_EXEMPT_TENANT_TABLES = [
  'account_sessions',
  'account_tenants',
  'subscription_payments',
  'subscriptions',
  'tenant_usage',
]

/** Writes app_user keeps for specific tenant routes. */
export const TENANT_PATH_WRITES: Record<string, readonly string[]> = {
  tenants: ['UPDATE'], // api/tenant PUT, api/settings/logo
  collection_files: ['DELETE', 'INSERT'], // api/collections/[id]/files
  account_tenants: ['UPDATE'], // api/users/[id] keeps isActive in sync
}
