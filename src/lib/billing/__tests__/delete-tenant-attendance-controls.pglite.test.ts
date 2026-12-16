/** @jest-environment node */
import { attendanceFixture, type Fixture } from '@/lib/attendance/test-support/fixtures'
import { verifyDeletion } from '@/lib/attendance/test-support/deletion'
import { attendanceControlsTables } from '@/lib/attendance/cleanup'
import { controls, controlTables } from '@/lib/attendance/test-support/attendance-controls'
import { cascadeDeleteTenant } from '../delete-tenant'

let f: Fixture
jest.mock('@/lib/auth', () => ({ authWithCompany:jest.fn() }))
jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => ({ ...f.pool, query: async (q:string, values?:unknown[]) => (await f.pool.connect()).query(q,values) }),
  getTenantPool: () => f.pool,
}))

test.each([false, true])('billing removal preserves the other tenant and runs normal triggers (late failure: %s)', async rollback => {
  f = await attendanceFixture()
  try { await verifyDeletion(f, () => cascadeDeleteTenant(f.a.tenantId).then(()=>true,()=>false), rollback) }
  finally { await f.pg.close() }
},120000)

test('head schema contains every 0174 table and billing deletes only tenant A from each', async () => {
  f = await attendanceFixture()
  const { pg, a, b } = f
  try {
    expect([...attendanceControlsTables].sort()).toEqual([...controlTables].sort())
    const snapshot = async (tenantId: string) => {
      const rows = []
      for (const table of attendanceControlsTables) {
        rows.push((await pg.query('SELECT * FROM public.' + table + ' t WHERE tenant_id=$1 ORDER BY to_jsonb(t)::text',
          [tenantId])).rows)
      }
      return rows
    }
    for (const table of attendanceControlsTables) {
      expect((await pg.query('SELECT to_regclass($1) IS NOT NULL AS present', ['public.' + table])).rows)
        .toEqual([{ present: true }])
    }
    await controls(pg, a)
    await controls(pg, b)
    const before = await snapshot(b.tenantId)
    for (const rows of [...await snapshot(a.tenantId), ...before]) expect(rows.length).toBeGreaterThan(0)
    await cascadeDeleteTenant(a.tenantId)
    expect(await snapshot(a.tenantId)).toEqual(attendanceControlsTables.map(() => []))
    expect(await snapshot(b.tenantId)).toEqual(before)
  } finally { await pg.close() }
}, 120000)
