/** @jest-environment node */

/**
 * Station 4.6, P1-1 of the third review: the fresh permission read against a
 * company that changes the role of a person in ONE transaction.
 *
 * The hazard the review describes: under READ COMMITTED a reader that takes
 * the absence of an override in one statement and the base role in another
 * may combine the state before a change with the state after it. The company
 * changes the base role of the custom role of the person AND revokes the
 * override of that permission in ONE transaction:
 *
 *   - the state BEFORE the change refuses: the base role holds no permission
 *     of the station, and no override grants it;
 *   - the state AFTER the change refuses: the explicit refusal wins over
 *     the new base role;
 *   - a reader that sees the ABSENCE of the override before the commit and
 *     the NEW base role after it would GRANT a permission that no approved
 *     state carries.
 *
 * The suite proves, on a real PostgreSQL server with two sessions:
 *
 *   - the interleaving is real: a reader that takes the two rows in two
 *     statements grants the permission;
 *   - the helper refuses it in every state, and never grants it while the
 *     change is committed between its own reads: it reads the state of the
 *     company in ONE statement, so it sees the state before the change or the
 *     state after it, never a mix of the two.
 *
 * The connection comes from SALON46_PG_URL and is never written to a file.
 * Without that variable the suite is skipped, so the ordinary gate of the
 * repository stays green.
 */

import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { requireFreshPermission } from '@/lib/auth/require-fresh-permission'
import { ROLE_PERMISSIONS } from '@/lib/auth/roles'

const url = process.env.SALON46_PG_URL
const suite = url ? describe : describe.skip

jest.setTimeout(60_000)

/** The permission of the review: the role of the person holds it by default. */
const PERMISSION = 'manageAccounting' as const

interface TenantSession {
  client: pg.PoolClient
  db: TenantDb
  pid: number
}

/** One transaction of the application role, inside the context of the company. */
async function openTenant(pool: pg.Pool, tenantId: string): Promise<TenantSession> {
  const client = await pool.connect()
  const pid = Number(
    (await client.query('SELECT pg_backend_pid()::int AS pid')).rows[0]?.pid ?? 0,
  )
  await client.query('BEGIN')
  await client.query('SET LOCAL ROLE app_user')
  await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId])
  await client.query("SELECT set_config('app.branch_ids', $1, true)", ['*'])
  const db = drizzle(client, { schema }) as unknown as TenantDb
  return { client, db, pid }
}

/** A privileged statement, outside every tenant context. */
async function privileged<T = Record<string, unknown>>(
  pool: pg.Pool,
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const result = await pool.query(text, params)
  return result.rows as T[]
}

interface SeededCompany {
  pool: pg.Pool
  tenantId: string
  accountId: string
  userId: string
  customRoleId: string
}

/**
 * One company with one person: the person holds a custom role whose base
 * role is 'cashier', a role that holds no accounting permission, and the
 * company has no override of the permission at all.
 */
async function seedCompany(): Promise<SeededCompany> {
  const pool = new pg.Pool({ connectionString: url })
  const tenantId = randomUUID()
  const accountId = randomUUID()
  const userId = randomUUID()
  const customRoleId = randomUUID()

  await privileged(
    pool,
    'INSERT INTO public.tenants (id, name, slug, email, business_type, currency, tax_rate,' +
      " tax_inclusive, timezone) VALUES ($1, 'Fresh interleave', $2, $3, 'retail', 'KWD', 0," +
      " false, 'Asia/Kuwait')",
    [tenantId, 'fresh-interleave-' + tenantId.slice(0, 8), 'owner@interleave.test'],
  )
  const email = 'person-' + accountId.slice(0, 8) + '@interleave.test'
  await privileged(
    pool,
    'INSERT INTO public.accounts (id, email, password_hash, full_name)' +
      ' VALUES ($1, $2, $3, $4)',
    [accountId, email, 'h', 'Person'],
  )
  await privileged(
    pool,
    'INSERT INTO public.custom_roles (id, tenant_id, name, slug, base_role)' +
      " VALUES ($1, $2, 'Cashier of the salon', 'cashier-of-the-salon', 'cashier')",
    [customRoleId, tenantId],
  )
  await privileged(
    pool,
    'INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role,' +
      " access_mode, is_active, custom_role_id, account_id)" +
      ' VALUES ($1, $2, $3, $4, $5, $6, $7, true, $8, $9)',
    [userId, tenantId, email, 'h', 'Person', 'cashier', 'company', customRoleId, accountId],
  )
  // The account of the person is a member of the company: the helper reads
  // the membership in the same snapshot as the role and the overrides.
  await privileged(
    pool,
    'INSERT INTO public.account_tenants (id, account_id, tenant_id, role, is_owner,' +
      " is_active) VALUES ($1, $2, $3, 'cashier', false, true)",
    [randomUUID(), accountId, tenantId],
  )

  return { pool, tenantId, accountId, userId, customRoleId }
}

/**
 * The atomic change of the company: the base role of the custom role AND the
 * explicit refusal of the permission, in ONE transaction.
 */
async function applyAtomicChange(session: TenantSession, company: SeededCompany): Promise<void> {
  await session.client.query(
    "UPDATE public.custom_roles SET base_role = 'accounts_manager' WHERE id = $1",
    [company.customRoleId],
  )
  await session.client.query(
    'INSERT INTO public.role_permission_overrides (id, tenant_id, custom_role_id,' +
      ' permission_key, is_granted) VALUES ($1, $2, $3, $4, false)',
    [randomUUID(), company.tenantId, company.customRoleId, PERMISSION],
  )
}

