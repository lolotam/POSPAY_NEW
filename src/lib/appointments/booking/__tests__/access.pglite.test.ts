/** @jest-environment node */
import { drizzle } from 'drizzle-orm/node-postgres'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import type { TenantDb } from '@/lib/db/tenant-context'
import { authorizeBooking, canPerformBooking, createBookingAccess } from '../access'
import { reserveFixture, seedBookingCompany } from '../test-support/fixtures'

jest.mock('@/lib/auth', () => ({}))

const allowBooking = createBookingAccess(async () => true)
const denyBooking = createBookingAccess(async () => false)

it('requires explicit authority, real scope and active services or visible history', async () => {
  const pg = await createMigratedPglite()
  try {
    const a = await seedBookingCompany(pg.query.bind(pg))
    const b = await seedBookingCompany(pg.query.bind(pg))
    const session = { user: { id: a.actor, tenantId: a.tenantId } }
    await pg.query("UPDATE users SET access_mode = 'scoped' WHERE id = $1", [a.actor])
    await pg.query('INSERT INTO user_scopes (tenant_id, user_id, branch_id) VALUES ($1,$2,$3)', [a.tenantId, a.actor, a.east])
    const tx = drizzle({ query: async (config: { text: string; rowMode?: 'array' }, params: unknown[]) =>
      pg.query(config.text, params, config.rowMode ? { rowMode: config.rowMode } : undefined),
    } as never) as unknown as TenantDb
    await pg.exec('SET ROLE app_user')
    await pg.query("SELECT set_config('app.tenant_id', $1, false)", [a.tenantId])
    const productionAccess = () => pg.transaction(connection => authorizeBooking(drizzle({
      query: (config: { text: string; rowMode?: 'array' }, params: unknown[]) =>
        connection.query(config.text, params, config.rowMode ? { rowMode: config.rowMode } : undefined),
    } as never) as unknown as TenantDb, session, a.east))
    expect(await productionAccess()).toMatchObject({ canCreate: true })
    await pg.exec('RESET ROLE')
    await pg.query("UPDATE users SET role = 'cashier' WHERE id = $1", [a.actor])
    await pg.exec('SET ROLE app_user')
    expect(await productionAccess()).toBeNull()
    expect(await denyBooking(tx, session, a.east)).toBeNull()
    expect(await allowBooking(tx, session, a.west)).toBeNull()
    expect(await allowBooking(tx, session, b.east)).toBeNull()
    expect(await canPerformBooking(tx, a.tenantId, a.east, b.staff)).toBe(false)
    expect(await canPerformBooking(tx, a.tenantId, a.east, a.staff)).toBe(true)
    for (const type of ['retail', 'restaurant', 'salon', 'auto_service', 'supermarket', 'dealership']) {
      await pg.exec('RESET ROLE')
      await pg.query('UPDATE activities SET business_type = $1 WHERE id = $2', [type, a.activityId])
      await pg.exec('SET ROLE app_user')
      expect(await allowBooking(tx, session, a.east)).toMatchObject({ canCreate: true })
    }
    await reserveFixture(pg.query.bind(pg), a, { branch: a.west })
    await pg.exec('RESET ROLE')
    await pg.query('UPDATE items SET is_active = false WHERE id = $1', [a.item])
    await pg.exec('SET ROLE app_user')
    expect(await allowBooking(tx, session, a.east)).toBeNull()
    await expect(reserveFixture(pg.query.bind(pg), a)).rejects.toMatchObject({ code: '23P01' })
    await reserveFixture(pg.query.bind(pg), a, { time: '09:40' })
    expect(await allowBooking(tx, session, a.east)).toMatchObject({ canCreate: false })
    expect(await allowBooking(tx, session, a.west)).toBeNull()
    await pg.exec('RESET ROLE')
    await pg.query('UPDATE activities SET is_active = false WHERE id = $1', [a.activityId])
    await pg.exec('SET ROLE app_user')
    expect(await allowBooking(tx, session, a.east)).toBeNull()
    await pg.exec('RESET ROLE')
    await pg.query('UPDATE activities SET is_active = true WHERE id = $1', [a.activityId])
    await pg.query("INSERT INTO accounts (id, email, full_name, password_hash) VALUES ($1,$2,'Linked','fixture')",
      [a.actor, a.actor + '@example.test'])
    await pg.query('UPDATE users SET account_id = $1 WHERE id = $1', [a.actor])
    await pg.exec('SET ROLE app_user')
    expect(await allowBooking(tx, session, a.east)).toBeNull()
    await pg.exec('RESET ROLE')
    await pg.query('INSERT INTO account_tenants (tenant_id, account_id, is_active) VALUES ($1,$2,true)', [a.tenantId, a.actor])
    await pg.exec('SET ROLE app_user')
    expect(await allowBooking(tx, session, a.east)).toMatchObject({ canCreate: false })
  } finally {
    await pg.close()
  }
}, 60_000)
