/** @jest-environment node */

/**
 * The fresh permission read of the company (owner decision, 2026-12-12; the
 * P1-1 fix of the second review and the third review of the station, shared
 * with the payments of station B8).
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
 *     carries it for the role, for EVERY module of the map;
 *   - a module with no row at all is enabled;
 *   - the most restrictive override wins;
 *   - the state of the company is read in ONE statement, so a company that
 *     changes the role and the overrides in one transaction is never seen
 *     half-applied;
 *   - the id of the person is used alone, and the account is a fallback that
 *     refuses an account with several rows;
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
import {
  PERMISSION_MODULE,
  requireFreshPermission,
  type Permission,
} from '@/lib/auth/require-fresh-permission'

const TENANT_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_TENANT_ID = '11111111-1111-4111-8111-111111111112'
const USER_ID = '22222222-2222-4222-8222-222222222222'
const OWNER_USER_ID = '22222222-2222-4222-8222-222222222224'
const TWIN_USER_ID = '22222222-2222-4222-8222-222222222225'
const OTHER_USER_ID = '22222222-2222-4222-8222-222222222223'
const CUSTOM_ROLE_ID = '33333333-3333-4333-8333-333333333333'
const ACCOUNT_ID = '44444444-4444-4444-8444-444444444444'

/** The modules of the map, and one permission of each of them. */
const MAPPED_MODULES: Array<{ moduleKey: string; permission: Permission }> = (() => {
  const byModule = new Map<string, Permission>()
  for (const [permission, moduleKey] of Object.entries(PERMISSION_MODULE)) {
    if (!moduleKey || byModule.has(moduleKey)) continue
    byModule.set(moduleKey, permission as Permission)
  }
  return [...byModule.entries()].map(([moduleKey, permission]) => ({ moduleKey, permission }))
})()

let pglite: PGliteType

