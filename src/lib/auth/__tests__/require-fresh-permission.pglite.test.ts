/** @jest-environment node */

/**
 * The fresh permission read of the company (owner decision, 2026-12-12; the
 * P1-1 fix of the second review of the station, shared with the payments of
 * station B8).
 *
 * The helper reads the role of the person, the base role of its custom role,
 * the overrides of the company and the matrix of the modules INSIDE the
 * transaction of the request, with no cache: a company that revokes a
 * permission of a role sees the refusal at the very next call, not five
 * minutes later.
 *
 * The suite pins what the helper answers:
 *
 *   - the permission the company granted to the custom role of the person is
 *     granted;
 *   - the very next call after the revocation of that permission is refused,
 *     with the custom role of the person unchanged;
 *   - the permission is refused when the company closed the module that
 *     carries it for the role;
 *   - the permission is refused when the permissions of the company cannot be
 *     read at all (fail closed);
 *   - a person who is not an active user of the company holds nothing, and
 *     neither does a person of another company.
 */

import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/node-postgres'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import type { PoolClient } from 'pg'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import type { TenantDb } from '@/lib/db/tenant-context'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_TENANT_ID = '11111111-1111-4111-8111-111111111112'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const OTHER_USER_ID = '22222222-2222-4222-8222-222222222223'
const CUSTOM_ROLE_ID = '33333333-3333-4333-8333-333333333333'

let pglite: PGliteType

/** A statement of the database, as the helper reads it. */
async function exec(text: string, params: unknown[] = []): Promise<void> {
  await pglite.query(text, params)
}

/**
 * A transaction of the application role, with the tenant of the company in
 * the context of the transaction: the helper reads the company from it.
 */
async function inTenantTransaction<T>(callback: (tx: TenantDb) => Promise<T>): Promise<T> {
  return pglite.transaction(async (pgTx) => {
    await pgTx.exec('SET LOCAL ROLE app_user')
    await pgTx.query("SELECT set_config('app.tenant_id', $1, true)", [TENANT_ID])
    await pgTx.query("SELECT set_config('app.branch_ids', $1, true)", ['*'])

    const client = {
      async query(
        queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        values?: unknown[],
      ) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined
        const result = await pgTx.query(
          text,
          params,
          rowMode === 'array' ? { rowMode: 'array' } : undefined,
        )
        return {
          rows: result.rows,
          rowCount: result.affectedRows ?? result.rows.length,
          fields: result.fields,
          command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
        }
      },
      release: () => {},
    }

    const db = drizzle(client as unknown as PoolClient, { schema })
    return callback(db as unknown as TenantDb)
  })
}

/** The decision of the helper, read inside a transaction of the company. */
function decide(
  permission: 'manageCommissions' | 'manageAccounting',
  userId: string = USER_ID,
) {
  return inTenantTransaction((tx) => requireFreshPermission(tx, { permission, userId }))
}

