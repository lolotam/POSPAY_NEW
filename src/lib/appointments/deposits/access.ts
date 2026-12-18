import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { createBookingAccess } from '../booking/access'

const permissions = {
  schedule: 'manageServiceAppointments',
  collect: 'collectServiceDeposits',
  payout: 'payServiceDepositRefunds',
  sale: 'createSales',
  approve: 'approveServiceDepositExceptions',
} as const

export type DepositPurpose = keyof typeof permissions

export async function authorizeDepositBranches(
  tx: TenantDb,
  session: TenantSessionContext,
  purpose: DepositPurpose | 'view',
  branches: readonly string[],
) {
  const authorize = createBookingAccess(async (db, actor) => purpose === 'view' ||
    (await requireFreshPermission(db, {
      userId: actor.id, accountId: actor.accountId, permission: permissions[purpose],
    })).kind === 'granted',
  )
  const [first, ...others] = [...new Set(branches)]
  if (!first) return null
  const allowed = await authorize(tx, session, first)
  if (!allowed) return null
  for (const branch of others) {
    if (!await authorize(tx, session, branch)) return null
  }
  return allowed
}
