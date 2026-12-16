import { Pool } from 'pg'
import { utcPostgresConfig } from './utc-postgres.cjs'

// Two logins (WSR-004):
// - DATABASE_URL: the tenant login (pospay_tenant). withTenant / withTenantTransaction only.
//   It is not a superuser, has no BYPASSRLS and cannot become the table owner, so an
//   injected RESET ROLE inside a tenant query stays under RLS.
// - DATABASE_PRIVILEGED_URL: the owner login. The raw `db` client, withoutTenant, system
//   and sys-control paths, cron and scripts.
// Production refuses to start a pool when the privileged URL is missing or equal to
// DATABASE_URL: there is no silent fallback to one login. Outside production a missing
// privileged URL means one shared pool on DATABASE_URL, as before.
//
// The two pools split the old single pool's 20 connections to stay under the host's limit.
const TOTAL_CONNECTIONS = 20
const TENANT_CONNECTIONS = 12
const PRIVILEGED_CONNECTIONS = TOTAL_CONNECTIONS - TENANT_CONNECTIONS

let tenantPool: Pool | null = null
let privilegedPool: Pool | null = null

function createPool(connectionString: string, max: number): Pool {
  // Use a direct connection or a pooler configured to accept or ignore startup
  // options. App transactions guarantee UTC with SET LOCAL on the backend.
  return new Pool({ ...utcPostgresConfig(connectionString), max, idleTimeoutMillis: 30000, connectionTimeoutMillis: 10000 })
}

/** Evaluated at call time: `next build` runs with NODE_ENV=production and no database. */
function resolveUrls(): { tenantUrl: string; privilegedUrl: string | undefined } {
  const tenantUrl = process.env.DATABASE_URL
  if (!tenantUrl) {
    throw new Error('DATABASE_URL environment variable is not set')
  }
  const privilegedUrl = process.env.DATABASE_PRIVILEGED_URL || undefined
  if (process.env.NODE_ENV === 'production' && privilegedUrl === tenantUrl) {
    throw new Error(
      'DATABASE_URL (tenant login) and DATABASE_PRIVILEGED_URL (owner login) must be different logins in production.'
    )
  }
  return { tenantUrl, privilegedUrl }
}

/** Pool for tenant-scoped transactions (withTenant / withTenantTransaction). */
export function getTenantPool(): Pool {
  const { tenantUrl, privilegedUrl } = resolveUrls()
  if (!privilegedUrl) return getSharedPool()
  if (!tenantPool) tenantPool = createPool(tenantUrl, TENANT_CONNECTIONS)
  return tenantPool
}

/** Privileged pool: the raw `db` client, withoutTenant, system paths. */
export function getSharedPool(): Pool {
  const { tenantUrl, privilegedUrl } = resolveUrls()
  if (!privilegedPool) {
    if (privilegedUrl) {
      privilegedPool = createPool(privilegedUrl, PRIVILEGED_CONNECTIONS)
    } else if (process.env.NODE_ENV === 'production') {
      throw new Error(
        'DATABASE_PRIVILEGED_URL must be set in production: privileged queries cannot run on the tenant login.'
      )
    } else {
      privilegedPool = createPool(tenantUrl, TOTAL_CONNECTIONS)
    }
  }
  return privilegedPool
}

export async function closeSharedPool(): Promise<void> {
  const pools = [tenantPool, privilegedPool].filter((p): p is Pool => p !== null)
  tenantPool = null
  privilegedPool = null
  await Promise.all(pools.map((p) => p.end()))
}
