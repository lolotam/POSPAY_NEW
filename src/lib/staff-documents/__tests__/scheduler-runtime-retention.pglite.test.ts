/** @jest-environment node */

/**
 * Station 4.13, P1 (Codex, round 4): the RETENTION guard of the periodic
 * cleanup of the reserved namespace.
 *
 * The periodic cleanup removes the objects that no row names any more. It may
 * ONLY touch the objects of a company that EXISTS and is ACTIVE:
 *
 *   - the files of a company that was erased with the keep-files path stay in
 *     the bucket ON PURPOSE, and the cleanup may not take them back;
 *   - a company that is not active any more, and a company whose plan ran
 *     out, KEEP their files: that is the decision of the owner.
 *
 * The suite runs the REAL ports of the runtime (createSchedulerPorts), so the
 * guard under test is the one of the application and not a rewrite of it.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

const TENANT_ACTIVE = '11111111-1111-4111-8111-111111114621'
const TENANT_INACTIVE = '11111111-1111-4111-8111-111111114622'
const TENANT_EXPIRED = '11111111-1111-4111-8111-111111114623'
const TENANT_DELETED = '11111111-1111-4111-8111-111111114624'
const DOC_ACTIVE = '77777777-7777-4777-8777-777777777621'
const DOC_INACTIVE = '77777777-7777-4777-8777-777777777622'
const DOC_EXPIRED = '77777777-7777-4777-8777-777777777623'
const DOC_DELETED = '77777777-7777-4777-8777-777777777624'

const KEY_ACTIVE = `private/staff-documents/${TENANT_ACTIVE}/${DOC_ACTIVE}.pdf`
const KEY_INACTIVE = `private/staff-documents/${TENANT_INACTIVE}/${DOC_INACTIVE}.pdf`
const KEY_EXPIRED = `private/staff-documents/${TENANT_EXPIRED}/${DOC_EXPIRED}.pdf`
const KEY_DELETED = `private/staff-documents/${TENANT_DELETED}/${DOC_DELETED}.pdf`

/** The keys the shared lifecycle of the platform was asked to remove. */
const mockRemovedKeys: string[] = []

// The provider of the station answers ONE page with the four objects of the
// suite. Every object is old enough: the age is not the piece under test.
jest.mock('@/lib/staff-documents/storage', () => ({
  listStaffDocumentObjects: jest.fn(async () => ({
    objects: [
      {
        key: KEY_ACTIVE,
        lastModified: new Date('2020-01-01T00:00:00.000Z'),
      },
      {
        key: KEY_INACTIVE,
        lastModified: new Date('2020-01-01T00:00:00.000Z'),
      },
      {
        key: KEY_EXPIRED,
        lastModified: new Date('2020-01-01T00:00:00.000Z'),
      },
      {
        key: KEY_DELETED,
        lastModified: new Date('2020-01-01T00:00:00.000Z'),
      },
    ],
    nextContinuationToken: null,
  })),
  staffDocumentInternalLocator: (key: string) => key,
}))

// The shared lifecycle of the platform removes the object: the suite records
// the keys it was asked to remove.
jest.mock('@/lib/files/storage-lifecycle', () => ({
  deleteObjectIfUnreferenced: jest.fn(async (...args: unknown[]) => {
    // The second argument is the locator of the object: the first one is the
    // company that owns it.
    mockRemovedKeys.push(String(args[1]))
    return { deleted: true, kept: false, referenceCount: 0, failed: false }
  }),
}))

// The broadcast of the platform is not the piece under test.
jest.mock('@/lib/websocket/broadcast', () => ({
  broadcastAccountChange: jest.fn(),
}))

jest.mock('@/lib/db', () => ({
  // The client of the platform is ready when the suite runs: the getter
  // reads it at that moment and not when the module is imported.
  get db() {
    return (globalThis as never as { __db: unknown }).__db
  },
}))

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => (globalThis as never as { __pglitePool: unknown }).__pglitePool,
  getTenantPool: () => (globalThis as never as { __pglitePool: unknown }).__pglitePool,
  closeSharedPool: jest.fn(),
}))

import { createSchedulerPorts } from '../scheduler-runtime'

let pglite: PGliteType

describe('the retention guard of the periodic cleanup (station 4.13, P1)', () => {
  beforeAll(async () => {
    pglite = await createMigratedPglite()

    const base = pgliteAsPool(pglite)
    const pool = {
      connect: base.connect,
      query: async (text: string, values?: unknown[]) => {
        const res = await pglite.query(text, values)
        return {
          rows: res.rows,
          rowCount: res.affectedRows ?? res.rows.length,
        }
      },
    }
    const client = await pool.connect()
    const state = globalThis as never as { __pglitePool: unknown; __db: unknown }
    state.__pglitePool = pool
    state.__db = drizzle({ query: client.query.bind(client), release: () => {} } as never, { schema })

    // The active company, the company that is not active any more, and the
    // company whose plan ran out. The fourth company is NOT inserted: it is
    // the company that was erased.
    await pglite.exec(
      `INSERT INTO public.tenants (id, name, slug, email, business_type, currency, timezone, status)
       VALUES ('${TENANT_ACTIVE}', 'Salon Active', 'salon-active-4621', 'a@salon4621.test', 'salon', 'KWD', 'Asia/Kuwait', 'active'),
              ('${TENANT_INACTIVE}', 'Salon Inactive', 'salon-inactive-4622', 'b@salon4622.test', 'salon', 'KWD', 'Asia/Kuwait', 'suspended'),
              ('${TENANT_EXPIRED}', 'Salon Expired', 'salon-expired-4623', 'c@salon4623.test', 'salon', 'KWD', 'Asia/Kuwait', 'active')`,
    )
    await pglite.exec(
      `UPDATE public.tenants SET plan_expires_at = now() - interval '30 days' WHERE id = '${TENANT_EXPIRED}'`,
    )
  }, 300_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  beforeEach(() => {
    mockRemovedKeys.length = 0
  })

  it('removes the object of an active company and keeps the objects of the other companies', async () => {
    const ports = createSchedulerPorts()
    const result = await ports.reconcileObjects?.(null)

    // The only object the cleanup was allowed to touch is the one of the
    // active company.
    expect(mockRemovedKeys).toEqual([KEY_ACTIVE])

    // The three other objects are PRESERVED: the company that was erased, the
    // company that is not active any more, and the company whose plan ran out.
    expect(result?.removed).toBe(1)
    expect(result?.skipped).toBe(3)
    expect(result?.failed).toBe(0)
  }, 300_000)
})
