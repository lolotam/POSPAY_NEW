/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import {
  applyJournaledMigration,
  applyPendingMigrations,
  createMigratedPglite,
} from '../test-support/replay-migrations'
import { seedRestaurantFixture } from '../test-support/restaurant-fixture'
import { deliveryDraftConfirmationSchema } from '@/lib/validation/schemas/restaurant-delivery'

const predecessor = '0185_restaurant_service_charge'
const migration = '0186_restaurant_delivery_zones_hours'
const newTables = [
  'restaurant_delivery_policies',
  'restaurant_delivery_areas',
  'restaurant_delivery_calendar_exceptions',
]

const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8')) as {
  entries: Array<{ idx: number; version: string; when: number; tag: string; breakpoints: boolean }>
}
const snapshot = JSON.parse(readFileSync('drizzle/meta/0186_snapshot.json', 'utf8')) as {
  id: string
  prevId: string
  version: string
  dialect: string
  tables: Record<string, {
    columns: Record<string, { name: string; type: string; notNull: boolean; default?: unknown }>
    checkConstraints: Record<string, { name: string; value: string }>
    indexes: Record<string, { name: string; isUnique: boolean; where?: string }>
    foreignKeys: Record<string, { name: string; tableFrom: string; tableTo: string }>
    uniqueConstraints: Record<string, { name: string; columns: string[] }>
  }>
}

async function seeded(pre: typeof predecessor = predecessor) {
  const db = await createMigratedPglite({ until: pre })
  const fixture = await seedRestaurantFixture(db)
  const historicalId = fixture.a1.order.id
  await db.query(
    `update restaurant_orders
     set order_type = 'delivery', delivery_fee = '2.500',
         delivery_address = 'Legacy address', delivery_phone = '+96550000000'
     where id = $1`,
    [historicalId],
  )
  return { db, fixture, historicalId }
}

async function seedPolicyAndArea(db: PGlite, tenantId: string, branchId: string, updatedBy: string) {
  await db.query(
    `insert into restaurant_delivery_policies
       (tenant_id, branch_id, is_active, revision, weekly_hours, activated_at, updated_by)
     values ($1, $2, true, 1, '{}'::jsonb, '2026-12-19T00:00:00.000Z', $3)`,
    [tenantId, branchId, updatedBy],
  )
  const area = await db.query<{ id: string }>(
    `insert into restaurant_delivery_areas
       (tenant_id, branch_id, name_ar, name_en, normalized_name_ar, normalized_name_en,
        fee, minimum_order, free_delivery_from, is_active)
     values ($1, $2, 'السالمية', 'Salmiya', 'السالمية', 'salmiya', '0.750', '3.000', '8.000', true)
     returning id`,
    [tenantId, branchId],
  )
  return area.rows[0].id
}

async function insertOrder(db: PGlite, tenantId: string, branchId: string, orderNo: string, columns: Record<string, unknown>) {
  const names = Object.keys(columns)
  const values: unknown[] = [tenantId, branchId, orderNo]
  const placeholders = ['$1', '$2', '$3']
  for (const [index, name] of names.entries()) {
    placeholders.push(`$${index + 4}`)
    values.push(columns[name])
  }
  const result = await db.query<{ id: string }>(
    `insert into restaurant_orders (tenant_id, branch_id, order_no, ${names.join(', ')})
     values (${placeholders.join(', ')}) returning id`,
    values,
  )
  return result.rows[0].id
}

function confirmationFor(orderId: string, orderNo: string, overrides: Record<string, unknown> = {}) {
  const draftKey = overrides.draftKey as string | undefined ?? randomUUID()
  return {
    schemaVersion: 1,
    operationId: randomUUID(),
    draftKey,
    clientOrderId: draftKey,
    deviceId: randomUUID(),
    posProfileId: randomUUID(),
    localRevision: 2,
    requestFingerprint: 'a'.repeat(64),
    orderId,
    orderNo,
    acceptedOrderVersion: 1,
    currency: 'KWD',
    eligibleAmount: '6.000',
    deliveryFee: '0.750',
    amountDue: '6.750',
    decisionRevision: 1,
    policyRevision: 1,
    exceptions: [],
    kitchen: {
      state: 'sent',
      batchId: randomUUID(),
      sentQuantity: 2,
      lines: [{ lineId: randomUUID(), itemId: randomUUID(), submittedQuantity: 2 }],
    },
    confirmedAt: '2026-12-19T10:00:00.000Z',
    submittedAt: '2026-12-19T10:00:00.000Z',
    outcome: 'CONFIRMED',
    ...overrides,
  }
}

