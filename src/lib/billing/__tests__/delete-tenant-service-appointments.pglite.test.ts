/** @jest-environment node */
import { drizzle } from 'drizzle-orm/node-postgres'
import type { PGlite } from '@electric-sql/pglite'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import { deleteServiceAppointments } from '@/lib/appointments/booking/cleanup'
import { reserveFixture, seedBookingCompany, seedBookingEvidence } from '@/lib/appointments/booking/test-support/fixtures'

function billingDb(pg: PGlite) {
  return drizzle({ query: async (config: { text: string; rowMode?: 'array' }, params: unknown[]) => {
    const result = await pg.query(config.text, params, config.rowMode ? { rowMode: config.rowMode } : undefined)
    return { ...result, rowCount: result.affectedRows ?? result.rows.length }
  } } as never)
}

it('deletes only target booking rows in the billing transaction and rolls back on later failure', async () => {
  const pg = await createMigratedPglite()
  try {
    const query = pg.query.bind(pg)
    const target = await seedBookingCompany(query)
    const neighbour = await seedBookingCompany(query)
    await seedBookingEvidence(query, target, await reserveFixture(query, target))
    await seedBookingEvidence(query, neighbour, await reserveFixture(query, neighbour))
    const db = billingDb(pg)
    await expect(db.transaction(async tx => {
      await deleteServiceAppointments(tx, target.tenantId)
      throw new Error('later billing failure')
    })).rejects.toThrow('later billing failure')
    expect((await query('SELECT tenant_id FROM service_appointments')).rows).toHaveLength(2)
    await db.transaction(tx => deleteServiceAppointments(tx, target.tenantId))
    for (const table of ['service_appointments', 'service_appointment_events', 'service_appointment_lines', 'service_booking_buffers']) {
      expect((await query(`SELECT tenant_id FROM ${table}`)).rows).toEqual([{ tenant_id: neighbour.tenantId }])
    }
  } finally {
    await pg.close()
  }
}, 60_000)

it('handles permanent billing cleanup at the predecessor', async () => {
  const pg = await createMigratedPglite({ until: '0177_sales_delivery_fee_charged' })
  try {
    const { tenantId } = await seedBookingCompany(pg.query.bind(pg))
    await billingDb(pg).transaction(tx => deleteServiceAppointments(tx, tenantId))
    expect((await pg.query('SELECT id FROM tenants WHERE id=$1', [tenantId])).rows).toHaveLength(1)
  } finally {
    await pg.close()
  }
}, 60_000)
