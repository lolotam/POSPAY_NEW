/** @jest-environment node */
/**
 * PostgreSQL delivery policy slot 2b lock-order verification (spec 020 SC-010).
 *
 * Execution modes:
 * - Throwaway local mode (`TEST_PG_URL` without supervised env markers): creates
 *   and drops a suite-local `qa_delivery_*` database on localhost.
 * - Supervised runtime mode (034 T007, `hasSupervisedEnvMarkers(process.env)`):
 *   skips suite-local CREATE/DROP DATABASE hooks and connects via
 *   `createSupervisedPgPool` scoped to this suite.
 *
 * Scope: 6 two-writer serialization tests plus 1 three-writer barrier test
 * (policy config, new delivery acceptance, existing order writer).
 */

import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { readMigrationFiles } from 'drizzle-orm/migrator'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import { Pool, type PoolClient } from 'pg'
import * as schema from '@/lib/db/schema'
import { seedRestaurantDeliveryFixture } from '@/lib/db/test-support/restaurant-delivery-fixture'
import { localhostUrl } from '@/lib/db/test-support/offline-bootstrap'
import { lockDeliveryPolicy } from '@/lib/pos/delivery/locks'
import {
  createSupervisedPgPool,
  hasSupervisedEnvMarkers,
  runSuiteLocalAdminHook,
  type SupervisedPgPoolHandle,
} from '@/lib/db/test-support/restaurant-pg18-supervised-runtime'

const SUITE_PATH = 'src/app/api/__tests__/restaurant-delivery-lock-order.pg.test.ts'
const supervisedMode = hasSupervisedEnvMarkers(process.env)
const testPgUrl = supervisedMode ? undefined : process.env.TEST_PG_URL
const describeIf = supervisedMode || testPgUrl ? describe : describe.skip

interface Tx {
  client: PoolClient
  db: NodePgDatabase<typeof schema>
  pid: number
}

async function beginTx(pool: Pool): Promise<Tx> {
  const client = await pool.connect()
  const { rows } = await client.query<{ pid: number }>('select pg_backend_pid() as pid')
  await client.query('begin')
  await client.query("SET LOCAL statement_timeout = '10000ms'")
  await client.query("SET LOCAL lock_timeout = '8000ms'")
  return { client, db: drizzle(client, { schema }), pid: rows[0].pid }
}

function release(tx: Tx, completed: boolean): void {
  if (completed) {
    tx.client.release()
    return
  }
  tx.client.release(true)
}

