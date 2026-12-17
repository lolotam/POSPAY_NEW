/** @jest-environment node */
import { attendanceFixture, type Fixture } from '@/lib/attendance/test-support/fixtures'
import { verifyDeletion } from '@/lib/leave/test-support/deletion'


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

