/** @jest-environment node */
import { NextRequest } from 'next/server'
import { drizzle } from 'drizzle-orm/pglite'
import { eq } from 'drizzle-orm'
import { origin, setup } from '@/lib/db/test-support/offline-fixture'
import { customers, posProfiles } from '@/lib/db/schema'
import { PUT } from '../pos-profiles/[id]/route'

it('accepts an active default customer and refuses archived and foreign customers', async () => {
  const f = await setup()
  try {
    const db = drizzle(f.pg)
    const id = f.openings[0].posProfileId
    if (!id) throw Error('Missing profile')
    const [active, archived, foreign] = await db.insert(customers).values([
      { tenantId: f.a.tenantId, name: 'Active' },
      { tenantId: f.a.tenantId, name: 'Archived', archivedAt: new Date(), archivedBy: f.cashier },
      { tenantId: f.b.tenantId, name: 'Foreign' },
    ]).returning()
    const update = (defaultCustomerId?: string | null) => PUT(
      new NextRequest(origin + '/api/pos-profiles/' + id, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ defaultCustomerId, name: null }),
      }),
      { params: Promise.resolve({ id }) },
    )
    async function saved() {
      const [profile] = await db.select().from(posProfiles).where(eq(posProfiles.id, id))
      return profile.defaultCustomerId
    }
    expect((await update(active.id)).status).toBe(200)
    expect(await saved()).toBe(active.id)
    for (const customer of [archived, foreign]) {
      const response = await update(customer.id)
      expect(response.status).toBe(400)
      expect(await response.json()).toEqual({ code: 'CUSTOMER_ARCHIVED' })
      expect(await saved()).toBe(active.id)
    }
    for (const unchanged of [undefined, '']) {
      expect((await update(unchanged)).status).toBe(200)
      expect(await saved()).toBe(active.id)
    }
    expect((await update(null)).status).toBe(200)
    expect(await saved()).toBeNull()
  } finally {
    await f.pg.close()
  }
})
