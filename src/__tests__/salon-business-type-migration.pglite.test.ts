/** @jest-environment node */
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import type { PGlite as PGliteType } from '@electric-sql/pglite'

describe('salon business type migration (PGlite)', () => {
  let pglite: PGliteType

  beforeAll(async () => {
    pglite = await createMigratedPglite()
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  it('adds salon to the business_type enum', async () => {
    const res = await pglite.query<{ enumlabel: string }>(
      `SELECT enumlabel FROM pg_enum WHERE enumtypid = 'public.business_type'::regtype`
    )

    expect(res.rows.map((row) => row.enumlabel)).toContain('salon')
  })

  it('stores a tenant with business_type salon', async () => {
    await pglite.exec(
      `INSERT INTO tenants (id, name, slug, email, business_type) VALUES ('66666666-6666-4666-8666-666666666666', 'Salon Migration', 'salon-migration', 'migration@example.com', 'salon')`
    )

    const res = await pglite.query<{ business_type: string }>(
      `SELECT business_type FROM tenants WHERE slug = 'salon-migration'`
    )

    expect(res.rows[0]?.business_type).toBe('salon')
  })

  it('still refuses a business type that was never added', async () => {
    await expect(
      pglite.exec(
        `INSERT INTO tenants (id, name, slug, email, business_type) VALUES ('77777777-7777-4777-8777-777777777777', 'Laundry', 'laundry', 'laundry@example.com', 'laundry')`
      )
    ).rejects.toThrow()
  })
})