async function bounded<T>(promise: Promise<T>, ms = 10_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('race participant did not finish within the bound')), ms)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function waitForLockWait(observer: PoolClient, pid: number): Promise<void> {
  const deadline = Date.now() + 6000
  while (Date.now() < deadline) {
    const { rows } = await observer.query<{ blocked: boolean }>(
      "select exists(select 1 from pg_stat_activity where pid = $1 and wait_event_type = 'Lock') as blocked",
      [pid],
    )
    if (rows[0]?.blocked) return
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  throw new Error('the participant did not wait for the lock of the other transaction')
}

async function waitForBlockedBy(observer: PoolClient, blockedPid: number, blockerPid: number): Promise<void> {
  const deadline = Date.now() + 6000
  while (Date.now() < deadline) {
    const { rows } = await observer.query<{ blocked: boolean }>(
      "select exists(select 1 from pg_stat_activity where pid = $1 and wait_event_type = 'Lock' and $2 = any(pg_blocking_pids($1))) as blocked",
      [blockedPid, blockerPid],
    )
    if (rows[0]?.blocked) return
    await new Promise(resolve => setTimeout(resolve, 20))
  }
  throw new Error('the participant was not blocked by the expected transaction lock')
}

async function deadlockCount(observer: PoolClient): Promise<number> {
  const { rows } = await observer.query<{ deadlocks: string }>(
    'select deadlocks::text as deadlocks from pg_stat_database where datname = current_database()',
  )
  return Number(rows[0]?.deadlocks ?? 0)
}

async function seedDraftOrder(
  pool: Pool,
  input: { tenantId: string; branchId: string },
): Promise<string> {
  const id = randomUUID()
  await pool.query(
    "insert into restaurant_orders (id, tenant_id, branch_id, order_no, order_type, delivery_policy_state, delivery_fee, client_order_id) values ($1, $2, $3, $4, 'delivery', 'draft', null, $5)",
    [id, input.tenantId, input.branchId, 'ORD-' + id.slice(0, 8), randomUUID()],
  )
  return id
}

async function insertPolicy(
  client: PoolClient,
  input: {
    tenantId: string
    branchId: string
    updatedBy: string
    revision: number
    isActive: boolean
    weeklyHours: string | null
  },
): Promise<void> {
  await client.query(
    'insert into restaurant_delivery_policies (tenant_id, branch_id, is_active, revision, weekly_hours, activated_at, updated_by, updated_at) values ($1, $2, $3, $4, $5::jsonb, case when $3 then now() else null end, $6, now())',
    [input.tenantId, input.branchId, input.isActive, input.revision, input.weeklyHours, input.updatedBy],
  )
}

async function insertArea(
  client: PoolClient,
  input: { tenantId: string; branchId: string; fee?: string },
): Promise<void> {
  await client.query(
    "insert into restaurant_delivery_areas (tenant_id, branch_id, name_ar, name_en, normalized_name_ar, normalized_name_en, fee, minimum_order, free_delivery_from, is_active, updated_at) values ($1, $2, 'السالمية', 'Salmiya', 'السالمية', 'salmiya', $3, '3.000', null, true, now())",
    [input.tenantId, input.branchId, input.fee ?? '0.750'],
  )
}

describeIf('delivery policy slot 2b lock order (PostgreSQL)', () => {
  let adminPool: Pool | undefined
  let supervisedPoolHandle: SupervisedPgPoolHandle | undefined
  let pool: Pool
  let databaseName: string | undefined

  beforeAll(async () => {
    if (supervisedMode) {
      const createHook = await runSuiteLocalAdminHook(process.env, 'create_database', async () => {
        throw new Error('Suite-local CREATE DATABASE must be skipped in supervised mode')
      })
      expect(createHook.skipped).toBe(true)
      supervisedPoolHandle = createSupervisedPgPool({
        env: process.env,
        expectedSuite: SUITE_PATH,
        max: 12,
        statementTimeoutMs: 20_000,
      })
      databaseName = supervisedPoolHandle.databaseName
      pool = supervisedPoolHandle.pool as unknown as Pool
    } else {
      const url = localhostUrl(testPgUrl!)
      adminPool = new Pool({ connectionString: url.toString() })
      const name = 'qa_delivery_' + randomUUID().replaceAll('-', '')
      const createHook = await runSuiteLocalAdminHook(process.env, 'create_database', async () => {
        await adminPool!.query('CREATE DATABASE "' + name + '" TEMPLATE template0')
      })
      expect(createHook.skipped).toBe(false)
      databaseName = name
      url.pathname = '/' + name
      pool = new Pool({ connectionString: url.toString(), max: 12, statement_timeout: 20_000 })
    }
    const migrations = readMigrationFiles({ migrationsFolder: path.join(process.cwd(), 'drizzle') })
    for (const migration of migrations) {
      for (const statement of migration.sql) {
        if (!statement.trim()) continue
        try {
          await pool.query(statement)
        } catch (error) {
          throw new Error('Migration replay failed at ' + migration.folderMillis + ': ' + String(error), { cause: error })
        }
      }
    }
  }, 180_000)

  afterAll(async () => {
    try {
      if (supervisedPoolHandle) {
        await supervisedPoolHandle.end()
      } else {
        await pool?.end()
      }
      await runSuiteLocalAdminHook(process.env, 'drop_database', async () => {
        if (databaseName && adminPool) await adminPool.query('DROP DATABASE "' + databaseName + '"')
      })
    } finally {
      await adminPool?.end()
    }
  })

  it('serializes an existing-policy configuration change with a simultaneous acceptance and exposes the committed revision', async () => {
    const f = await seedRestaurantDeliveryFixture(pool, '_existing')
    const orderId = await seedDraftOrder(pool, { tenantId: f.a.tenantId, branchId: f.a1.branchId })
    const observer = await pool.connect()
    const deadlocksBefore = await deadlockCount(observer)
    const config = await beginTx(pool)
    let configDone = false
    let acceptanceDone = false
    let acceptance: Tx | undefined
    try {
      const configLock = await lockDeliveryPolicy(config.db, f.a.tenantId, f.a1.branchId, 'update')
      expect(configLock).toMatchObject({ branchFound: true, parentLocked: false, mode: 'update' })
      expect(configLock.policy?.revision).toBe(3)

      acceptance = await beginTx(pool)
      const pending = lockDeliveryPolicy(acceptance.db, f.a.tenantId, f.a1.branchId, 'share').then(async (locked) => {
        await acceptance!.client.query('select id from restaurant_orders where id = $1 for update', [orderId])
        await acceptance!.client.query("update restaurant_orders set delivery_notes = 'accepted', updated_at = now() where id = $1", [orderId])
        return locked
      })
      pending.catch(() => {})
      await waitForLockWait(observer, acceptance.pid)

      await config.client.query(
        'update restaurant_delivery_policies set revision = revision + 1, updated_at = now() where tenant_id = $1 and branch_id = $2',
        [f.a.tenantId, f.a1.branchId],
      )
      await config.client.query('commit')
      configDone = true

      const locked = await bounded(pending)
      expect(locked.policy?.revision).toBe(4)
      expect(locked.parentLocked).toBe(false)
      await bounded(acceptance.client.query('commit'))
      acceptanceDone = true

      const { rows: [policy] } = await pool.query<{ revision: number }>(
        'select revision from restaurant_delivery_policies where tenant_id = $1 and branch_id = $2',
        [f.a.tenantId, f.a1.branchId],
      )
      expect(policy.revision).toBe(4)
      const { rows: [order] } = await pool.query<{ delivery_notes: string | null }>(
        'select delivery_notes from restaurant_orders where id = $1',
        [orderId],
      )
      expect(order.delivery_notes).toBe('accepted')
      expect(await deadlockCount(observer)).toBe(deadlocksBefore)
    } finally {
      if (acceptance) release(acceptance, acceptanceDone)
      release(config, configDone)
      observer.release()
    }
  }, 60_000)

  it('serializes an existing order writer before configuration through slot 2b without a deadlock', async () => {
    const f = await seedRestaurantDeliveryFixture(pool, '_writer')
    const orderId = await seedDraftOrder(pool, { tenantId: f.a.tenantId, branchId: f.a1.branchId })
    const observer = await pool.connect()
    const deadlocksBefore = await deadlockCount(observer)
    const writer = await beginTx(pool)
    let writerDone = false
    let configDone = false
    let config: Tx | undefined
    try {
      const writerLock = await lockDeliveryPolicy(writer.db, f.a.tenantId, f.a1.branchId, 'share')
      expect(writerLock.policy?.revision).toBe(3)
      await writer.client.query('select id from restaurant_orders where id = $1 for update', [orderId])
      await writer.client.query("update restaurant_orders set delivery_notes = 'writer', updated_at = now() where id = $1", [orderId])

      config = await beginTx(pool)
      const pending = lockDeliveryPolicy(config.db, f.a.tenantId, f.a1.branchId, 'update').then(async (locked) => {
        await config!.client.query(
          'update restaurant_delivery_policies set revision = revision + 1, updated_at = now() where tenant_id = $1 and branch_id = $2',
          [f.a.tenantId, f.a1.branchId],
        )
        return locked
      })
      pending.catch(() => {})
      await waitForLockWait(observer, config.pid)

      await writer.client.query('commit')
      writerDone = true
      const locked = await bounded(pending)
      expect(locked.policy?.revision).toBe(3)
      await bounded(config.client.query('commit'))
      configDone = true

      const { rows: [policy] } = await pool.query<{ revision: number }>(
        'select revision from restaurant_delivery_policies where tenant_id = $1 and branch_id = $2',
        [f.a.tenantId, f.a1.branchId],
      )
      expect(policy.revision).toBe(4)
      const { rows: [order] } = await pool.query<{ delivery_notes: string | null }>(
        'select delivery_notes from restaurant_orders where id = $1',
        [orderId],
      )
      expect(order.delivery_notes).toBe('writer')
      expect(await deadlockCount(observer)).toBe(deadlocksBefore)
    } finally {
      if (config) release(config, configDone)
      release(writer, writerDone)
      observer.release()
    }
  }, 60_000)

  it('creates the first policy under the parent branch lock while acceptance waits and re-reads the new policy', async () => {
    const f = await seedRestaurantDeliveryFixture(pool, '_first')
    const orderId = await seedDraftOrder(pool, { tenantId: f.b.tenantId, branchId: f.b2.branchId })
    const observer = await pool.connect()
    const deadlocksBefore = await deadlockCount(observer)
    const config = await beginTx(pool)
    let configDone = false
    let acceptanceDone = false
    let acceptance: Tx | undefined
    try {
      const configLock = await lockDeliveryPolicy(config.db, f.b.tenantId, f.b2.branchId, 'update')
      expect(configLock).toEqual({ policy: null, branchFound: true, parentLocked: true, mode: 'update' })
      await insertPolicy(config.client, {
        tenantId: f.b.tenantId,
        branchId: f.b2.branchId,
        updatedBy: f.ownerB.id,
        revision: 1,
        isActive: true,
        weeklyHours: JSON.stringify({ sunday: { mode: 'closed' } }),
      })
      await insertArea(config.client, { tenantId: f.b.tenantId, branchId: f.b2.branchId })

      acceptance = await beginTx(pool)
      const pending = lockDeliveryPolicy(acceptance.db, f.b.tenantId, f.b2.branchId, 'share').then(async (locked) => {
        await acceptance!.client.query('select id from restaurant_orders where id = $1 for update', [orderId])
        await acceptance!.client.query("update restaurant_orders set delivery_notes = 'accepted-first', updated_at = now() where id = $1", [orderId])
        return locked
      })
      pending.catch(() => {})
      await waitForLockWait(observer, acceptance.pid)

      await config.client.query('commit')
      configDone = true
      const locked = await bounded(pending)
      expect(locked).toMatchObject({
        branchFound: true,
        parentLocked: true,
        mode: 'share',
        policy: { tenantId: f.b.tenantId, branchId: f.b2.branchId, revision: 1, isActive: true },
      })
      await bounded(acceptance.client.query('commit'))
      acceptanceDone = true

      const { rows: [counts] } = await pool.query<{ policies: number; areas: number }>(
        'select (select count(*)::int from restaurant_delivery_policies where tenant_id = $1 and branch_id = $2) as policies, (select count(*)::int from restaurant_delivery_areas where tenant_id = $1 and branch_id = $2) as areas',
        [f.b.tenantId, f.b2.branchId],
      )
      expect(counts).toEqual({ policies: 1, areas: 1 })
      expect(await deadlockCount(observer)).toBe(deadlocksBefore)
    } finally {
      if (acceptance) release(acceptance, acceptanceDone)
      release(config, configDone)
      observer.release()
    }
  }, 60_000)

  it('holds the parent branch share lock for acceptance while configuration waits to create the first policy', async () => {
    const f = await seedRestaurantDeliveryFixture(pool, '_manual')
    const orderId = await seedDraftOrder(pool, { tenantId: f.b.tenantId, branchId: f.b2.branchId })
    const observer = await pool.connect()
    const deadlocksBefore = await deadlockCount(observer)
    const acceptance = await beginTx(pool)
    let acceptanceDone = false
    let configDone = false
    let config: Tx | undefined
    try {
      const acceptanceLock = await lockDeliveryPolicy(acceptance.db, f.b.tenantId, f.b2.branchId, 'share')
      expect(acceptanceLock).toEqual({ policy: null, branchFound: true, parentLocked: true, mode: 'share' })
      await acceptance.client.query('select id from restaurant_orders where id = $1 for update', [orderId])
      await acceptance.client.query("update restaurant_orders set delivery_notes = 'manual-accepted', updated_at = now() where id = $1", [orderId])

      config = await beginTx(pool)
      const pending = lockDeliveryPolicy(config.db, f.b.tenantId, f.b2.branchId, 'update').then(async (locked) => {
        expect(locked).toEqual({ policy: null, branchFound: true, parentLocked: true, mode: 'update' })
        await insertPolicy(config!.client, {
          tenantId: f.b.tenantId,
          branchId: f.b2.branchId,
          updatedBy: f.ownerB.id,
          revision: 1,
          isActive: false,
          weeklyHours: null,
        })
        await insertArea(config!.client, { tenantId: f.b.tenantId, branchId: f.b2.branchId })
        return locked
      })
      pending.catch(() => {})
      await waitForLockWait(observer, config.pid)

      await acceptance.client.query('commit')
      acceptanceDone = true
      await bounded(pending)
      await bounded(config.client.query('commit'))
      configDone = true

      const { rows: [policy] } = await pool.query<{ revision: number; is_active: boolean }>(
        'select revision, is_active from restaurant_delivery_policies where tenant_id = $1 and branch_id = $2',
        [f.b.tenantId, f.b2.branchId],
      )
      expect(policy).toEqual({ revision: 1, is_active: false })
      const { rows: [order] } = await pool.query<{ delivery_notes: string | null }>(
        'select delivery_notes from restaurant_orders where id = $1',
        [orderId],
      )
      expect(order.delivery_notes).toBe('manual-accepted')
      expect(await deadlockCount(observer)).toBe(deadlocksBefore)
    } finally {
      if (config) release(config, configDone)
      release(acceptance, acceptanceDone)
      observer.release()
    }
  }, 60_000)

  it('serializes activation and a tariff change so acceptance observes the active policy and the new fee', async () => {
    const f = await seedRestaurantDeliveryFixture(pool, '_activate')
    const orderId = await seedDraftOrder(pool, { tenantId: f.a.tenantId, branchId: f.a2.branchId })
    const observer = await pool.connect()
    const deadlocksBefore = await deadlockCount(observer)
    const config = await beginTx(pool)
    let configDone = false
    let acceptanceDone = false
    let acceptance: Tx | undefined
    try {
      const configLock = await lockDeliveryPolicy(config.db, f.a.tenantId, f.a2.branchId, 'update')
      expect(configLock.policy).toMatchObject({ revision: 1, isActive: false })

      acceptance = await beginTx(pool)
      const pending = lockDeliveryPolicy(acceptance.db, f.a.tenantId, f.a2.branchId, 'share').then(async (locked) => {
        const { rows: [area] } = await acceptance!.client.query<{ fee: string }>(
          'select fee from restaurant_delivery_areas where id = $1',
          [f.areas.a2Active!.id],
        )
        await acceptance!.client.query('select id from restaurant_orders where id = $1 for update', [orderId])
        await acceptance!.client.query("update restaurant_orders set delivery_notes = 'activated', updated_at = now() where id = $1", [orderId])
        return { locked, fee: area.fee }
      })
      pending.catch(() => {})
      await waitForLockWait(observer, acceptance.pid)

      await config.client.query(
        "update restaurant_delivery_policies set is_active = true, weekly_hours = $3::jsonb, activated_at = now(), revision = revision + 1, updated_at = now() where tenant_id = $1 and branch_id = $2",
        [f.a.tenantId, f.a2.branchId, JSON.stringify({ sunday: { mode: 'closed' } })],
      )
      await config.client.query(
        "update restaurant_delivery_areas set fee = '1.500', updated_at = now() where id = $1",
        [f.areas.a2Active!.id],
      )
      await config.client.query('commit')
      configDone = true

      const { locked, fee } = await bounded(pending)
      expect(locked.policy).toMatchObject({ revision: 2, isActive: true })
      expect(fee).toBe('1.500')
      await bounded(acceptance.client.query('commit'))
      acceptanceDone = true

      const { rows: [policy] } = await pool.query<{ revision: number; is_active: boolean }>(
        'select revision, is_active from restaurant_delivery_policies where tenant_id = $1 and branch_id = $2',
        [f.a.tenantId, f.a2.branchId],
      )
      expect(policy).toEqual({ revision: 2, is_active: true })
      expect(await deadlockCount(observer)).toBe(deadlocksBefore)
    } finally {
      if (acceptance) release(acceptance, acceptanceDone)
      release(config, configDone)
      observer.release()
    }
  }, 60_000)

  it('turns a concurrent first-policy creation into a safe conflict with no duplicate policy or area', async () => {
    const f = await seedRestaurantDeliveryFixture(pool, '_duplicate')
    const observer = await pool.connect()
    const deadlocksBefore = await deadlockCount(observer)
    const creatorOne = await beginTx(pool)
    let oneDone = false
    let twoDone = false
    let creatorTwo: Tx | undefined
    try {
      const firstLock = await lockDeliveryPolicy(creatorOne.db, f.b.tenantId, f.b2.branchId, 'update')
      expect(firstLock).toEqual({ policy: null, branchFound: true, parentLocked: true, mode: 'update' })
      await insertPolicy(creatorOne.client, {
        tenantId: f.b.tenantId,
        branchId: f.b2.branchId,
        updatedBy: f.ownerB.id,
        revision: 1,
        isActive: false,
        weeklyHours: null,
      })
      await insertArea(creatorOne.client, { tenantId: f.b.tenantId, branchId: f.b2.branchId })

      creatorTwo = await beginTx(pool)
      const pending = lockDeliveryPolicy(creatorTwo.db, f.b.tenantId, f.b2.branchId, 'update')
      pending.catch(() => {})
      await waitForLockWait(observer, creatorTwo.pid)

      await creatorOne.client.query('commit')
      oneDone = true
      const secondLock = await bounded(pending)
      expect(secondLock).toMatchObject({
        branchFound: true,
        parentLocked: true,
        mode: 'update',
        policy: { tenantId: f.b.tenantId, branchId: f.b2.branchId, revision: 1, isActive: false },
      })

      const conflict = await creatorTwo.client.query(
        'update restaurant_delivery_policies set revision = revision + 1, updated_at = now() where tenant_id = $1 and branch_id = $2 and revision = 0',
        [f.b.tenantId, f.b2.branchId],
      )
      expect(conflict.rowCount).toBe(0)
      await creatorTwo.client.query('rollback')
      twoDone = true

      const { rows: [counts] } = await pool.query<{ policies: number; areas: number }>(
        'select (select count(*)::int from restaurant_delivery_policies where tenant_id = $1 and branch_id = $2) as policies, (select count(*)::int from restaurant_delivery_areas where tenant_id = $1 and branch_id = $2) as areas',
        [f.b.tenantId, f.b2.branchId],
      )
      expect(counts).toEqual({ policies: 1, areas: 1 })
      expect(await deadlockCount(observer)).toBe(deadlocksBefore)
    } finally {
      if (creatorTwo) release(creatorTwo, twoDone)
      release(creatorOne, oneDone)
      observer.release()
    }
  }, 60_000)

  it('serializes three simultaneous business transactions at a barrier (policy config, new delivery acceptance, existing order writer) with real lock waits, zero deadlocks and coherent winner state (020 SC-010)', async () => {
    const f = await seedRestaurantDeliveryFixture(pool, '_three_way')
    const newOrderId = await seedDraftOrder(pool, { tenantId: f.a.tenantId, branchId: f.a1.branchId })
    const existingOrderId = await seedDraftOrder(pool, { tenantId: f.a.tenantId, branchId: f.a1.branchId })
    const activeArea = f.areas.a1Active
    if (!activeArea) {
      throw new Error('Expected active A1 delivery area in fixture')
    }
    const observer = await pool.connect()
    let configDone = false
    let acceptanceDone = false
    let existingDone = false
    let config: Tx | undefined
    let acceptance: Tx | undefined
    let existingWriter: Tx | undefined
    try {
      const deadlocksBefore = await deadlockCount(observer)
      config = await beginTx(pool)
      acceptance = await beginTx(pool)
      existingWriter = await beginTx(pool)
      const configTx = config
      const acceptanceTx = acceptance
      const existingTx = existingWriter

      const configLock = await lockDeliveryPolicy(config.db, f.a.tenantId, f.a1.branchId, 'update')
      expect(configLock).toMatchObject({ branchFound: true, parentLocked: false, mode: 'update' })
      expect(configLock.policy?.revision).toBe(3)

      let openBarrier: () => void = () => {}
      const barrier = new Promise<void>((resolve) => {
        openBarrier = resolve
      })

      const acceptancePending = (async () => {
        await barrier
        const locked = await lockDeliveryPolicy(acceptanceTx.db, f.a.tenantId, f.a1.branchId, 'share')
        const { rows: [area] } = await acceptanceTx.client.query<{ fee: string }>(
          'select fee from restaurant_delivery_areas where id = $1',
          [activeArea.id],
        )
        if (!area) {
          throw new Error('Expected active A1 delivery area row')
        }
        await acceptanceTx.client.query('select id from restaurant_orders where id = $1 for update', [newOrderId])
        await acceptanceTx.client.query(
          'update restaurant_orders set delivery_notes = $1, updated_at = now() where id = $2',
          ['accepted-3way:rev=' + String(locked.policy?.revision) + ':fee=' + area.fee, newOrderId],
        )
        return { locked, fee: area.fee }
      })()
      const existingPending = (async () => {
        await barrier
        const locked = await lockDeliveryPolicy(existingTx.db, f.a.tenantId, f.a1.branchId, 'share')
        await existingTx.client.query('select id from restaurant_orders where id = $1 for update', [existingOrderId])
        await existingTx.client.query(
          'update restaurant_orders set delivery_notes = $1, updated_at = now() where id = $2',
          ['existing-3way:rev=' + String(locked.policy?.revision), existingOrderId],
        )
        return locked
      })()
      acceptancePending.catch(() => {})
      existingPending.catch(() => {})

      openBarrier()
      await Promise.all([
        waitForBlockedBy(observer, acceptanceTx.pid, configTx.pid),
        waitForBlockedBy(observer, existingTx.pid, configTx.pid),
      ])

      await config.client.query(
        'update restaurant_delivery_policies set revision = revision + 1, updated_at = now() where tenant_id = $1 and branch_id = $2',
        [f.a.tenantId, f.a1.branchId],
      )
      await config.client.query(
        "update restaurant_delivery_areas set fee = '1.250', updated_at = now() where id = $1",
        [activeArea.id],
      )
      await config.client.query('commit')
      configDone = true

      const [acceptedRes, existingRes] = await bounded(Promise.all([acceptancePending, existingPending]))
      expect(acceptedRes.locked.policy?.revision).toBe(4)
      expect(acceptedRes.locked.parentLocked).toBe(false)
      expect(acceptedRes.fee).toBe('1.250')
      expect(existingRes.policy?.revision).toBe(4)
      expect(existingRes.parentLocked).toBe(false)

      await bounded(Promise.all([
        acceptanceTx.client.query('commit').then(() => { acceptanceDone = true }),
        existingTx.client.query('commit').then(() => { existingDone = true }),
      ]))

      const { rows: policyRows } = await pool.query<{ revision: number }>(
        'select revision from restaurant_delivery_policies where tenant_id = $1 and branch_id = $2',
        [f.a.tenantId, f.a1.branchId],
      )
      expect(policyRows).toHaveLength(1)
      expect(policyRows[0]?.revision).toBe(4)

      const { rows: [areaAfter] } = await pool.query<{ fee: string }>(
        'select fee from restaurant_delivery_areas where id = $1',
        [activeArea.id],
      )
      expect(areaAfter?.fee).toBe('1.250')

      const { rows: [newOrder] } = await pool.query<{ delivery_notes: string | null }>(
        'select delivery_notes from restaurant_orders where id = $1',
        [newOrderId],
      )
      expect(newOrder?.delivery_notes).toBe('accepted-3way:rev=4:fee=1.250')

      const { rows: [existingOrder] } = await pool.query<{ delivery_notes: string | null }>(
        'select delivery_notes from restaurant_orders where id = $1',
        [existingOrderId],
      )
      expect(existingOrder?.delivery_notes).toBe('existing-3way:rev=4')

      expect(await deadlockCount(observer)).toBe(deadlocksBefore)
    } finally {
      if (existingWriter) release(existingWriter, existingDone)
      if (acceptance) release(acceptance, acceptanceDone)
      if (config) release(config, configDone)
      observer.release()
    }
  }, 60_000)
})
