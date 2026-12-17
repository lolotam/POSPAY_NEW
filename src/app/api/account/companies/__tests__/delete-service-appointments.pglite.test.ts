/** @jest-environment node */
import type { PoolClient } from 'pg'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import { deleteServiceAppointments } from '@/lib/appointments/booking/cleanup'
import { reserveFixture, seedBookingCompany, seedBookingEvidence } from '@/lib/appointments/booking/test-support/fixtures'

it('cleans up a single company with the account delete transaction client and supports rollback', async () => {
  const pg = await createMigratedPglite()
  try {
    const query = pg.query.bind(pg)
    const target = await seedBookingCompany(query)
    const neighbour = await seedBookingCompany(query)
    await seedBookingEvidence(query, target, await reserveFixture(query, target))
    await seedBookingEvidence(query, neighbour, await reserveFixture(query, neighbour))
    const rows = () => query(`SELECT tenant_id FROM service_appointments UNION ALL
      SELECT tenant_id FROM service_appointment_events UNION ALL
      SELECT tenant_id FROM service_appointment_lines UNION ALL
      SELECT tenant_id FROM service_booking_buffers`)
    const deleteInTransaction = () => pg.transaction(async tx => {
      const client = { query: tx.query.bind(tx) } as unknown as PoolClient
      await deleteServiceAppointments(client, target.tenantId)
    })
    await expect(pg.transaction(async tx => {
      const client = { query: tx.query.bind(tx) } as unknown as PoolClient
      await deleteServiceAppointments(client, target.tenantId)
      throw new Error('rollback fixture')
    })).rejects.toThrow('rollback fixture')
    expect((await rows()).rows).toHaveLength(8)
    await deleteInTransaction()
    expect((await rows()).rows).toEqual(Array.from({ length: 4 }, () => ({ tenant_id: neighbour.tenantId })))
  } finally {
    await pg.close()
  }
}, 60_000)

it('handles an account delete against the predecessor schema', async () => {
  const pg = await createMigratedPglite({ until: '0177_sales_delivery_fee_charged' })
  try {
    const target = await seedBookingCompany(pg.query.bind(pg))
    await pg.transaction(tx => deleteServiceAppointments({ query: tx.query.bind(tx) } as unknown as PoolClient, target.tenantId))
    expect((await pg.query('SELECT id FROM tenants WHERE id=$1', [target.tenantId])).rows).toHaveLength(1)
  } finally {
    await pg.close()
  }
}, 60_000)
