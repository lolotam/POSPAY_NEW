/** @jest-environment node */
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import type { PGlite as PGliteType } from '@electric-sql/pglite'

const TENANT_ID = '11111111-1111-4111-8111-111111111149'

function getPgErrorInfo(err: unknown): { code?: string; constraint?: string; message: string } {
  if (!err || typeof err !== 'object') {
    return { message: String(err) }
  }
  const obj = err as { code?: string; constraint?: string; message?: string; cause?: unknown }
  const cause = obj.cause && typeof obj.cause === 'object' ? (obj.cause as { code?: string; constraint?: string }) : undefined
  return {
    code: obj.code ?? cause?.code,
    constraint: obj.constraint ?? cause?.constraint,
    message: obj.message ?? String(err),
  }
}

describe('migration 0149_salon_item_kind from empty database (PGlite)', () => {
  let pglite: PGliteType

  beforeAll(async () => {
    pglite = await createMigratedPglite()

    await pglite.query(
      `INSERT INTO tenants (id, name, slug, email, business_type)
       VALUES ($1, 'Salon 4.2 Migration', 'salon-4-2-migration', 'salon42@example.com', 'salon')`,
      [TENANT_ID]
    )
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  it('creates item_kind enum and items.kind / duration_minutes columns with product default', async () => {
    const enumRes = await pglite.query<{ enumlabel: string }>(
      `SELECT enumlabel FROM pg_enum WHERE enumtypid = 'public.item_kind'::regtype ORDER BY enumsortorder`
    )
    expect(enumRes.rows.map((r) => r.enumlabel)).toEqual(['product', 'service'])

    const insertRes = await pglite.query<{ kind: string; duration_minutes: number | null }>(
      `INSERT INTO items (tenant_id, name, selling_price)
       VALUES ($1, 'Default Product', 10.00)
       RETURNING kind, duration_minutes`,
      [TENANT_ID]
    )
    expect(insertRes.rows[0]).toEqual({ kind: 'product', duration_minutes: null })
  })

  it('accepts a valid service with positive duration and all stock flags false', async () => {
    const res = await pglite.query<{ kind: string; duration_minutes: number | null; track_stock: boolean }>(
      `INSERT INTO items (tenant_id, name, selling_price, kind, duration_minutes, track_stock, track_batches, track_serial_numbers)
       VALUES ($1, 'Valid Haircut', 25.00, 'service', 30, false, false, false)
       RETURNING kind, duration_minutes, track_stock`,
      [TENANT_ID]
    )
    expect(res.rows[0]).toEqual({ kind: 'service', duration_minutes: 30, track_stock: false })
  })

  it('rejects a service without duration (items_service_duration)', async () => {
    let caught: unknown
    try {
      await pglite.query(
        `INSERT INTO items (tenant_id, name, selling_price, kind, duration_minutes, track_stock, track_batches, track_serial_numbers)
         VALUES ($1, 'No Duration Service', 20.00, 'service', NULL, false, false, false)`,
        [TENANT_ID]
      )
    } catch (err) {
      caught = err
    }
    expect(caught).toBeDefined()
    const info = getPgErrorInfo(caught)
    expect(info.code).toBe('23514')
    expect(info.message).toContain('items_service_duration')
  })

  it('rejects a service with zero duration (items_service_duration)', async () => {
    let caught: unknown
    try {
      await pglite.query(
        `INSERT INTO items (tenant_id, name, selling_price, kind, duration_minutes, track_stock, track_batches, track_serial_numbers)
         VALUES ($1, 'Zero Duration Service', 20.00, 'service', 0, false, false, false)`,
        [TENANT_ID]
      )
    } catch (err) {
      caught = err
    }
    expect(caught).toBeDefined()
    const info = getPgErrorInfo(caught)
    expect(info.code).toBe('23514')
    expect(info.message).toContain('items_service_duration')
  })

  it('rejects a product with a duration (items_product_no_duration)', async () => {
    let caught: unknown
    try {
      await pglite.query(
        `INSERT INTO items (tenant_id, name, selling_price, kind, duration_minutes)
         VALUES ($1, 'Product With Duration', 15.00, 'product', 30)`,
        [TENANT_ID]
      )
    } catch (err) {
      caught = err
    }
    expect(caught).toBeDefined()
    const info = getPgErrorInfo(caught)
    expect(info.code).toBe('23514')
    expect(info.message).toContain('items_product_no_duration')
  })

  it.each([
    { flag: 'track_stock', cols: 'true, false, false' },
    { flag: 'track_batches', cols: 'false, true, false' },
    { flag: 'track_serial_numbers', cols: 'false, false, true' },
  ])('rejects a service with $flag = true (items_service_no_stock)', async ({ cols }) => {
    let caught: unknown
    try {
      await pglite.query(
        `INSERT INTO items (tenant_id, name, selling_price, kind, duration_minutes, track_stock, track_batches, track_serial_numbers)
         VALUES ($1, 'Tracked Service', 20.00, 'service', 30, ${cols})`,
        [TENANT_ID]
      )
    } catch (err) {
      caught = err
    }
    expect(caught).toBeDefined()
    const info = getPgErrorInfo(caught)
    expect(info.code).toBe('23514')
    expect(info.message).toContain('items_service_no_stock')
  })
})