/** The statements the helper sent to the database. */
let statements: string[] = []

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
        statements.push(text)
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
  permission: Permission,
  userId: string | null = USER_ID,
  accountId: string | null = null,
) {
  return inTenantTransaction((tx) =>
    requireFreshPermission(tx, { permission, userId, accountId }),
  )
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

    await exec(
      'INSERT INTO public.accounts (id, email, password_hash, full_name)' +
        " VALUES ($1, 'person@fresh.test', 'h', 'Person')",
      [ACCOUNT_ID],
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
        " access_mode, is_active, custom_role_id, account_id)" +
        " VALUES ($1, $2, 'person@fresh.test', 'h', 'Person', 'cashier', 'company', true, $3, $4)",
      [USER_ID, TENANT_ID, CUSTOM_ROLE_ID, ACCOUNT_ID],
    )
    // The account of the person has a second row in the company: the fallback
    // on the account may not pick one of them by the order of the rows.
    await exec(
      'INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role,' +
        " access_mode, is_active, account_id) VALUES ($1, $2, 'twin@fresh.test', 'h', 'Twin'," +
        " 'manager', 'company', true, $3)",
      [TWIN_USER_ID, TENANT_ID, ACCOUNT_ID],
    )
    // The owner of the company: it holds every permission, and the matrix of
    // the modules applies to it as well.
    await exec(
      'INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role,' +
        " access_mode, is_active) VALUES ($1, $2, 'owner@fresh.test', 'h', 'Owner', 'owner'," +
        " 'company', true)",
      [OWNER_USER_ID, TENANT_ID],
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

  beforeEach(() => {
    statements = []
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

  it.each(MAPPED_MODULES)(
    'refuses the permission of the $moduleKey module when the company closes it for the role',
    async ({ moduleKey, permission }) => {
      await exec(
        'INSERT INTO public.module_access (id, tenant_id, module_key, role, is_enabled)' +
          " VALUES ($1, $2, $3, 'owner', false)",
        [randomUUID(), TENANT_ID, moduleKey],
      )

      const closed = await decide(permission, OWNER_USER_ID)
      expect(closed.kind).toBe('refused')
      if (closed.kind === 'refused') {
        expect(closed.code).toBe('MODULE_DISABLED')
      }

      // The company opens the module again: the permission answers at once.
      await exec(
        'UPDATE public.module_access SET is_enabled = true' +
          ' WHERE tenant_id = $1 AND module_key = $2 AND role = $3',
        [TENANT_ID, moduleKey, 'owner'],
      )
      const opened = await decide(permission, OWNER_USER_ID)
      expect(opened.kind).toBe('granted')

      // The row of the matrix is removed: the company that closes a module
      // for a role and opens it again has one row, and the suite of the
      // modules leaves no row behind.
      await exec(
        'DELETE FROM public.module_access WHERE tenant_id = $1 AND module_key = $2 AND role = $3',
        [TENANT_ID, moduleKey, 'owner'],
      )
    },
  )

  it('grants the permission of a role that holds it when the company has no module rows at all', async () => {
    // No row of the matrix for the role of the owner: every module is
    // enabled, exactly as the interface reads it (owner decision, 2026-12-13).
    const rows = (await pglite.query(
      "SELECT count(*)::int AS n FROM public.module_access WHERE tenant_id = $1 AND role = 'owner'",
      [TENANT_ID],
    )) as unknown as { rows: Array<{ n: number }> }
    expect(rows.rows[0].n).toBe(0)

    const decision = await decide('manageAccounting', OWNER_USER_ID)
    expect(decision.kind).toBe('granted')
  })

  it('refuses the permission when an override refuses it and another one grants it', async () => {
    // The custom role of the person grants the permission, and the built-in
    // role it is based on refuses it: the most restrictive row wins.
    await exec(
      'INSERT INTO public.role_permission_overrides (id, tenant_id, role, permission_key,' +
        ' is_granted) VALUES ($1, $2, $3, $4, false)',
      [randomUUID(), TENANT_ID, 'cashier', 'manageCommissions'],
    )

    const denied = await decide('manageCommissions')
    expect(denied.kind).toBe('refused')
    if (denied.kind === 'refused') {
      expect(denied.code).toBe('PERMISSION_NOT_HELD')
    }

    // The other way around: the custom role refuses and the built-in role
    // grants. The refusal still wins.
    await exec(
      'UPDATE public.role_permission_overrides SET is_granted = true' +
        " WHERE tenant_id = $1 AND role = 'cashier' AND permission_key = 'manageCommissions'",
      [TENANT_ID],
    )
    await exec(
      'UPDATE public.role_permission_overrides SET is_granted = false' +
        ' WHERE tenant_id = $1 AND custom_role_id = $2 AND permission_key = $3',
      [TENANT_ID, CUSTOM_ROLE_ID, 'manageCommissions'],
    )

    const stillDenied = await decide('manageCommissions')
    expect(stillDenied.kind).toBe('refused')
    if (stillDenied.kind === 'refused') {
      expect(stillDenied.code).toBe('PERMISSION_NOT_HELD')
    }

    await exec(
      'DELETE FROM public.role_permission_overrides' +
        " WHERE tenant_id = $1 AND role = 'cashier' AND permission_key = 'manageCommissions'",
      [TENANT_ID],
    )
    await exec(
      'UPDATE public.role_permission_overrides SET is_granted = true' +
        ' WHERE tenant_id = $1 AND custom_role_id = $2 AND permission_key = $3',
      [TENANT_ID, CUSTOM_ROLE_ID, 'manageCommissions'],
    )
  })

  it('reads the state of the company in one statement', async () => {
    const decision = await decide('manageCommissions')
    expect(decision.kind).toBe('granted')

    // One snapshot, one statement: the rows of the decision belong to the
    // same instant of the database.
    const snapshots = statements.filter((text) => text.includes('WITH params AS'))
    expect(snapshots).toHaveLength(1)
  })

  it('never sees a company that changed the role and the overrides half-applied', async () => {
    // Before the change: the custom role of the person grants the permission.
    const before = await decide('manageAccounting')
    expect(before.kind).toBe('granted')

    // The company changes the base role of the custom role AND the override
    // of that role in ONE transaction: the state it approves is a refusal.
    await pglite.transaction(async (tx) => {
      await tx.query(
        "UPDATE public.custom_roles SET base_role = 'accounts_manager' WHERE id = $1",
        [CUSTOM_ROLE_ID],
      )
      await tx.query(
        'UPDATE public.role_permission_overrides SET is_granted = false' +
          ' WHERE tenant_id = $1 AND custom_role_id = $2 AND permission_key = $3',
        [TENANT_ID, CUSTOM_ROLE_ID, 'manageAccounting'],
      )
    })

    const after = await decide('manageAccounting')
    expect(after.kind).toBe('refused')
    if (after.kind === 'refused') {
      expect(after.code).toBe('PERMISSION_NOT_HELD')
    }
  })

  it('refuses the permission when the id of the person names no row, without falling back to the account', async () => {
    const decision = await decide(
      'manageCommissions',
      '99999999-9999-4999-8999-999999999999',
      ACCOUNT_ID,
    )
    expect(decision.kind).toBe('refused')
    if (decision.kind === 'refused') {
      expect(decision.code).toBe('NO_ACTIVE_ACTOR')
    }
  })

  it('refuses a person whose account has several rows in the company', async () => {
    const decision = await decide('manageCommissions', null, ACCOUNT_ID)
    expect(decision.kind).toBe('refused')
    if (decision.kind === 'refused') {
      expect(decision.code).toBe('AMBIGUOUS_ACTOR')
    }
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