/** The state before the change: the base role is the old one, no override. */
async function resetToOldState(pool: pg.Pool, company: SeededCompany): Promise<void> {
  await privileged(
    pool,
    "UPDATE public.custom_roles SET base_role = 'cashier' WHERE id = $1",
    [company.customRoleId],
  )
  await privileged(
    pool,
    'DELETE FROM public.role_permission_overrides WHERE tenant_id = $1 AND custom_role_id = $2',
    [company.tenantId, company.customRoleId],
  )
}

/** The decision of the helper, read in the transaction of the reader. */
function decide(session: TenantSession, company: SeededCompany) {
  return requireFreshPermission(session.db, {
    permission: PERMISSION,
    userId: company.userId,
    accountId: company.accountId,
  })
}

suite('station 4.6 P1-1: the fresh permission read against an atomic change of the role (PostgreSQL)', () => {
  it('never grants the permission while the company changes the role and the override in one transaction', async () => {
    const company = await seedCompany()
    const reader = await openTenant(company.pool, company.tenantId)
    const writer = await openTenant(company.pool, company.tenantId)

    try {
      // The state before the change refuses: the base role holds no
      // permission of the station, and no override grants it.
      const before = await decide(reader, company)
      expect(before.kind).toBe('refused')
      if (before.kind === 'refused') {
        expect(before.code).toBe('PERMISSION_NOT_HELD')
      }

      // The company applies the change in ONE transaction and does not commit
      // it yet: the state of the database is still the old one.
      await applyAtomicChange(writer, company)

      // The helper reads the state of the company: it must refuse, and it must
      // not see the change that is not committed.
      const during = await decide(reader, company)
      expect(during.kind).toBe('refused')
      if (during.kind === 'refused') {
        expect(during.code).toBe('PERMISSION_NOT_HELD')
      }

      // The change is committed: the explicit refusal wins over the new base
      // role, and the helper refuses again.
      await writer.client.query('COMMIT')
      const after = await decide(reader, company)
      expect(after.kind).toBe('refused')
      if (after.kind === 'refused') {
        expect(after.code).toBe('PERMISSION_NOT_HELD')
      }

      // The change is committed WHILE the helper reads: the helper reads the
      // state of the company in ONE statement, so it sees the state before the
      // commit or the state after it, and both refuse.
      for (let round = 0; round < 5; round += 1) {
        await resetToOldState(company.pool, company)
        await writer.client.query('BEGIN')
        await applyAtomicChange(writer, company)

        const [decision] = await Promise.all([
          decide(reader, company),
          writer.client.query('COMMIT'),
        ])
        expect(decision.kind).toBe('refused')
        if (decision.kind === 'refused') {
          expect(decision.code).toBe('PERMISSION_NOT_HELD')
        }
      }
    } finally {
      await writer.client.query('ROLLBACK').catch(() => undefined)
      await reader.client.query('ROLLBACK').catch(() => undefined)
      writer.client.release()
      reader.client.release()
      await company.pool.end()
    }
  })

  it('the interleaving that grants a permission no approved state carries is real, and the helper refuses it', async () => {
    const company = await seedCompany()
    const reader = await openTenant(company.pool, company.tenantId)
    const writer = await openTenant(company.pool, company.tenantId)

    try {
      // The state before the change: the absence of the override.
      const overrides = await reader.client.query(
        'SELECT count(*)::int AS rows FROM public.role_permission_overrides' +
          ' WHERE tenant_id = $1 AND custom_role_id = $2 AND permission_key = $3',
        [company.tenantId, company.customRoleId, PERMISSION],
      )
      expect(overrides.rows[0]?.rows).toBe(0)

      // The company changes the base role and the override in ONE transaction.
      await applyAtomicChange(writer, company)

      // The reader of the old shape takes the ABSENCE of the override BEFORE
      // the commit...
      const absence = await reader.client.query(
        'SELECT count(*)::int AS rows FROM public.role_permission_overrides' +
          ' WHERE tenant_id = $1 AND custom_role_id = $2 AND permission_key = $3',
        [company.tenantId, company.customRoleId, PERMISSION],
      )
      expect(absence.rows[0]?.rows).toBe(0)

      // ...and the base role AFTER it: the two rows belong to two different
      // states of the company.
      await writer.client.query('COMMIT')
      const role = await reader.client.query(
        'SELECT base_role::text AS base_role FROM public.custom_roles WHERE id = $1',
        [company.customRoleId],
      )
      expect(role.rows[0]?.base_role).toBe('accounts_manager')

      // The old shape grants the permission: no refusal row and a base role
      // that holds it. The permission is granted by a state that never was
      // committed.
      const naiveGrant =
        absence.rows[0]?.rows === 0 &&
        (ROLE_PERMISSIONS[PERMISSION] as readonly string[]).includes(
          String(role.rows[0]?.base_role),
        )
      expect(naiveGrant).toBe(true)

      // The helper reads the state of the company in ONE statement: it sees
      // the state after the commit, where the explicit refusal wins.
      const decision = await decide(reader, company)
      expect(decision.kind).toBe('refused')
      if (decision.kind === 'refused') {
        expect(decision.code).toBe('PERMISSION_NOT_HELD')
      }
    } finally {
      await writer.client.query('ROLLBACK').catch(() => undefined)
      await reader.client.query('ROLLBACK').catch(() => undefined)
      writer.client.release()
      reader.client.release()
      await company.pool.end()
    }
  })
})
