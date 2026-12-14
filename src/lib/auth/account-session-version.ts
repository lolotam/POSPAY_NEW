/**
 * POSPAY #6b, round 3 (S-03): the state of the sessions of an account, as the
 * realtime token of the account portal and the realtime server read it.
 *
 * An account-mode realtime token (`/api/auth/ws-token`, `mode: 'account'`) has
 * no row of a company behind it, so nothing ended its connection when the
 * account was deactivated or when its password changed. What the token is bound
 * to instead is this state:
 *
 *   - the account must still be active;
 *   - `sessionVersion` is the SUM of the versions of the sessions of every row
 *     of a company linked to the account (`users.account_id`). Every statement
 *     that ends the sessions of one of those rows raises one of them, so the sum
 *     rises as well: a token minted with another sum belongs to sessions that
 *     are over. A row that is linked or unlinked changes the sum too, which
 *     refuses a token of a state that no longer exists (fail closed);
 *   - `passwordChangedAt` covers an account that has no row in a company at
 *     all: a password change of such an account raises no row, and the token
 *     still must not outlive it.
 *
 * One statement, so every row of the answer belongs to the same instant of the
 * database.
 */

import { sql } from 'drizzle-orm'
import type { TenantDb } from '@/lib/db/tenant-context'

/** The state of the sessions of an account. */
export interface AccountSessionState {
  /** False when the account is missing or no longer active. */
  active: boolean
  /** The sum of the versions of the sessions of every row linked to the account. */
  sessionVersion: number
  /** The instant of the last change of the password of the account. */
  passwordChangedAt: Date | null
}

/**
 * Reads the state of the sessions of an account on a privileged connection
 * (the rows of `users` of several companies belong to the answer, so a
 * tenant-scoped connection cannot read it).
 */
export async function readAccountSessionState(
  db: TenantDb,
  accountId: string,
): Promise<AccountSessionState> {
  const result = await db.execute(sql`
    SELECT a.is_active AS is_active,
           a.password_changed_at AS password_changed_at,
           (SELECT coalesce(sum(u.session_version), 0)::int
              FROM public.users u
             WHERE u.account_id = a.id) AS version
      FROM public.accounts a
     WHERE a.id = ${accountId}::uuid
  `)

  const rows = (result as unknown as { rows?: Array<Record<string, unknown>> }).rows ?? []
  const row = rows[0]
  if (!row) return { active: false, sessionVersion: 0, passwordChangedAt: null }

  const changedAt = row.password_changed_at
  return {
    active: row.is_active === true,
    sessionVersion: Number(row.version ?? 0),
    passwordChangedAt: changedAt ? new Date(changedAt as string | Date) : null,
  }
}

/** The instant of a password change in whole seconds, the unit a token carries. */
export function passwordChangedSeconds(passwordChangedAt: Date | null): number {
  if (!passwordChangedAt) return 0
  const ms = passwordChangedAt.getTime()
  return Number.isNaN(ms) ? 0 : Math.floor(ms / 1000)
}
