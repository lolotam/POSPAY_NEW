/** @jest-environment node */
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import type { PoolClient } from 'pg'
import { applyJournaledMigration, createMigratedPglite } from '../test-support/replay-migrations'
import { seedCollectedDeposit, seedDepositTenants } from '@/lib/appointments/test-support/service-deposit'
import { deleteServiceAppointments } from '@/lib/appointments/booking/cleanup'
import { normalizeGccPhoneDigits } from '@/lib/utils/phone'
import type { GccCountryCode } from '@/lib/utils/countries'

const predecessor = '0180_pos_payment_attempts'
const migration = '0182_service_deposits'
const tables = ['service_waitlist_entries', 'service_deposits', 'service_deposit_events',
  'service_deposit_refunds', 'service_deposit_refund_instructions', 'service_deposit_work']
const catalog = `SELECT relname AS name, relrowsecurity AS enabled, relforcerowsecurity AS forced
  FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname = ANY($1::text[]) ORDER BY relname`
const existingGrants = `SELECT relname, relacl::text AS acl, attname, attacl::text AS column_acl
  FROM pg_class JOIN pg_attribute ON attrelid = pg_class.oid AND attnum > 0 AND NOT attisdropped
  WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relname <> ALL($1::text[])
    AND NOT (relname = 'tenants' AND attname = 'salon_wamd_mobile')
    AND NOT (relname = 'gateway_transactions' AND attname IN ('deposit_id', 'deposit_branch_id', 'deposit_expires_at',
      'deposit_closed_at', 'deposit_close_reason', 'provider_transaction_id', 'provider_order_id'))
  ORDER BY relname, attname`

