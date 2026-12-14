/** @jest-environment node */
import { drizzle } from 'drizzle-orm/pglite'
import { createMigratedPglite } from '@/lib/db/test-support/replay-migrations'
import * as schema from '@/lib/db/schema'
import { GET } from '../route'

let mockTenant: string
let mockDb: ReturnType<typeof drizzle<typeof schema>>
jest.mock('@/lib/auth', () => ({ authWithCompany: () => ({ user: { tenantId: mockTenant } }) }))
jest.mock('@/lib/db', () => ({ withTenant: (_: unknown, fn: (db: typeof mockDb) => unknown) => fn(mockDb) }))
jest.mock('@/lib/websocket/broadcast', () => ({}))
jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
test('tenant predicate works even without RLS and prefers own settings over shared', async () => {
  const pg = await createMigratedPglite()
  try {
    mockDb = drizzle(pg, { schema })
    const [a,b] = await mockDb.insert(schema.tenants).values(['first','second'].map(name => ({
      name, slug: name, email: name+'@example.org', businessType: 'restaurant' as const
    }))).returning()
    await mockDb.insert(schema.settings).values([a.id,null].map(tenantId => ({
      tenantId, key: 'print_settings', value: JSON.stringify({receipt:{ copies: tenantId ? 3 : 2 }})
    })))
    mockTenant = b.id
    expect((await (await GET()).json()).receipt.copies).toBe(2)
    mockTenant = a.id
    expect((await (await GET()).json()).receipt.copies).toBe(3)
  } finally { await pg.close() }
}, 120000)
