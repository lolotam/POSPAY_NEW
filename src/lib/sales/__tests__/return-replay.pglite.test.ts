/** @jest-environment node */

/**
 * Station 4.5, step 6: the authorization of a replayed return
 * (docs/pospay/specs/salon-4-5-plan.md, section 1.7).
 *
 * The finding this closes: a completed idempotency key released its stored body
 * as soon as the key, the actor and the request hash matched. A person who lost
 * the branch of the return, or the register of the branch the invoice was sold
 * in, still received the cached answer of a write they may no longer do.
 */

import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { drizzle } from 'drizzle-orm/node-postgres'
import type { PoolClient } from 'pg'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import * as schema from '@/lib/db/schema'
import type { TenantDb } from '@/lib/db/tenant-context'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import { COMPANY_SCOPE, type BranchScope } from '@/lib/branches/scope'
import { reserveOrReplay, type IdempotencyReservation } from '@/lib/idempotency'
import { ReturnReplayRefusal, authorizeReturnReplay } from '@/lib/sales/return-replay'

const TENANT = '11111111-1111-4111-8111-111111114301'
const ACTIVITY = 'aaaa1111-1111-4111-8111-111111114301'
const BRANCH_A = 'bbbb1111-1111-4111-8111-111111114301'
const BRANCH_C = 'bbbb2222-2222-4222-8222-111111114302'
const ACTOR = 'cccc1111-1111-4111-8111-111111114301'
const REGISTER_A = 'dddd1111-1111-4111-8111-111111114301'
const REGISTER_C = 'dddd2222-2222-4222-8222-111111114302'
const ORIGINAL = 'eeee1111-1111-4111-8111-111111114301'
const RETURN = 'eeee2222-2222-4222-8222-111111114302'
const MANUAL_RETURN = 'eeee3333-3333-4333-8333-111111114303'
const KEY = 'ffff1111-1111-4111-8111-111111114301'

let pglite: PGliteType

async function query<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const res = await pglite.query<T>(text, params)
  return res.rows
}

type TxQuery = <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<T[]>

/** Runs the callback in a transaction of the tenant role, with the branch scope given. */
async function inTenantTransaction<T>(
  branchScope: string,
  callback: (tx: TenantDb, run: TxQuery) => Promise<T>,
): Promise<T> {
  return pglite.transaction(async (pgTx) => {
    await pgTx.exec('SET LOCAL ROLE app_user')
    await pgTx.query("SELECT set_config('app.tenant_id', $1, true)", [TENANT])
    await pgTx.query("SELECT set_config('app.branch_ids', $1, true)", [branchScope])

    async function run<R = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<R[]> {
      const res = await pgTx.query(text, params)
      return res.rows as R[]
    }

    const client = {
      async query(
        queryOrText: string | { text: string; values?: unknown[]; rowMode?: 'array' },
        values?: unknown[],
      ) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params = values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined
        const res = await pgTx.query(text, params, rowMode === 'array' ? { rowMode: 'array' } : undefined)
        return {
          rows: res.rows,
          rowCount: res.affectedRows ?? res.rows.length,
          fields: res.fields,
          command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
        }
      },
      release: () => {},
    }
    const db = drizzle(client as unknown as PoolClient, { schema })
    return callback(db as unknown as TenantDb, run)
  })
}

/** Wraps a handle so the test can count writes, including a conflict insert or key refresh. */
function countingWrites<T extends object>(db: T): { db: T; count: () => number } {
  let writes = 0
  const proxy = new Proxy(db, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver)
      if (typeof value !== 'function') return value
      if (prop === 'insert' || prop === 'update' || prop === 'delete') {
        return (...args: unknown[]) => {
          writes += 1
          return Reflect.apply(value, target, args)
        }
      }
      return value.bind(target)
    },
  })
  return { db: proxy, count: () => writes }
}

const SCOPE_A_C: BranchScope = { mode: 'scoped', branchIds: [BRANCH_A, BRANCH_C] }
const SCOPE_C: BranchScope = { mode: 'scoped', branchIds: [BRANCH_C] }
const SCOPE_A: BranchScope = { mode: 'scoped', branchIds: [BRANCH_A] }

