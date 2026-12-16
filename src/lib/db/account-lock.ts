import { sql } from 'drizzle-orm'
import type { TenantDb } from './tenant-context'

const ACCOUNT_LOCK_NAMESPACE = 47
type TransactionHandle = Pick<TenantDb, 'execute'>

/** Hold the account active-state check stable until the close transaction ends. */
export async function lockAccountShared(tx: TransactionHandle, accountId: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock_shared(
    ${ACCOUNT_LOCK_NAMESPACE}::int, hashtext(${accountId}::uuid::text)
  )`)
}

/** Take this in the same transaction before writing accounts.is_active. */
export async function lockAccountExclusive(tx: TransactionHandle, accountId: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(
    ${ACCOUNT_LOCK_NAMESPACE}::int, hashtext(${accountId}::uuid::text)
  )`)
}