describe('migration 0186 restaurant delivery zones, fees and branch hours', () => {
  it('is journaled after its predecessor with a newer timestamp and complete snapshot', () => {
    const position = journal.entries.findIndex(entry => entry.tag === migration)
    expect(position).toBeGreaterThan(0)
    const entry = journal.entries[position]
    const previous = journal.entries[position - 1]
    expect(entry).toMatchObject({ idx: 186, version: '7', tag: migration, breakpoints: true })
    expect(entry.when).toBeGreaterThan(previous.when)
    expect(previous.idx).toBe(entry.idx - 1)
    const previousSnapshot = JSON.parse(
      readFileSync(`drizzle/meta/${String(previous.idx).padStart(4, '0')}_snapshot.json`, 'utf8'),
    ) as { id: string }
    expect(previousSnapshot.id).toBeTruthy()
    expect(snapshot.prevId).toBe(previousSnapshot.id)
    expect(snapshot.version).toBe('7')
    expect(snapshot.dialect).toBe('postgresql')
    for (const table of newTables) {
      expect(snapshot.tables[`public.${table}`]).toBeDefined()
    }
    const orders = snapshot.tables['public.restaurant_orders']
    expect(Object.keys(orders.columns)).toEqual(expect.arrayContaining([
      'delivery_policy_state', 'delivery_area_id', 'delivery_area_name', 'delivery_accepted_at',
      'delivery_policy_revision', 'delivery_decision_revision', 'delivery_eligible_amount',
      'delivery_base_fee', 'delivery_minimum_order', 'delivery_free_from', 'delivery_ordinary_fee',
      'delivery_decision', 'delivery_draft_confirmation',
    ]))
    expect(Object.keys(orders.checkConstraints).sort()).toEqual([
      'restaurant_orders_check', 'restaurant_orders_delivery_amounts_check',
      'restaurant_orders_delivery_state_check', 'restaurant_orders_service_removal_check',
      'restaurant_orders_service_snapshot_check', 'ro_discount_valid',
    ])
    expect(orders.foreignKeys.restaurant_orders_delivery_area_fk).toMatchObject({
      name: 'restaurant_orders_delivery_area_fk',
      tableFrom: 'restaurant_orders',
      tableTo: 'restaurant_delivery_areas',
      columnsFrom: ['tenant_id', 'branch_id', 'delivery_area_id'],
      columnsTo: ['tenant_id', 'branch_id', 'id'],
    })
  })

  it('installs RLS, least-privilege grants, constraints and the guard trigger matching the snapshot', async () => {
    const { db } = await seeded()
    try {
      await db.transaction(tx => applyJournaledMigration(tx, migration))
      const tables = await db.query<{ name: string; enabled: boolean; forced: boolean }>(
        `select relname as name, relrowsecurity as enabled, relforcerowsecurity as forced
         from pg_class where relnamespace = 'public'::regnamespace and relname = any($1::text[])
         order by relname`,
        [newTables],
      )
      expect(tables.rows).toEqual([...newTables].sort().map(name => ({ name, enabled: true, forced: true })))

      const privileges = await db.query<{
        name: string
        readable: boolean
        insertable: boolean
        excess: boolean
        updates: string[]
      }>(
        `select relname as name,
           has_table_privilege('app_user', pg_class.oid, 'SELECT') as readable,
           has_table_privilege('app_user', pg_class.oid, 'INSERT') as insertable,
           has_table_privilege('app_user', pg_class.oid, 'UPDATE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN') as excess,
           array(select attname from pg_attribute
             where attrelid = pg_class.oid and attnum > 0 and not attisdropped
               and has_column_privilege('app_user', pg_class.oid, attnum, 'UPDATE')
             order by attname) as updates
         from pg_class
         where relnamespace = 'public'::regnamespace and relname = any($1::text[])
         order by relname`,
        [newTables],
      )
      expect(privileges.rows).toEqual([
        ['restaurant_delivery_areas', ['fee', 'free_delivery_from', 'is_active', 'minimum_order', 'name_ar', 'name_en',
          'normalized_name_ar', 'normalized_name_en', 'updated_at']],
        ['restaurant_delivery_calendar_exceptions', ['hours', 'updated_at']],
        ['restaurant_delivery_policies', ['activated_at', 'is_active', 'revision', 'updated_at', 'updated_by', 'weekly_hours']],
      ].map(([name, updates]) => ({ name, readable: true, insertable: true, excess: false, updates })))
      const deletePrivileges = await db.query<{ name: string; deletable: boolean }>(
        `select relname as name,
           has_table_privilege('app_user', pg_class.oid, 'DELETE') as deletable
         from pg_class where relnamespace = 'public'::regnamespace and relname = any($1::text[])
         order by relname`,
        [newTables],
      )
      expect(deletePrivileges.rows).toEqual([
        { name: 'restaurant_delivery_areas', deletable: false },
        { name: 'restaurant_delivery_calendar_exceptions', deletable: true },
        { name: 'restaurant_delivery_policies', deletable: false },
      ])

      const trigger = await db.query<{ name: string; fn: string; definer: boolean }>(
        `select t.tgname as name, p.proname as fn, p.prosecdef as definer
         from pg_trigger t join pg_proc p on p.oid = t.tgfoid
         where t.tgrelid = 'public.restaurant_orders'::regclass and not t.tgisinternal
           and t.tgname = 'guard_restaurant_delivery_order_state'`,
      )
      expect(trigger.rows).toEqual([{ name: 'guard_restaurant_delivery_order_state', fn: 'guard_restaurant_delivery_order_state', definer: false }])

      const policies = await db.query<{ policyname: string; permissive: string; cmd: string; roles: string[] }>(
        `select policyname, permissive, cmd, roles::text[] as roles
         from pg_policies where schemaname = 'public' and tablename = any($1::text[])
         order by tablename, policyname`,
        [newTables],
      )
      expect(policies.rows.filter(policy => policy.permissive === 'RESTRICTIVE')).toHaveLength(newTables.length)
      expect(policies.rows.filter(policy => policy.policyname === 'tenant_isolation_policy')).toHaveLength(newTables.length)

      for (const table of newTables) {
        const checks = await db.query<{ name: string }>(
          `select conname as name from pg_constraint
           where conrelid = ('public.${table}'::regclass) and contype = 'c' order by conname`,
        )
        const expectedChecks = snapshot.tables[`public.${table}`].checkConstraints
        expect(checks.rows.map(row => row.name).sort()).toEqual(Object.keys(expectedChecks).sort())
        const indexes = await db.query<{ name: string; indexdef: string }>(
          `select indexname as name, indexdef from pg_indexes
           where schemaname = 'public' and tablename = $1`,
          [table],
        )
        const expectedIndexes = snapshot.tables[`public.${table}`].indexes
        expect(indexes.rows.map(row => row.name)).toEqual(expect.arrayContaining(Object.keys(expectedIndexes)))
        for (const [name, definition] of Object.entries(expectedIndexes)) {
          if (!definition.where) continue
          const found = indexes.rows.find(row => row.name === name)
          expect(found?.indexdef).toContain(`WHERE (${definition.where})`)
        }
      }
    } finally {
      await db.close()
    }
  }, 60_000)

  it('preserves historical deliveries and protects omitted-state inserts', async () => {
    const { db, fixture, historicalId } = await seeded()
    try {
      const before = await db.query<Record<string, unknown>>(
        `select id, order_type, delivery_fee, delivery_address, delivery_phone
         from restaurant_orders where id = $1`,
        [historicalId],
      )
      await applyPendingMigrations(db, predecessor)
      const after = await db.query<{
        order_type: string
        delivery_fee: string
        delivery_address: string
        delivery_phone: string
        delivery_policy_state: string | null
        delivery_area_id: string | null
        delivery_area_name: string | null
        delivery_accepted_at: unknown
        delivery_policy_revision: number | null
        delivery_decision_revision: number
        delivery_eligible_amount: string | null
        delivery_base_fee: string | null
        delivery_minimum_order: string | null
        delivery_free_from: string | null
        delivery_ordinary_fee: string | null
        delivery_decision: unknown
        delivery_draft_confirmation: unknown
      }>(`select order_type, delivery_fee, delivery_address, delivery_phone, delivery_policy_state,
           delivery_area_id, delivery_area_name, delivery_accepted_at, delivery_policy_revision,
           delivery_decision_revision, delivery_eligible_amount, delivery_base_fee,
           delivery_minimum_order, delivery_free_from, delivery_ordinary_fee,
           delivery_decision, delivery_draft_confirmation
         from restaurant_orders where id = $1`, [historicalId])
      expect(before.rows[0]).toMatchObject({
        id: historicalId,
        order_type: 'delivery',
        delivery_fee: '2.500',
        delivery_address: 'Legacy address',
        delivery_phone: '+96550000000',
      })
      expect(after.rows[0]).toEqual({
        order_type: 'delivery',
        delivery_fee: '2.500',
        delivery_address: 'Legacy address',
        delivery_phone: '+96550000000',
        delivery_policy_state: null,
        delivery_area_id: null,
        delivery_area_name: null,
        delivery_accepted_at: null,
        delivery_policy_revision: null,
        delivery_decision_revision: 0,
        delivery_eligible_amount: null,
        delivery_base_fee: null,
        delivery_minimum_order: null,
        delivery_free_from: null,
        delivery_ordinary_fee: null,
        delivery_decision: null,
        delivery_draft_confirmation: null,
      })

      // A historical row cannot claim another rollout state, and the historical
      // exemption cannot be fabricated later.
      await expect(db.query(
        `update restaurant_orders set delivery_policy_state = 'historical' where id = $1`,
        [historicalId],
      )).rejects.toMatchObject({ code: '23514' })
      await expect(db.query(
        `update restaurant_orders set delivery_policy_state = 'historical' where id = $1`,
        [historicalId],
      )).rejects.toThrow(/RESTAURANT_DELIVERY_HISTORICAL_STATE_IMMUTABLE/)

      // New inserts that omit the state receive the protected unclassified default.
      const omitted = await db.query<{ id: string; delivery_policy_state: string }>(
        `insert into restaurant_orders (tenant_id, branch_id, order_no)
         values ($1, $2, 'OMITTED-1') returning id, delivery_policy_state`,
        [fixture.a.tenantId, fixture.a1.branchId],
      )
      expect(omitted.rows[0].delivery_policy_state).toBe('unclassified')

      await expect(db.query(
        `insert into restaurant_orders (tenant_id, branch_id, order_no, delivery_policy_state)
         values ($1, $2, 'NULL-STATE', null)`,
        [fixture.a.tenantId, fixture.a1.branchId],
      )).rejects.toThrow(/RESTAURANT_DELIVERY_STATE_REQUIRED/)

      await expect(db.query(
        `update restaurant_orders set delivery_policy_state = 'historical' where id = $1`,
        [omitted.rows[0].id],
      )).rejects.toThrow(/RESTAURANT_DELIVERY_HISTORICAL_STATE_FORBIDDEN/)

      await expect(db.query(
        `update restaurant_orders set delivery_policy_state = null where id = $1`,
        [omitted.rows[0].id],
      )).rejects.toThrow(/RESTAURANT_DELIVERY_STATE_REQUIRED/)
    } finally {
      await db.close()
    }
  }, 60_000)

  it('allows converting pre-0186 non-delivery rows to delivery drafts while keeping historical delivery state immutable', async () => {
    const { db, fixture, historicalId } = await seeded()
    try {
      const takeawayToDraftId = await insertOrder(db, fixture.a.tenantId, fixture.a2.branchId, 'PRE-TAKEAWAY-1', {
        order_type: 'takeaway',
        status: 'open',
        subtotal: '1.250',
        total: '1.250',
      })
      const takeawayHistoricalId = await insertOrder(db, fixture.a.tenantId, fixture.a2.branchId, 'PRE-TAKEAWAY-2', {
        order_type: 'takeaway',
        status: 'open',
        subtotal: '1.250',
        total: '1.250',
      })
      await applyPendingMigrations(db, predecessor)

      const preStates = await db.query<{ id: string; order_type: string; delivery_policy_state: string | null }>(
        `select id, order_type, delivery_policy_state from restaurant_orders
         where id = any($1::uuid[]) order by order_no`,
        [[historicalId, takeawayToDraftId, takeawayHistoricalId]],
      )
      expect(preStates.rows.every(row => row.delivery_policy_state === null)).toBe(true)

      const converted = await db.query<{
        order_type: string
        delivery_policy_state: string | null
        delivery_fee: string | null
      }>(
        `update restaurant_orders
         set order_type = 'delivery', delivery_policy_state = 'draft', delivery_fee = null
         where id = $1
         returning order_type, delivery_policy_state, delivery_fee`,
        [takeawayToDraftId],
      )
      expect(converted.rows).toEqual([{
        order_type: 'delivery',
        delivery_policy_state: 'draft',
        delivery_fee: null,
      }])

      await expect(db.query(
        `update restaurant_orders set delivery_policy_state = 'historical' where id = $1`,
        [historicalId],
      )).rejects.toMatchObject({
        code: '23514',
        message: expect.stringMatching(/RESTAURANT_DELIVERY_HISTORICAL_STATE_IMMUTABLE/),
      })
      await expect(db.query(
        `update restaurant_orders set delivery_policy_state = 'draft', delivery_fee = null where id = $1`,
        [historicalId],
      )).rejects.toMatchObject({
        code: '23514',
        message: expect.stringMatching(/RESTAURANT_DELIVERY_HISTORICAL_STATE_IMMUTABLE/),
      })
      await expect(db.query(
        `update restaurant_orders set delivery_policy_state = 'historical' where id = $1`,
        [takeawayHistoricalId],
      )).rejects.toMatchObject({
        code: '23514',
        message: expect.stringMatching(/RESTAURANT_DELIVERY_HISTORICAL_STATE_IMMUTABLE/),
      })
    } finally {
      await db.close()
    }
  }, 60_000)

  it('enforces state combinations, amounts, decision revisions and the immutable reconnect confirmation', async () => {
    const { db, fixture } = await seeded()
    const { tenantId } = fixture.a
    const { branchId } = fixture.a1
    try {
      await applyPendingMigrations(db, predecessor)
      const areaId = await seedPolicyAndArea(db, tenantId, branchId, fixture.cashier)

      // Draft: null final fee and no acceptance evidence.
      const draftId = await insertOrder(db, tenantId, branchId, 'DRAFT-1', {
        order_type: 'delivery',
        delivery_policy_state: 'draft',
        delivery_fee: null,
      })
      expect(draftId).toBeTruthy()
      await expect(insertOrder(db, tenantId, branchId, 'DRAFT-FEE', {
        order_type: 'delivery',
        delivery_policy_state: 'draft',
        delivery_fee: '0.750',
      })).rejects.toMatchObject({ code: '23514' })

      // Draft cannot be forged into historical, and app_user cannot insert historical directly.
      await expect(db.query(
        `update restaurant_orders set delivery_policy_state = 'historical' where id = $1`,
        [draftId],
      )).rejects.toMatchObject({
        code: '23514',
        message: expect.stringMatching(/RESTAURANT_DELIVERY_HISTORICAL_STATE_FORBIDDEN/),
      })
      let inTx = false
      try {
        await db.query('BEGIN')
        inTx = true
        await db.query(`select set_config('app.tenant_id', $1, true)`, [tenantId])
        await db.query(`select set_config('app.branch_ids', $1, true)`, [branchId])
        await db.query('SET LOCAL ROLE app_user')
        await expect(db.query(
          `insert into restaurant_orders (tenant_id, branch_id, order_no, order_type, delivery_policy_state, delivery_fee)
           values ($1, $2, 'FORGED-HIST', 'delivery', 'historical', '0.500')`,
          [tenantId, branchId],
        )).rejects.toMatchObject({
          code: '23514',
          message: expect.stringMatching(/RESTAURANT_DELIVERY_HISTORICAL_STATE_FORBIDDEN/),
        })
      } finally {
        if (inTx) await db.query('ROLLBACK')
      }

      // Manual: acceptance evidence only, no fabricated tariff or calendar.
      const manualId = await insertOrder(db, tenantId, branchId, 'MANUAL-1', {
        order_type: 'delivery',
        delivery_policy_state: 'manual',
        delivery_fee: '0.750',
        delivery_accepted_at: '2026-12-19T10:00:00.000Z',
        delivery_decision_revision: 1,
      })
      expect(manualId).toBeTruthy()
      await expect(insertOrder(db, tenantId, branchId, 'MANUAL-AREA', {
        order_type: 'delivery',
        delivery_policy_state: 'manual',
        delivery_fee: '0.750',
        delivery_accepted_at: '2026-12-19T10:00:00.000Z',
        delivery_decision_revision: 1,
        delivery_area_id: areaId,
      })).rejects.toMatchObject({ code: '23514' })

      // Accepted: complete governed evidence.
      const acceptedId = await insertOrder(db, tenantId, branchId, 'ACCEPTED-1', {
        order_type: 'delivery',
        delivery_policy_state: 'accepted',
        delivery_area_id: areaId,
        delivery_accepted_at: '2026-12-19T10:00:00.000Z',
        delivery_policy_revision: 1,
        delivery_decision_revision: 1,
        delivery_eligible_amount: '6.000',
        delivery_base_fee: '0.750',
        delivery_minimum_order: '3.000',
        delivery_free_from: '8.000',
        delivery_ordinary_fee: '0.750',
        delivery_fee: '0.750',
        delivery_decision: JSON.stringify({ policyMode: 'governed' }),
        delivery_address: 'Salmiya Block 1',
        delivery_phone: '+96550000000',
      })
      expect(acceptedId).toBeTruthy()
      await expect(insertOrder(db, tenantId, branchId, 'ACCEPTED-MISSING', {
        order_type: 'delivery',
        delivery_policy_state: 'accepted',
        delivery_area_id: areaId,
        delivery_accepted_at: '2026-12-19T10:00:00.000Z',
        delivery_policy_revision: 1,
        delivery_decision_revision: 1,
        delivery_eligible_amount: '6.000',
        delivery_fee: '0.750',
        delivery_address: 'Salmiya Block 1',
        delivery_phone: '+96550000000',
      })).rejects.toMatchObject({ code: '23514' })
      await expect(insertOrder(db, tenantId, branchId, 'ACCEPTED-NEGATIVE', {
        order_type: 'delivery',
        delivery_policy_state: 'accepted',
        delivery_area_id: areaId,
        delivery_accepted_at: '2026-12-19T10:00:00.000Z',
        delivery_policy_revision: 1,
        delivery_decision_revision: 1,
        delivery_eligible_amount: '6.000',
        delivery_minimum_order: '3.000',
        delivery_free_from: '8.000',
        delivery_fee: '-0.001',
        delivery_decision: JSON.stringify({ policyMode: 'governed' }),
        delivery_address: 'Salmiya Block 1',
        delivery_phone: '+96550000000',
      })).rejects.toMatchObject({ code: '23514' })

      // Area foreign key is tenant and branch scoped.
      await expect(insertOrder(db, tenantId, fixture.a2.branchId, 'ACCEPTED-FOREIGN-AREA', {
        order_type: 'delivery',
        delivery_policy_state: 'accepted',
        delivery_area_id: areaId,
        delivery_accepted_at: '2026-12-19T10:00:00.000Z',
        delivery_policy_revision: 1,
        delivery_decision_revision: 1,
        delivery_eligible_amount: '6.000',
        delivery_fee: '0.750',
        delivery_decision: JSON.stringify({ policyMode: 'governed' }),
        delivery_address: 'Salmiya Block 1',
        delivery_phone: '+96550000000',
      })).rejects.toMatchObject({ code: '23503' })

      // Decision revisions only move forward.
      await expect(db.query(
        `update restaurant_orders set delivery_decision_revision = 0 where id = $1`,
        [acceptedId],
      )).rejects.toThrow(/RESTAURANT_DELIVERY_DECISION_REVISION_REGRESSION/)

      // Durable confirmation schema: valid shape, order binding and immutability.
      const confirmation = confirmationFor(acceptedId, 'ACCEPTED-1')
      expect(deliveryDraftConfirmationSchema('KWD').safeParse(confirmation).success).toBe(true)
      expect(deliveryDraftConfirmationSchema('KWD').safeParse(
        confirmationFor(acceptedId, 'ACCEPTED-1', {
          kitchen: {
            state: 'sent',
            batchId: randomUUID(),
            sentQuantity: 3,
            lines: [{ lineId: randomUUID(), itemId: randomUUID(), submittedQuantity: 2 }],
          },
        }),
      ).success).toBe(false)
      expect(deliveryDraftConfirmationSchema('KWD').safeParse(
        confirmationFor(acceptedId, 'ACCEPTED-1', { schemaVersion: 2 }),
      ).success).toBe(false)
      expect(deliveryDraftConfirmationSchema('KWD').safeParse(
        confirmationFor(acceptedId, 'ACCEPTED-1', { draftKey: randomUUID(), clientOrderId: randomUUID() }),
      ).success).toBe(false)

      const otherId = await insertOrder(db, tenantId, branchId, 'ACCEPTED-2', {
        order_type: 'delivery',
        delivery_policy_state: 'accepted',
        delivery_area_id: areaId,
        delivery_accepted_at: '2026-12-19T10:00:00.000Z',
        delivery_policy_revision: 1,
        delivery_decision_revision: 1,
        delivery_eligible_amount: '6.000',
        delivery_base_fee: '0.750',
        delivery_minimum_order: '3.000',
        delivery_free_from: '8.000',
        delivery_ordinary_fee: '0.750',
        delivery_fee: '0.750',
        delivery_decision: JSON.stringify({ policyMode: 'governed' }),
        delivery_address: 'Salmiya Block 1',
        delivery_phone: '+96550000000',
      })
      await expect(db.query(
        `update restaurant_orders set delivery_draft_confirmation = $2::jsonb where id = $1`,
        [otherId, JSON.stringify(confirmationFor(acceptedId, 'ACCEPTED-1'))],
      )).rejects.toThrow(/restaurant_orders_delivery_state_check/)
      await expect(db.query(
        `update restaurant_orders set delivery_draft_confirmation = $2::jsonb where id = $1`,
        [otherId, JSON.stringify(confirmationFor(otherId, 'ACCEPTED-2', { draftKey: 'not-a-uuid' }))],
      )).rejects.toThrow(/restaurant_orders_delivery_state_check/)
      const missingSchema: Record<string, unknown> = { ...confirmationFor(otherId, 'ACCEPTED-2') }
      delete missingSchema.schemaVersion
      const missingBatchIdBase = confirmationFor(otherId, 'ACCEPTED-2')
      const missingBatchKitchen: Record<string, unknown> = { ...missingBatchIdBase.kitchen }
      delete missingBatchKitchen.batchId
      const missingBatchId = { ...missingBatchIdBase, kitchen: missingBatchKitchen }
      for (const invalidConfirmation of [{}, missingSchema, missingBatchId]) {
        await expect(db.query(
          `update restaurant_orders set delivery_draft_confirmation = $2::jsonb where id = $1`,
          [otherId, JSON.stringify(invalidConfirmation)],
        )).rejects.toMatchObject({
          code: '23514',
          message: expect.stringMatching(/restaurant_orders_delivery_state_check/),
        })
      }

      await db.query(
        `update restaurant_orders set delivery_draft_confirmation = $2::jsonb where id = $1`,
        [acceptedId, JSON.stringify(confirmation)],
      )
      const confirmed = await db.query<{ delivery_draft_confirmation: { operationId: string } }>(
        `select delivery_draft_confirmation from restaurant_orders where id = $1`,
        [acceptedId],
      )
      expect(confirmed.rows[0].delivery_draft_confirmation.operationId).toBe(confirmation.operationId)
      await expect(db.query(
        `update restaurant_orders
         set delivery_draft_confirmation = jsonb_set(delivery_draft_confirmation, '{operationId}', to_jsonb($2::text))
         where id = $1`,
        [acceptedId, randomUUID()],
      )).rejects.toThrow(/RESTAURANT_DELIVERY_CONFIRMATION_IMMUTABLE/)
      // Later authorised status changes keep the confirmation untouched.
      await db.query(
        `update restaurant_orders set status = 'closed' where id = $1`,
        [acceptedId],
      )
      // A draft cannot carry a confirmation.
      await expect(db.query(
        `update restaurant_orders set delivery_draft_confirmation = $2::jsonb where id = $1`,
        [draftId, JSON.stringify(confirmationFor(draftId, 'DRAFT-1'))],
      )).rejects.toThrow(/restaurant_orders_delivery_state_check/)

      // Policy and area configuration constraints, duplicates and relationships.
      await expect(db.query(
        `insert into restaurant_delivery_policies (tenant_id, branch_id, is_active, revision, updated_by)
         values ($1, $2, false, 1, $3)`,
        [tenantId, branchId, fixture.cashier],
      )).rejects.toMatchObject({ code: '23505' })
      await expect(db.query(
        `insert into restaurant_delivery_policies (tenant_id, branch_id, is_active, revision, updated_by)
         values ($1, $2, true, 0, $3)`,
        [tenantId, fixture.a2.branchId, fixture.cashier],
      )).rejects.toMatchObject({ code: '23514' })
      await expect(db.query(
        `insert into restaurant_delivery_policies (tenant_id, branch_id, is_active, revision, updated_by)
         values ($1, $2, true, 1, $3)`,
        [tenantId, fixture.a2.branchId, fixture.cashier],
      )).rejects.toMatchObject({ code: '23514' })
      await expect(db.query(
        `insert into restaurant_delivery_policies (tenant_id, branch_id, is_active, revision, updated_by)
         values ($1, $2, false, 1, $3)`,
        [fixture.b.tenantId, fixture.a2.branchId, fixture.foreign],
      )).rejects.toMatchObject({ code: '23503' })

      await expect(db.query(
        `insert into restaurant_delivery_areas
           (tenant_id, branch_id, name_ar, name_en, normalized_name_ar, normalized_name_en, fee)
         values ($1, $2, ' ', 'Blank', 'x', 'blank', '0.000')`,
        [tenantId, branchId],
      )).rejects.toMatchObject({ code: '23514' })
      await expect(db.query(
        `insert into restaurant_delivery_areas
           (tenant_id, branch_id, name_ar, name_en, normalized_name_ar, normalized_name_en,
            fee, minimum_order, free_delivery_from)
         values ($1, $2, 'Bad', 'Bad', 'bad', 'bad', '0.750', '3.000', '2.000')`,
        [tenantId, branchId],
      )).rejects.toMatchObject({ code: '23514' })
      await expect(db.query(
        `insert into restaurant_delivery_areas
           (tenant_id, branch_id, name_ar, name_en, normalized_name_ar, normalized_name_en, fee)
         values ($1, $2, 'Another', 'Salmiya', 'another', 'salmiya', '0.750')`,
        [tenantId, branchId],
      )).rejects.toMatchObject({ code: '23505', constraint: 'restaurant_delivery_areas_active_name_en' })
      // Inactive duplicate is historical and allowed.
      const inactiveDuplicate = await db.query<{ id: string }>(
        `insert into restaurant_delivery_areas
           (tenant_id, branch_id, name_ar, name_en, normalized_name_ar, normalized_name_en, fee, is_active)
         values ($1, $2, 'قديمة', 'Salmiya', 'قديمة', 'salmiya', '1.000', false) returning id`,
        [tenantId, branchId],
      )
      expect(inactiveDuplicate.rows[0].id).toBeTruthy()
      await expect(db.query(
        `insert into restaurant_delivery_areas
           (tenant_id, branch_id, name_ar, name_en, normalized_name_ar, normalized_name_en, fee)
         values ($1, $2, 'سال', 'Years', 'سال', 'years', '0.750')`,
        [fixture.b.tenantId, branchId],
      )).rejects.toMatchObject({ code: '23503' })

      await db.query(
        `insert into restaurant_delivery_calendar_exceptions (tenant_id, branch_id, local_date, hours)
         values ($1, $2, '2026-12-31', '{"mode":"closed"}'::jsonb)`,
        [tenantId, branchId],
      )
      await expect(db.query(
        `insert into restaurant_delivery_calendar_exceptions (tenant_id, branch_id, local_date, hours)
         values ($1, $2, '2026-12-31', '{"mode":"all_day"}'::jsonb)`,
        [tenantId, branchId],
      )).rejects.toMatchObject({ code: '23505' })
      await expect(db.query(
        `insert into restaurant_delivery_calendar_exceptions (tenant_id, branch_id, local_date, hours)
         values ($1, $2, '2027-01-01', '{"mode":"periods"}'::jsonb)`,
        [tenantId, branchId],
      )).rejects.toMatchObject({ code: '23514' })
      await expect(db.query(
        `insert into restaurant_delivery_calendar_exceptions (tenant_id, branch_id, local_date, hours)
         values ($1, $2, '2027-01-02', '{"mode":"closed","periods":[]}'::jsonb)`,
        [tenantId, branchId],
      )).rejects.toMatchObject({ code: '23514' })

      // The durable offline_client_order uniqueness is preserved.
      const clientOrderId = randomUUID()
      await insertOrder(db, tenantId, branchId, 'OFFLINE-1', {
        order_type: 'delivery',
        client_order_id: clientOrderId,
        delivery_policy_state: 'draft',
        delivery_fee: null,
      })
      await expect(insertOrder(db, tenantId, branchId, 'OFFLINE-2', {
        order_type: 'delivery',
        client_order_id: clientOrderId,
        delivery_policy_state: 'draft',
        delivery_fee: null,
      })).rejects.toMatchObject({ code: '23505', constraint: 'offline_client_order' })
    } finally {
      await db.close()
    }
  }, 90_000)

  it('rejects calendar exception hours with a null mode', async () => {
    const { db, fixture } = await seeded()
    const { tenantId } = fixture.a
    const { branchId } = fixture.a1
    try {
      await applyPendingMigrations(db, predecessor)
      await seedPolicyAndArea(db, tenantId, branchId, fixture.cashier)

      // Distinct dates ensure rejection cannot come from the (tenant_id, branch_id, local_date) unique key.
      const valid = await db.query<{ id: string }>(
        `insert into restaurant_delivery_calendar_exceptions (tenant_id, branch_id, local_date, hours)
         values ($1, $2, '2027-01-03', '{"mode":"periods","periods":[{"open":"10:00","close":"15:00"}]}'::jsonb)
         returning id`,
        [tenantId, branchId],
      )
      expect(valid.rows[0].id).toBeTruthy()

      await expect(db.query(
        `insert into restaurant_delivery_calendar_exceptions (tenant_id, branch_id, local_date, hours)
         values ($1, $2, '2027-01-04', '{"mode":null}'::jsonb)`,
        [tenantId, branchId],
      )).rejects.toMatchObject({
        code: '23514',
        constraint: 'restaurant_delivery_calendar_exceptions_hours_check',
      })
    } finally {
      await db.close()
    }
  }, 60_000)
})