async function checkCatalog(db: PGlite) {
  expect((await db.query(catalog, [tables])).rows).toEqual([...tables].sort()
    .map(name => ({ name, enabled: true, forced: true })))
  const privileges = await db.query(`SELECT relname AS name,
      has_table_privilege('app_user', pg_class.oid, 'SELECT') AS readable,
      has_table_privilege('app_user', pg_class.oid, 'INSERT') AS insertable,
      has_table_privilege('app_user', pg_class.oid, 'UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN') AS excess,
      ARRAY(SELECT attname FROM pg_attribute WHERE attrelid = pg_class.oid AND attnum > 0 AND NOT attisdropped
        AND has_column_privilege('app_user', pg_class.oid, attnum, 'UPDATE') ORDER BY attname) AS updates
    FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname = ANY($1::text[]) ORDER BY relname`, [tables])
  expect(privileges.rows).toEqual([
    ['service_deposit_events', []],
    ['service_deposit_refund_instructions', ['evidence', 'state', 'updated_at', 'version']],
    ['service_deposit_refunds', []],
    ['service_deposit_work', ['attempts', 'available_at', 'locked_until', 'provider_message_id',
      'result_code', 'state', 'updated_at', 'version']],
    ['service_deposits', ['collected', 'collecting_branch_id', 'state', 'updated_at', 'version']],
    ['service_waitlist_entries', ['state', 'updated_at', 'version']],
  ].map(([name, updates]) => ({ name, readable: true, insertable: true, excess: false, updates })))
  const functions = [...readFileSync('drizzle/0182_service_deposits.sql', 'utf8')
    .matchAll(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+public\.([a-z_][a-z_0-9]*)\s*\(/gi)]
    .map(match => match[1]).sort()
  expect(functions).toContain('guard_service_deposit_state')
  expect((await db.query(`SELECT proname AS name, prosecdef FROM pg_proc
    WHERE pronamespace = 'public'::regnamespace AND proname = ANY($1::text[]) ORDER BY proname`,
  [functions])).rows).toEqual(functions.map(name => ({ name, prosecdef: false })))
  const snapshot = JSON.parse(readFileSync('drizzle/meta/0182_snapshot.json', 'utf8')) as {
    tables: Record<string, { checkConstraints: Record<string, unknown>; indexes: Record<string, unknown> }>
  }
  const checks = await db.query<{ name: string; table_name: string }>(`SELECT conname AS name, relname AS table_name
    FROM pg_constraint JOIN pg_class ON conrelid = pg_class.oid WHERE contype = 'c' AND relname = ANY($1::text[])`, [tables])
  const indexes = await db.query<{ name: string; table_name: string }>(`SELECT indexname AS name, tablename AS table_name
    FROM pg_indexes WHERE schemaname = 'public' AND tablename = ANY($1::text[])`, [tables])
  for (const table of tables) {
    const expected = snapshot.tables[`public.${table}`]
    expect(checks.rows.filter(row => row.table_name === table).map(row => row.name).sort())
      .toEqual(Object.keys(expected.checkConstraints).sort())
    expect(indexes.rows.filter(row => row.table_name === table).map(row => row.name))
      .toEqual(expect.arrayContaining(Object.keys(expected.indexes)))
  }
  // Station 4.11 (Carbon round 5, finding 5): the request that replaces a
  // refused payout names it, and the database stamps the transaction of every
  // request, so the refusal of a payout can demand a replacement written by
  // the SAME transaction (it works inside a SAVEPOINT as well).
  const columns = await db.query<{ name: string; type: string; not_null: boolean; default_expr: string | null }>(
    `SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS not_null,
       pg_get_expr(d.adbin, d.adrelid) AS default_expr
     FROM pg_attribute AS a
     LEFT JOIN pg_attrdef AS d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
     WHERE a.attrelid = 'public.service_deposit_refunds'::regclass AND a.attname = ANY($1::text[])
     ORDER BY a.attname`, [['inserted_xact', 'replaces_refund_id']])
  expect(columns.rows).toEqual([
    { name: 'inserted_xact', type: 'text', not_null: true, default_expr: expect.stringContaining('pg_current_xact_id') },
    { name: 'replaces_refund_id', type: 'uuid', not_null: false, default_expr: null },
  ])
  const replacementIndex = await db.query<{ indexdef: string }>(`SELECT indexdef FROM pg_indexes
    WHERE schemaname = 'public' AND tablename = 'service_deposit_refunds'
      AND indexname = 'service_deposit_refund_replacement_key'`)
  expect(replacementIndex.rows).toHaveLength(1)
  expect(replacementIndex.rows[0].indexdef).toMatch(
    /UNIQUE INDEX .* ON public\.service_deposit_refunds USING btree \(tenant_id, replaces_refund_id\) WHERE \(replaces_refund_id IS NOT NULL\)/)
  const refundTriggers = await db.query<{ name: string; fn: string }>(
    `SELECT t.tgname AS name, p.proname AS fn
     FROM pg_trigger AS t JOIN pg_proc AS p ON p.oid = t.tgfoid
     WHERE t.tgrelid IN ('public.service_deposit_refunds'::regclass,
                         'public.service_deposit_refund_instructions'::regclass)
       AND NOT t.tgisinternal ORDER BY t.tgname`)
  expect(refundTriggers.rows).toEqual(expect.arrayContaining([
    { name: 'guard_service_deposit_refund_immutable', fn: 'guard_service_deposit_refund_immutable' },
    { name: 'stamp_service_deposit_refund_transaction', fn: 'stamp_service_deposit_refund_transaction' },
    { name: 'guard_service_deposit_refund_instruction', fn: 'guard_service_deposit_refund_instruction' },
  ]))
}

it('installs 0182 on a fresh database', async () => {
  const db = await createMigratedPglite({ until: predecessor })
  try {
    await db.transaction(tx => applyJournaledMigration(tx, migration))
    await checkCatalog(db)
  } finally {
    await db.close()
  }
}, 60_000)

it('agrees with the code of the company on the phone of a customer', async () => {
  const db = await createMigratedPglite({ until: predecessor })
  try {
    await db.transaction(tx => applyJournaledMigration(tx, migration))
    const cases: [string, GccCountryCode][] = [
      ['+96550000000', 'KW'], ['50000000', 'KW'], ['0501234567', 'SA'], ['0096540000000', 'KW'],
      ['050 123 4567', 'SA'], ['+966 50 123 4567', 'SA'], ['+971501234567', 'AE'], ['+97433123456', 'QA'],
      ['+96879123456', 'OM'], ['+97336123456', 'BH'], ['12345678', 'KW'], ['+9655000000', 'KW'],
      ['+1 202 555 0123', 'KW'], ['', 'KW'], ['+965 5000 0000', 'KW'],
    ]
    for (const [raw, country] of cases) {
      const [row] = (await db.query<{ digits: string | null }>(
        'SELECT public.gcc_phone_digits($1, $2) AS digits', [raw, country])).rows
      // The trigger of the waitlist and the code of the company agree on the
      // number a customer owns.
      expect({ raw, country, digits: row.digits }).toEqual({
        raw, country, digits: normalizeGccPhoneDigits(raw, country),
      })
    }
  } finally {
    await db.close()
  }
}, 60_000)

it('rehearses startup rollback and upgrade, preserving grants and enforcing tenant boundaries', async () => {
  const db = await createMigratedPglite({ until: predecessor })
  try {
    const { eligible: a, ineligible: b } = await seedDepositTenants(db.query.bind(db))
    const account = randomUUID()
    const sale = randomUUID()
    await db.query("INSERT INTO accounts (id,email,password_hash,full_name) VALUES ($1,'platform@example.test','fixture','Platform')", [account])
    await db.query("INSERT INTO sales (id,tenant_id,branch_id,invoice_no,subtotal,total) VALUES ($1,$2,$3,'Legacy',8,8)",
      [sale, a.tenantId, a.east])
    await db.query(`INSERT INTO gateway_transactions (owner_scope, tenant_id, account_id, sale_id,
      provider, connection_id, order_ref, amount, period_months)
      VALUES ('platform',NULL,$1,NULL,'tap','platform-test','platform-order',4,12),
        ('tenant',$2,NULL,$3,'tap','tenant-test','tenant-order',8,12)`, [account, a.tenantId, sale])
    const legacyRows = () => db.query(`SELECT order_ref, sale_id, payment_id, period_months, status
      FROM gateway_transactions ORDER BY order_ref`)
    const legacy = await legacyRows()
    const before = (await db.query(existingGrants, [tables])).rows
    await expect(db.transaction(async tx => {
      await applyJournaledMigration(tx, migration)
      throw new Error('rollback rehearsal')
    })).rejects.toThrow('rollback rehearsal')
    expect((await db.query(catalog, [tables])).rows).toEqual([])
    await db.transaction(tx => applyJournaledMigration(tx, migration))
    await checkCatalog(db)
    expect((await legacyRows()).rows).toEqual(legacy.rows)
    expect((await db.query(existingGrants, [tables])).rows).toEqual(before)
    const insert = `INSERT INTO service_waitlist_entries
      (tenant_id, branch_id, item_id, preferred_date, customer_id, identity_key, created_by, state)
      VALUES ($1,$2,$3,'2026-12-20',$4,'customer:fixture',$5,$6)`
    const args = [a.tenantId, a.east, a.item, a.customer, a.actor, 'waiting']
    await db.query(insert, args)
    await expect(db.query(insert, args)).rejects.toMatchObject({ code: '23505' })
    await expect(db.query(insert, [a.tenantId, b.east, ...args.slice(2, 5), 'withdrawn']))
      .rejects.toMatchObject({ code: '23503' })
    await expect(db.query(insert, [...args.slice(0, 5), 'booked'])).rejects.toMatchObject({ code: '23514' })
    await expect(db.query("UPDATE tenants SET salon_wamd_mobile = '+96512345678' WHERE id = $1",
      [b.tenantId])).rejects.toMatchObject({ code: '23514' })
    await db.exec('SET ROLE app_user')
    try {
      expect((await db.query(`SELECT
        has_column_privilege('tenants', 'salon_wamd_mobile', 'SELECT') AS readable,
        has_table_privilege('tenants', 'UPDATE') AS table_update,
        has_column_privilege('tenants', 'salon_wamd_mobile', 'UPDATE') AS writable,
        has_column_privilege('tenants', 'salon_wamd_mobile', 'INSERT') AS insertable`)).rows)
        .toEqual([{ readable: true, table_update: true, writable: true, insertable: false }])
      expect((await db.query('SELECT id FROM service_waitlist_entries')).rows).toEqual([])
      await db.query("SELECT set_config('app.tenant_id', $1, false), set_config('app.branch_ids', '*', false)", [b.tenantId])
      expect((await db.query('SELECT id FROM service_waitlist_entries')).rows).toEqual([])
      await expect(db.query(insert, args)).rejects.toMatchObject({ code: '42501' })
      await db.query("SELECT set_config('app.tenant_id', $1, false), set_config('app.branch_ids', '*', false)", [a.tenantId])
      expect((await db.query('SELECT id FROM service_waitlist_entries')).rows).toHaveLength(1)
      await expect(db.exec('DELETE FROM service_waitlist_entries')).rejects.toMatchObject({ code: '42501' })
      await expect(db.exec('UPDATE service_waitlist_entries SET item_id = item_id'))
        .rejects.toMatchObject({ code: '42501' })
      await expect(db.exec("UPDATE service_waitlist_entries SET state = 'booked'"))
        .rejects.toMatchObject({ code: 'P4015' })
      await expect(db.exec('UPDATE service_waitlist_entries SET appointment_id = appointment_id'))
        .rejects.toMatchObject({ code: '42501' })
    } finally {
      await db.exec('RESET ROLE')
    }
    const deposit = randomUUID()
    await db.transaction(async tx => {
      await seedCollectedDeposit(tx, { tenantId: a.tenantId, appointmentId: a.appointment, customerId: a.customer,
        actorId: a.actor, branchId: a.east, currency: 'KWD', openingId: a.register.openingId },
      { depositId: deposit, amount: '2' })
    })
    await expect(db.query('UPDATE service_deposits SET collected = 3 WHERE id = $1', [deposit]))
      .rejects.toMatchObject({ code: 'P4012' })
    await expect(db.query('UPDATE service_deposits SET collecting_branch_id = $2 WHERE id = $1', [deposit, a.west]))
      .rejects.toMatchObject({ code: 'P4014', message: 'SERVICE_DEPOSIT_COLLECTING_BRANCH_IMMUTABLE' })
    await db.transaction(async tx => {
      await tx.exec('SET LOCAL ROLE app_user')
      await tx.query("SELECT set_config('app.tenant_id', $1, true), set_config('app.branch_ids', '*', true)", [b.tenantId])
      expect((await tx.query('UPDATE service_deposits SET collected = 3 WHERE id = $1 RETURNING id', [deposit])).rows)
        .toEqual([])
    })
    const stale = randomUUID()
    await db.query(`INSERT INTO service_deposits (id, tenant_id, appointment_id, customer_id, quote_lines,
      quoted_total, agreed_amount, currency, state, created_by)
      VALUES ($1,$2,$3,$4,'[]',5,2,'KWD','awaiting',$5)`,
    [stale, a.tenantId, a.otherAppointment, a.customer, a.actor])
    // The event of the collection and the row of the deposit are ONE truth: an
    // event that is written without the row of its deposit is refused at the
    // COMMIT of the transaction (P4012).
    await expect(db.query(`INSERT INTO service_deposit_events (tenant_id, deposit_id, sequence, operation_id, kind, amount,
      currency, branch_id, actor_id, actor_kind, method, pos_opening_entry_id, posting_state, occurred_at)
      VALUES ($1,$2,1,gen_random_uuid(),'collect',2,'KWD',$3,$4,'staff','cash',$5,'disabled',now())`,
    [a.tenantId, stale, a.east, a.actor, a.register.openingId]))
      .rejects.toMatchObject({ code: 'P4012', message: 'SERVICE_DEPOSIT_EVENT_BALANCE_MISMATCH' })
    // And the row of the deposit may not claim a collection that never arrived.
    await expect(db.query(`UPDATE service_deposits SET collected=2, collecting_branch_id=$2, state='held' WHERE id=$1`,
      [stale, a.east])).rejects.toMatchObject({ code: 'P4012', message: 'SERVICE_DEPOSIT_EVENT_BALANCE_MISMATCH' })
    // The role of the application may not create a deposit that claims money:
    // the money of a deposit only ever comes from the events of its own
    // transaction.
    await db.exec('SET ROLE app_user')
    try {
      await db.query("SELECT set_config('app.tenant_id', $1, false), set_config('app.branch_ids', '*', false)", [a.tenantId])
      await expect(db.query(`INSERT INTO service_deposits (id, tenant_id, appointment_id, customer_id, quote_lines,
        quoted_total, agreed_amount, currency, state, collecting_branch_id, created_by, collected)
        VALUES ($1,$2,$3,$4,'[]',5,2,'KWD','held',$5,$6,500)`,
      [randomUUID(), a.tenantId, a.otherAppointment, a.customer, a.east, a.actor]))
        .rejects.toMatchObject({ code: 'P4012', message: 'SERVICE_DEPOSIT_CREATION_INVALID' })
    } finally {
      await db.exec('RESET ROLE')
    }
    await expect(db.query("UPDATE service_deposits SET state = 'zero' WHERE id = $1", [deposit]))
      .rejects.toMatchObject({ code: 'P4011', message: 'SERVICE_DEPOSIT_STATE_TRANSITION_INVALID' })
    await expect(db.query("UPDATE service_deposits SET state = 'settled', refunded = 2 WHERE id = $1", [deposit]))
      .rejects.toMatchObject({ code: 'P4012', message: 'SERVICE_DEPOSIT_EVENT_BALANCE_MISMATCH' })
    await expect(db.query('UPDATE service_deposits SET refunded = 2.001 WHERE id = $1', [deposit]))
      .rejects.toMatchObject({ code: 'P4012' })
    const gateway = `INSERT INTO gateway_transactions (tenant_id, owner_scope, provider, connection_id, order_ref,
      amount, sale_id, period_months, deposit_id, deposit_branch_id, deposit_expires_at)
      VALUES ($1,'tenant','tap','tenant-test',$2,2,$3,NULL,$4,$5,now() + interval '15 minutes')`
    await expect(db.query(gateway, [a.tenantId, 'mixed-target', sale, deposit, a.east]))
      .rejects.toMatchObject({ code: '23514', constraint: 'gateway_transactions_scope_shape_check' })
    await expect(db.query(gateway, [b.tenantId, 'foreign-target', null, deposit, b.east]))
      .rejects.toMatchObject({ code: '23503', constraint: 'gateway_transactions_deposit_fk' })
    await db.query(gateway, [a.tenantId, 'deposit-order', null, deposit, a.east])
    await expect(db.query(gateway, [a.tenantId, 'deposit-order-2', null, deposit, a.east]))
      .rejects.toMatchObject({ code: '23505', constraint: 'gateway_transactions_pending_deposit_key' })
    const cleanupBilling = () => db.transaction(session => deleteServiceAppointments(drizzle({
      query: async (config: { text: string }, params: unknown[]) => session.query(config.text, params),
    } as never), a.tenantId))
    const cleanupAccount = () => db.transaction(tx =>
      deleteServiceAppointments({ query: tx.query.bind(tx) } as unknown as PoolClient, a.tenantId))
    await expect(cleanupBilling()).rejects.toThrow('SERVICE_DEPOSIT_WORK_UNRESOLVED')
    await expect(cleanupAccount()).rejects.toThrow('SERVICE_DEPOSIT_WORK_UNRESOLVED')
    const refund = randomUUID()
    // The request, the event that pays it and the row of the deposit are
    // written in ONE transaction: the row of the deposit is the projection of
    // its events, and the check of the commit refuses a transaction that
    // writes only a part of them (P4012).
    await db.transaction(async tx => {
      await tx.query(`INSERT INTO service_deposit_refunds
        (id, tenant_id, deposit_id, operation_id, purpose, amount, currency, branch_id, requested_by, state)
        VALUES ($1,$2,$3,gen_random_uuid(),'cancel',2,'KWD',$4,$5,'due')`,
      [refund, a.tenantId, deposit, a.east, a.actor])
      const [receipt] = (await tx.query<{ id: string }>(
        `SELECT id FROM service_deposit_events WHERE deposit_id = $1 AND kind = 'collect'`, [deposit])).rows
      await tx.query(`INSERT INTO service_deposit_events
        (id, tenant_id, deposit_id, sequence, operation_id, kind, amount, currency, branch_id, actor_id,
         actor_kind, method, pos_opening_entry_id, refund_id, source_event_id, posting_state, occurred_at)
        VALUES (gen_random_uuid(),$1,$2,2,gen_random_uuid(),'refund',2,'KWD',$3,$4,'staff','cash',$5,$6,$7,'disabled',now())`,
      [a.tenantId, deposit, a.east, a.actor, a.register.openingId, refund, receipt.id])
      await tx.query("UPDATE service_deposits SET refunded = 2, state = 'settled' WHERE id = $1", [deposit])
    })
    // An instruction of a refund may not be written straight into the state
    // 'confirmed': the payment it names has to be an event of the transaction.
    await db.exec('SET ROLE app_user')
    try {
      await db.query("SELECT set_config('app.tenant_id', $1, false), set_config('app.branch_ids', '*', false)", [a.tenantId])
      await expect(db.query(`INSERT INTO service_deposit_refund_instructions
        (tenant_id, deposit_id, refund_id, branch_id, selected_by, method, state, evidence, version)
        VALUES ($1,$2,$3,$4,$5,'cash','confirmed','test-voucher',2)`,
      [a.tenantId, deposit, refund, a.east, a.actor]))
        .rejects.toMatchObject({ code: 'P4015', message: 'SERVICE_DEPOSIT_REFUND_INSTRUCTION_TRANSITION_INVALID' })
      await expect(db.query(`INSERT INTO service_deposit_refund_instructions
        (tenant_id, deposit_id, refund_id, branch_id, selected_by, method, state, version)
        VALUES ($1,$2,$3,$4,$5,'cash','selected',2)`,
      [a.tenantId, deposit, refund, a.east, a.actor]))
        .rejects.toMatchObject({ code: 'P4015', message: 'SERVICE_DEPOSIT_REFUND_INSTRUCTION_TRANSITION_INVALID' })
    } finally {
      await db.exec('RESET ROLE')
    }
    await expect(cleanupAccount()).rejects.toThrow('SERVICE_DEPOSIT_WORK_UNRESOLVED')
    await db.exec("UPDATE gateway_transactions SET status = 'cancelled' WHERE order_ref = 'deposit-order'")
    await db.query("UPDATE service_deposit_refunds SET state = 'confirmed', actual_method = 'cash', requested_method = 'cash', selected_by = $2, selected_at = now(), confirmed_by = $2, confirmed_at = now(), payout_reference = 'test-cash-voucher' WHERE id = $1",
      [refund, a.actor])
    await cleanupBilling()
    await cleanupAccount()
    expect((await db.query('SELECT id FROM service_deposits')).rows).toEqual([])
    expect((await db.query('SELECT tenant_id FROM service_appointments')).rows)
      .toEqual([{ tenant_id: b.tenantId }, { tenant_id: b.tenantId }])
  } finally {
    await db.close()
  }
}, 60_000)