describe('the fresh permission read of the company (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await exec(
      'INSERT INTO public.tenants (id, name, slug, email, business_type, currency, tax_rate,' +
        " tax_inclusive, timezone) VALUES ($1, 'Fresh Co', 'fresh-co', 'owner@fresh.test'," +
        " 'retail', 'KWD', '0', false, 'Asia/Kuwait')," +
        " ($2, 'Other Co', 'other-co', 'owner@other.test', 'retail', 'KWD', '0', false, 'Asia/Kuwait')",
      [TENANT_ID, OTHER_TENANT_ID],
    )

    // The person holds a custom role whose base role carries no permission of
    // the station, and the company granted manageCommissions and
    // manageAccounting to that role.
    await exec(
      'INSERT INTO public.custom_roles (id, tenant_id, name, slug, base_role)' +
        " VALUES ($1, $2, 'Salon accountant', 'salon-accountant', 'cashier')",
      [CUSTOM_ROLE_ID, TENANT_ID],
    )
    await exec(
      'INSERT INTO public.role_permission_overrides (id, tenant_id, custom_role_id,' +
        ' permission_key, is_granted) VALUES ($1, $2, $3, $4, true)',
      [randomUUID(), TENANT_ID, CUSTOM_ROLE_ID, 'manageCommissions'],
    )
    await exec(
      'INSERT INTO public.role_permission_overrides (id, tenant_id, custom_role_id,' +
        ' permission_key, is_granted) VALUES ($1, $2, $3, $4, true)',
      [randomUUID(), TENANT_ID, CUSTOM_ROLE_ID, 'manageAccounting'],
    )
    await exec(
      'INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role,' +
        " access_mode, is_active, custom_role_id) VALUES ($1, $2, 'person@fresh.test', 'h'," +
        " 'Person', 'cashier', 'company', true, $3)",
      [USER_ID, TENANT_ID, CUSTOM_ROLE_ID],
    )
    await exec(
      'INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role,' +
        " access_mode, is_active) VALUES ($1, $2, 'other@fresh.test', 'h', 'Other', 'owner'," +
        " 'company', true)",
      [OTHER_USER_ID, OTHER_TENANT_ID],
    )
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  it('grants the permission the company granted to the custom role of the person', async () => {
    const decision = await decide('manageCommissions')
    expect(decision.kind).toBe('granted')
    if (decision.kind === 'granted') {
      expect(decision.role).toBe('cashier')
      expect(decision.customRoleId).toBe(CUSTOM_ROLE_ID)
    }
  })

  it('refuses the very next call after the company revoked the permission', async () => {
    // The company revokes the permission of the role. The custom role of the
    // person is the same one, and nothing else changes.
    await exec(
      'UPDATE public.role_permission_overrides SET is_granted = false' +
        ' WHERE tenant_id = $1 AND custom_role_id = $2 AND permission_key = $3',
      [TENANT_ID, CUSTOM_ROLE_ID, 'manageCommissions'],
    )

    const decision = await decide('manageCommissions')
    expect(decision.kind).toBe('refused')
    if (decision.kind === 'refused') {
      expect(decision.code).toBe('PERMISSION_NOT_HELD')
    }

    // The grant comes back with the same custom role: nothing was cached.
    await exec(
      'UPDATE public.role_permission_overrides SET is_granted = true' +
        ' WHERE tenant_id = $1 AND custom_role_id = $2 AND permission_key = $3',
      [TENANT_ID, CUSTOM_ROLE_ID, 'manageCommissions'],
    )
    const granted = await decide('manageCommissions')
    expect(granted.kind).toBe('granted')
  })

  it('refuses the permission when the company closed the module that carries it', async () => {
    // The company closed the accounting module for the role of the person.
    await exec(
      'INSERT INTO public.module_access (id, tenant_id, module_key, role, is_enabled)' +
        " VALUES ($1, $2, 'accounting', 'cashier', false)",
      [randomUUID(), TENANT_ID],
    )

    const closed = await decide('manageAccounting')
    expect(closed.kind).toBe('refused')
    if (closed.kind === 'refused') {
      expect(closed.code).toBe('MODULE_DISABLED')
    }

    // The company opens the module again: the permission answers at once.
    await exec(
      'UPDATE public.module_access SET is_enabled = true' +
        " WHERE tenant_id = $1 AND module_key = 'accounting' AND role = 'cashier'",
      [TENANT_ID],
    )
    const opened = await decide('manageAccounting')
    expect(opened.kind).toBe('granted')
  })

  it('refuses the permission when the permissions of the company cannot be read', async () => {
    await exec('REVOKE SELECT ON public.role_permission_overrides FROM app_user')

    const decision = await decide('manageCommissions')
    expect(decision.kind).toBe('refused')
    if (decision.kind === 'refused') {
      expect(decision.code).toBe('PERMISSION_UNREADABLE')
    }

    await exec('GRANT SELECT ON public.role_permission_overrides TO app_user')
  })

  it('refuses a person who is not an active user of the company', async () => {
    await exec('UPDATE public.users SET is_active = false WHERE id = $1', [USER_ID])

    const decision = await decide('manageCommissions')
    expect(decision.kind).toBe('refused')
    if (decision.kind === 'refused') {
      expect(decision.code).toBe('NO_ACTIVE_ACTOR')
    }

    await exec('UPDATE public.users SET is_active = true WHERE id = $1', [USER_ID])
  })

  it('refuses a person of another company', async () => {
    const decision = await decide('manageCommissions', OTHER_USER_ID)
    expect(decision.kind).toBe('refused')
    if (decision.kind === 'refused') {
      expect(decision.code).toBe('NO_ACTIVE_ACTOR')
    }
  })
})
