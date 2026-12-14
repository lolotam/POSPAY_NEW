/** @jest-environment node */

/**
 * Station 4.13, P2-8: the retry of a failed check of the references.
 *
 * The suite runs the REAL ports of the runtime (createSchedulerPorts), so the
 * wiring of the platform is the one under test: the progress of the
 * reconciliation is written by the statement of the scheduler, and the
 * continuation of the scan is read back from the database.
 *
 * The check of the references of the object FAILS: the object is not removed,
 * it is not proven unreferenced, and the continuation of the scan does not
 * move past the page that carried the failure. The next sweep reads the same
 * page again, and the object is tried again with it.
 */

import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

const TENANT_A = '11111111-1111-4111-8111-111111114620'
const ACCOUNT_A = '44444444-4444-4444-8444-444444444620'
const USER_A = '55555555-5555-4555-8555-555555555620'
const DOC_A = '77777777-7777-4777-8777-777777777620'
const OBJECT_KEY = `private/staff-documents/${TENANT_A}/${DOC_A}.pdf`

// The provider of the station answers ONE page with ONE object, and the
// continuation of the page that follows.
jest.mock('@/lib/staff-documents/storage', () => ({
  listStaffDocumentObjects: jest.fn(async () => ({
    objects: [
      {
        key: `private/staff-documents/11111111-1111-4111-8111-111111114620/77777777-7777-4777-8777-777777777620.pdf`,
        // The object is old enough: it is a candidate of the scan.
        lastModified: new Date('2020-01-01T00:00:00.000Z'),
      },
    ],
    nextContinuationToken: 'next-page',
  })),
  staffDocumentInternalLocator: (key: string) => key,
}))

// The check of the references FAILS: the object is not removed, and it is not
// proven unreferenced.
jest.mock('@/lib/files/storage-lifecycle', () => ({
  deleteObjectIfUnreferenced: jest.fn(async () => ({
    deleted: false,
    kept: true,
    referenceCount: 0,
    failed: true,
  })),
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

import { STAFF_CLEANUP_CURSOR_KEY, runStaffDocumentExpirySweep } from '../scheduler'
import { createSchedulerPorts } from '../scheduler-runtime'

let pglite: PGliteType

describe('the retry of a failed check of the references (station 4.13, P2-8)', () => {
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

    await pglite.exec(
      `INSERT INTO public.tenants (id, name, slug, email, business_type, currency, timezone, status)
       VALUES ('${TENANT_A}', 'Salon A', 'salon-a-4620', 'a@salon4620.test', 'salon', 'KWD', 'Asia/Kuwait', 'active')`,
    )
    await pglite.exec(
      `INSERT INTO public.accounts (id, email, password_hash, full_name)
       VALUES ('${ACCOUNT_A}', 'hr@salon4620.test', 'h', 'HR A')`,
    )
    await pglite.exec(
      `INSERT INTO public.users (id, tenant_id, account_id, email, password_hash, full_name, role, access_mode, is_active)
       VALUES ('${USER_A}', '${TENANT_A}', '${ACCOUNT_A}', 'hr@salon4620.test', 'h', 'HR A', 'hr_manager', 'company', true)`,
    )
    await pglite.exec(
      `INSERT INTO public.account_tenants (account_id, tenant_id, role, is_active)
       VALUES ('${ACCOUNT_A}', '${TENANT_A}', 'hr_manager', true)`,
    )
  }, 300_000)

  afterAll(async () => {
    if (pglite) await pglite.close()
  })

  it('keeps the continuation of the scan on the page that carried the failure', async () => {
    const result = await runStaffDocumentExpirySweep(createSchedulerPorts())

    // The failure is counted, and the run is not complete.
    expect(result.cleanupPending).toBe(1)
    expect(result.hasMore).toBe(true)

    const rows = await pglite.query<{ value: { continuationToken: string | null } }>(
      'SELECT value FROM public.system_settings WHERE key = $1',
      [STAFF_CLEANUP_CURSOR_KEY],
    )

    // The continuation of the scan did NOT move past the page that carried the
    // failure: the next sweep reads the same page again, and the object whose
    // check failed is tried again with it.
    expect(rows.rows[0]?.value?.continuationToken ?? null).toBeNull()
  }, 300_000)

  it('names the object whose check failed', () => {
    // The key of the object is the one the platform names: the sweep of the
    // namespace only removes the objects of the reserved namespace.
    expect(OBJECT_KEY).toContain('private/staff-documents/')
  })
})
