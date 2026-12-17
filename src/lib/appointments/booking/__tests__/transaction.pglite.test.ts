/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { drizzle } from 'drizzle-orm/node-postgres'
import type { TenantDb } from '@/lib/db/tenant-context'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import { bookingFailure, createBookingReceiptWriter, writeBookingReceipt } from '../http'
import { lockBookingRows } from '../transaction'
import { reserveFixture, seedBookingCompany } from '../test-support/fixtures'

jest.mock('@/lib/auth', () => ({}))

it('rolls back denied policy and injected failure, then writes and replays one receipt and audit under app_user', async () => {
  const pg = await createMigratedPglite()
  try {
    const a = await seedBookingCompany(pg.query.bind(pg))
    const key = randomUUID()
    const actor = { id: a.actor, accountId: null, membershipId: null }
    const id = randomUUID()
    const writeWithFixturePolicy = createBookingReceiptWriter(async () => true)
    const intent = {
      action: 'create', intent: { branchId: a.east }, closeEvidence: {
        action: 'create', proposed: {
          staffUserId: a.staff, startsAt: new Date('2026-12-20T09:00Z'), blockedUntil: new Date('2026-12-20T09:40Z'),
          workingMonths: ['2026-12'],
        },
      },
    } as const
    let permitReplay = true
    let effects = 0
    const run = (writer: typeof writeBookingReceipt, fail: boolean, branchId = a.east) => pg.transaction(async session => {
      await session.exec('SET LOCAL ROLE app_user')
      await session.query("SELECT set_config('app.tenant_id', $1, true)", [a.tenantId])
      const statements: { sql: string; params: unknown[] }[] = []
      const tx = drizzle({ query: async (config: { text: string; rowMode?: 'array' }, params: unknown[]) => {
        statements.push({ sql: config.text, params })
        return session.query(config.text, params, config.rowMode ? { rowMode: config.rowMode } : undefined)
      },
      } as never) as unknown as TenantDb
      expect(await lockBookingRows(tx, a.tenantId, {
        actorId: a.actor, requestedStaffId: a.staff, branchIds: [a.east],
      })).toMatchObject({ branches: [{ id: a.east }] })
      const advisory = statements.filter(statement => /pg_advisory/.test(statement.sql))
      expect(advisory).toEqual([{ sql: 'select pg_advisory_xact_lock(hashtextextended($1, 0))',
        params: [`service-booking-staff:${a.tenantId}:${a.staff}`] }])
      expect(statements.indexOf(advisory[0])).toBeLessThan(statements.findIndex(statement => /for no key update/i.test(statement.sql)))
      return writer(tx, a.tenantId, actor, key, { ...intent, intent: { branchId } }, {
        scope: { mode: 'company' }, operationBranch: () => a.east,
        authorizeReplay: async () => permitReplay ? null : bookingFailure('BOOKING_FORBIDDEN', 403),
      }, async audit => {
        effects++
        await reserveFixture(session.query.bind(session), a, { id })
        await audit({ action: 'create', entityId: id })
        if (fail) throw new Error('injected late failure')
        return NextResponse.json({ id, version: 1, status: 'scheduled' }, { status: 201 })
      })
    })
    const count = async () => (await pg.query(`SELECT
      (SELECT count(*)::int FROM service_appointments WHERE tenant_id=$1) AS bookings,
      (SELECT count(*)::int FROM idempotency_keys WHERE tenant_id=$1) AS receipts,
      (SELECT count(*)::int FROM activity_logs WHERE tenant_id=$1) AS audits`, [a.tenantId])).rows
    await expect(run(writeBookingReceipt, false)).rejects.toMatchObject({ response: { status: 503 } })
    expect(effects).toBe(0)
    await expect(run(writeWithFixturePolicy, true)).rejects.toThrow('injected late failure')
    expect(await count()).toEqual([{ bookings: 0, receipts: 0, audits: 0 }])
    expect((await run(writeWithFixturePolicy, false)).status).toBe(201)
    expect((await run(writeWithFixturePolicy, false)).headers.get('Idempotent-Replay')).toBe('true')
    const changed = await run(writeWithFixturePolicy, false, a.west)
    expect(changed.status).toBe(422)
    expect(await changed.json()).toEqual({ code: 'IDEMPOTENCY_CONFLICT' })
    permitReplay = false
    expect((await run(writeWithFixturePolicy, false)).status).toBe(403)
    expect(await count()).toEqual([{ bookings: 1, receipts: 1, audits: 1 }])
    expect(effects).toBe(2)
  } finally {
    await pg.close()
  }
}, 60_000)
