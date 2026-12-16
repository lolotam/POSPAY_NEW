/** @jest-environment node */
import bcrypt from 'bcryptjs'
import { NextRequest } from 'next/server'
import { attendanceFixture, type Fixture } from '@/lib/attendance/test-support/fixtures'
import { verifyDeletion } from '@/lib/attendance/test-support/deletion'
import { DELETE } from '../route'

let f: Fixture
jest.mock('@/lib/auth', () => ({authWithCompany:jest.fn()}))
jest.mock('@/lib/auth/account-auth', () => ({ accountAuth: async () => ({user:{accountId:f.a.member.accountId}}) }))
jest.mock('@/lib/files/storage', () => ({collectTenantFileKeys:async()=>[], deleteTenantFileKeys:async()=>0}))
jest.mock('@/lib/ai/error-logger', () => ({logError:jest.fn()}))
jest.mock('@/lib/websocket/broadcast', () => ({broadcastAccountChange:jest.fn()}))
jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => ({ ...f.pool, query: async (q:string, values?:unknown[]) => (await f.pool.connect()).query(q,values) }),
  getTenantPool: () => f.pool,
}))
jest.mock('pg', () => ({...jest.requireActual('pg'), Pool:jest.fn(()=>({on:jest.fn(),connect:async()=>({
  release() {},
  async query(q:string,values?:unknown[]) {
    const res = await f.pg.query(q,values)
    return {...res,rowCount:/^\s*select/i.test(q)?res.rows.length:res.affectedRows}
  },
})}))}))

test.each([false, true])('account DELETE preserves the other tenant and runs normal triggers (late failure: %s)', async rollback => {
  // A non-URL sentinel satisfies the inline pool factory. The Pool above only runs on PGlite.
  const config = jest.replaceProperty(process, 'env', { ...process.env, DATABASE_URL_ADMIN: 'pglite-test-double' })
  f = await attendanceFixture()
  const {pg,a} = f
  try {
    const password = 'test-only-company'
    await pg.query('update accounts set password_hash=$1 where id=$2',[await bcrypt.hash(password,4),a.member.accountId])
    await pg.query('update account_tenants set is_owner=true where tenant_id=$1 and account_id=$2',[a.tenantId,a.member.accountId])
    await verifyDeletion(f,async () => (await DELETE(new NextRequest('https://example.test/api/account/companies',
      {method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({tenantId:a.tenantId,password})}))).ok, rollback)
  } finally { config.restore(); await pg.close() }
},120000)