function reservation(overrides: Partial<IdempotencyReservation> = {}): IdempotencyReservation {
  return {
    tenantId: TENANT,
    scope: 'sale.return',
    key: KEY,
    userId: ACTOR,
    membershipId: null,
    membershipActive: true,
    routeResources: { returnAgainst: ORIGINAL },
    requestHash: 'a'.repeat(64),
    ...overrides,
  }
}

describe('station 4.5 step 6: the authorization of a replayed return (PGlite)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await query(
      "INSERT INTO public.tenants (id, name, slug, email, business_type, currency, timezone) VALUES" +
        " ($1, 'Salon 4.5 replay', 'salon-45-replay', 'replay@salon45.test', 'salon', 'KWD', 'Asia/Kuwait')",
      [TENANT],
    )
    await query(
      "INSERT INTO public.activities (id, tenant_id, name, business_type, is_default, is_active) VALUES" +
        " ($1, $2, 'Salon', 'salon', true, true)",
      [ACTIVITY, TENANT],
    )
    await query(
      'INSERT INTO public.branches (id, tenant_id, activity_id, name, code, is_default, is_active, timezone) VALUES' +
        " ($1, $3, $4, 'A', 'BR-A', true, true, 'Asia/Kuwait')," +
        " ($2, $3, $4, 'C', 'BR-C', false, true, 'Asia/Kuwait')",
      [BRANCH_A, BRANCH_C, TENANT, ACTIVITY],
    )
    await query(
      'INSERT INTO public.users (id, tenant_id, email, password_hash, full_name, role, access_mode, is_active) VALUES' +
        " ($1, $2, 'actor@replay45.test', 'h', 'Actor', 'manager', 'scoped', true)",
      [ACTOR, TENANT],
    )
    await query(
      'INSERT INTO public.pos_profiles (id, tenant_id, name, branch_id, status) VALUES' +
        " ($1, $3, 'Register A', $4, 'active'), ($2, $3, 'Register C', $5, 'active')",
      [REGISTER_A, REGISTER_C, TENANT, BRANCH_A, BRANCH_C],
    )
    await query(
      'INSERT INTO public.pos_profile_users (tenant_id, pos_profile_id, user_id) VALUES ($1, $2, $3)',
      [TENANT, REGISTER_A, ACTOR],
    )
  }, 240_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(async () => {
    await pglite.exec(
      'DELETE FROM public.idempotency_keys;' +
        ' DELETE FROM public.sales;' +
        ' DELETE FROM public.pos_profile_users;',
    )
    await query(
      'INSERT INTO public.pos_profile_users (tenant_id, pos_profile_id, user_id) VALUES ($1, $2, $3)',
      [TENANT, REGISTER_A, ACTOR],
    )
    await query(
      'INSERT INTO public.sales (id, tenant_id, invoice_no, branch_id, subtotal, discount_amount,' +
        ' tax_amount, total, paid_amount, status, is_return)' +
        " VALUES ($1, $2, 'INV-1', $3, '0.000', '0.000', '0.000', '0.000', '0.000', 'completed', false)," +
        " ($4, $2, 'RTN-1', $5, '0.000', '0.000', '0.000', '0.000', '0.000', 'completed', true)," +
        " ($6, $2, 'RTN-M', $5, '0.000', '0.000', '0.000', '0.000', '0.000', 'completed', true)",
      [ORIGINAL, TENANT, BRANCH_A, RETURN, BRANCH_C, MANUAL_RETURN],
    )
    await query('UPDATE public.sales SET return_against = $1, original_branch_id = $2 WHERE id = $3', [
      ORIGINAL,
      BRANCH_A,
      RETURN,
    ])
  })

  it('authorizes a replay whose two branches are inside the scope of the actor', async () => {
    await expect(
      inTenantTransaction(BRANCH_A + ',' + BRANCH_C, async (tx) =>
        authorizeReturnReplay(tx, {
          tenantId: TENANT,
          userId: ACTOR,
          scope: SCOPE_A_C,
          resourceId: RETURN,
          routeResources: { returnAgainst: ORIGINAL },
        }),
      ),
    ).resolves.toBeUndefined()
  })

  it('authorizes a replay of a manual return that carries no invoice', async () => {
    // A manual return of the POS has no origin branch and no register of an
    // origin to prove: the branch of the return alone decides the replay.
    await expect(
      inTenantTransaction(BRANCH_C, async (tx) =>
        authorizeReturnReplay(tx, {
          tenantId: TENANT,
          userId: ACTOR,
          scope: SCOPE_C,
          resourceId: MANUAL_RETURN,
          routeResources: {},
        }),
      ),
    ).resolves.toBeUndefined()
  })

  it.each([
    ['a key that names an invoice for a manual return', { returnAgainst: ORIGINAL }, MANUAL_RETURN],
    ['a key without an invoice for a linked return', {}, RETURN],
  ])('fails closed on %s', async (_label, routeResources, resourceId) => {
    await expect(
      inTenantTransaction('*', (tx) => authorizeReturnReplay(tx, {
        tenantId: TENANT,
        userId: ACTOR,
        scope: COMPANY_SCOPE,
        resourceId,
        routeResources,
      })),
    ).rejects.toMatchObject({ status: 409, code: 'IDEMPOTENCY_SCOPE_UNKNOWN' })
  })

  it('refuses a manual return replay when the actor lost the branch of the return', async () => {
    const caught = await inTenantTransaction('*', async (tx) => {
      try {
        await authorizeReturnReplay(tx, {
          tenantId: TENANT,
          userId: ACTOR,
          scope: SCOPE_A,
          resourceId: MANUAL_RETURN,
          routeResources: {},
        })
        return null
      } catch (error) {
        return error
      }
    })

    expect(caught).toBeInstanceOf(ReturnReplayRefusal)
    expect((caught as ReturnReplayRefusal).code).toBe('RETURN_REPLAY_FORBIDDEN')
    expect((caught as ReturnReplayRefusal).status).toBe(403)
  })

  it.each([['origin', BRANCH_C, SCOPE_C], ['destination', BRANCH_A, SCOPE_A]])(
    'refuses a replay when the actor lost the %s branch', async (_branch, branchId, scope) => {
    const caught = await inTenantTransaction(branchId, async (tx) => {
      try {
        await authorizeReturnReplay(tx, {
          tenantId: TENANT,
          userId: ACTOR,
          scope,
          resourceId: RETURN,
          routeResources: { returnAgainst: ORIGINAL },
        })
        return null
      } catch (error) {
        return error
      }
    })

    expect(caught).toBeInstanceOf(ReturnReplayRefusal)
    expect((caught as ReturnReplayRefusal).code).toBe('RETURN_REPLAY_FORBIDDEN')
    expect((caught as ReturnReplayRefusal).status).toBe(403)
  })

  it('fails closed when a retained key names the original but cannot prove which return was written', async () => {
    await expect(inTenantTransaction('*', (tx) => authorizeReturnReplay(tx, {
      tenantId: TENANT,
      userId: ACTOR,
      scope: COMPANY_SCOPE,
      resourceId: null,
      routeResources: { returnAgainst: ORIGINAL },
    }))).rejects.toMatchObject({ status: 409, code: 'IDEMPOTENCY_SCOPE_UNKNOWN' })
  })

  it('refuses a cross-branch replay once the register of the origin is no longer assigned, even to a company-wide actor', async () => {
    await pglite.exec('DELETE FROM public.pos_profile_users;')

    const caught = await inTenantTransaction('*', async (tx) => {
      try {
        await authorizeReturnReplay(tx, {
          tenantId: TENANT,
          userId: ACTOR,
          scope: COMPANY_SCOPE,
          resourceId: RETURN,
          routeResources: { returnAgainst: ORIGINAL },
        })
        return null
      } catch (error) {
        return error
      }
    })

    expect(caught).toBeInstanceOf(ReturnReplayRefusal)
    expect((caught as ReturnReplayRefusal).code).toBe('RETURN_REPLAY_FORBIDDEN')
    expect((caught as ReturnReplayRefusal).status).toBe(403)
  })

  it('fails closed on a key that cannot be proved from persisted evidence', async () => {
    const caught = await inTenantTransaction('*', async (tx) => {
      try {
        await authorizeReturnReplay(tx, {
          tenantId: TENANT,
          userId: ACTOR,
          scope: COMPANY_SCOPE,
          resourceId: null,
          routeResources: {},
        })
        return null
      } catch (error) {
        return error
      }
    })

    expect(caught).toBeInstanceOf(ReturnReplayRefusal)
    expect((caught as ReturnReplayRefusal).code).toBe('IDEMPOTENCY_SCOPE_UNKNOWN')
    expect((caught as ReturnReplayRefusal).status).toBe(409)
  })

  it('releases a completed replay without a write and runs the authorization first', async () => {
    await query(
      'INSERT INTO public.idempotency_keys (tenant_id, scope, key, user_id, route_resources,' +
        ' branch_id, request_hash, status, response_status, response_body, resource_id)' +
        " VALUES ($1, 'sale.return', $2, $3, $4::jsonb, $5, $6, 'done', 200, $7::jsonb, $8)",
      [
        TENANT,
        KEY,
        ACTOR,
        JSON.stringify({ returnAgainst: ORIGINAL }),
        BRANCH_C,
        'a'.repeat(64),
        JSON.stringify({ id: RETURN, total: '0.000' }),
        RETURN,
      ],
    )

    const outcome = await inTenantTransaction('*', async (tx) => {
      const counted = countingWrites(tx)
      const result = await reserveOrReplay(
        counted.db as unknown as TenantDb,
        reservation(),
        COMPANY_SCOPE,
        async (key) => {
          await authorizeReturnReplay(tx, {
            tenantId: TENANT,
            userId: ACTOR,
            scope: COMPANY_SCOPE,
            resourceId: key.resourceId,
            routeResources: (key.routeResources ?? {}) as Record<string, unknown>,
          })
          return null
        },
      )
      return { result, writes: counted.count() }
    })

    expect(outcome.result.kind).toBe('replay')
    expect(outcome.writes).toBe(0)
    if (outcome.result.kind === 'replay') {
      expect(outcome.result.response.headers.get('Idempotent-Replay')).toBe('true')
      expect(await outcome.result.response.json()).toEqual({ id: RETURN, total: '0.000' })
    }
  })

  it('answers the refusal of the authorization without the cached body', async () => {
    await query(
      'INSERT INTO public.idempotency_keys (tenant_id, scope, key, user_id, route_resources,' +
        ' branch_id, request_hash, status, response_status, response_body, resource_id)' +
        " VALUES ($1, 'sale.return', $2, $3, $4::jsonb, $5, $6, 'done', 200, $7::jsonb, $8)",
      [
        TENANT,
        KEY,
        ACTOR,
        JSON.stringify({ returnAgainst: ORIGINAL }),
        BRANCH_C,
        'a'.repeat(64),
        JSON.stringify({ id: RETURN, total: '0.000' }),
        RETURN,
      ],
    )
    await pglite.exec('DELETE FROM public.pos_profile_users;')

    const outcome = await inTenantTransaction('*', async (tx) => {
      return reserveOrReplay(tx, reservation(), COMPANY_SCOPE, async (key) => {
        try {
          await authorizeReturnReplay(tx, {
            tenantId: TENANT,
            userId: ACTOR,
            scope: COMPANY_SCOPE,
            resourceId: key.resourceId,
            routeResources: (key.routeResources ?? {}) as Record<string, unknown>,
          })
          return null
        } catch {
          return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
        }
      })
    })

    expect(outcome.kind).toBe('reject')
    if (outcome.kind === 'reject') {
      expect(outcome.response.status).toBe(403)
      const body = (await outcome.response.json()) as Record<string, unknown>
      expect(body).toEqual({ error: 'Forbidden' })
    }
  })

  it('still reserves a key it has never seen', async () => {
    const outcome = await inTenantTransaction('*', async (tx) => {
      return reserveOrReplay(tx, reservation({ key: randomUUID() }), COMPANY_SCOPE)
    })
    expect(outcome.kind).toBe('reserved')
  })
})
