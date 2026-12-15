/** @jest-environment node */
import type { PGlite } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'
import { seedRestaurantFixture } from '@/lib/db/test-support/restaurant-fixture'
import { authWithCompany } from '@/lib/auth'

let pg: PGlite
jest.mock('@/lib/db/pool', () => {
  function pool() {
    const clients = pgliteAsPool(pg)
    return {
      ...clients,
      query: async (q: string, v?: unknown[]) => (await clients.connect()).query(q, v),
    }
  }
  return { getSharedPool: pool, getTenantPool: pool, closeSharedPool: jest.fn() }
})
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))
import { GET, PUT } from '../pos/offline/settings/route'

process.env.NEXT_PUBLIC_BASE_DOMAIN='test'
let host='kitchen-a.test'
const endpoint='https://kitchen-a.test/api/pos/offline/settings'
const body={currency:'KWD',expectedRevision:'0',idleMinutes:7,reason:'Register policy'}
function put(changes={},key=crypto.randomUUID(),origin='https://'+host){
  return PUT(new NextRequest(endpoint,{method:'PUT',headers:{
    host,origin,'Content-Type':'application/json','Idempotency-Key':key,
  },body:JSON.stringify({...body,...changes})}))
}

it('isolates revisions, idle permissions, retry and audit from other settings and companies',async()=>{
  pg=await createMigratedPglite()
  const role=process.env.DATABASE_APP_ROLE
  try{
    process.env.DATABASE_APP_ROLE='app_user'
    const f=await seedRestaurantFixture(pg)
    await f.b.branch('B2',false)
    const login=(id:string,tenantId=f.a.tenantId,role='owner')=>{
      jest.mocked(authWithCompany).mockResolvedValue({user:{id,tenantId,role,tenantSlug:'kitchen-a'}} as NonNullable<Awaited<ReturnType<typeof authWithCompany>>>)
    }
    await pg.query("insert into settings(tenant_id,key,value) values ($1,'ordinary','keep'),($2,'pos_offline_idle_minutes','11')",[f.a.tenantId,f.b.tenantId])
    login(f.cashier)
    expect(await (await GET(new Request(endpoint,{headers:{host}}))).json()).toMatchObject({idleMinutes:5,revision:'0'})
    expect((await put({},crypto.randomUUID(),'https://different.test')).status).toBe(403)
    for(const change of [{idleMinutes:0},{idleMinutes:2.5},{reason:'  '},{credit:{deviceCap:'1.000'}}]){
      expect((await put(change)).status).toBeGreaterThanOrEqual(400)
    }
    login(f.waiter,f.a.tenantId,'manager')
    expect((await put()).status).toBe(403)
    login(f.cashier,f.a.tenantId,'cashier')
    expect((await put()).status).toBe(403)
    login(f.cashier)
    const key=crypto.randomUUID()
    const response=await put({},key)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const result=await response.json()
    expect(result).toMatchObject({idleMinutes:7,revision:'1'})
    expect(await (await put({},key)).json()).toEqual(result)
    expect((await put({idleMinutes:8},key)).status).toBe(422)
    expect((await put()).status).toBe(409)
    expect((await pg.query("select metadata from activity_logs where tenant_id=$1 and entity_type='pos_offline_settings'",[f.a.tenantId])).rows)
      .toEqual([{metadata:expect.objectContaining({previous:5,next:7,reason:body.reason})}])
    expect((await pg.query("select value from settings where tenant_id=$1 and key='ordinary'",[f.a.tenantId])).rows).toEqual([{value:'keep'}])
    const read=async()=> (await GET(new Request(endpoint,{headers:{host}}))).json()
    for(const currency of ['KWD','BHD','OMR','SAR','AED','QAR']){
      await pg.query('update tenants set currency=$2 where id=$1',[f.a.tenantId,currency])
      const three=['KWD','BHD','OMR'].includes(currency)
      expect((await read()).credit).toEqual({customerCap:three?'10.000':'100.00',deviceCap:three?'50.000':'500.00',source:'currency_default'})
    }
    const credit={customerCap:'0.00',deviceCap:'10.01'}
    const caps={currency:'QAR',expectedRevision:'1',idleMinutes:undefined,credit}
    login(f.cashier,f.a.tenantId,'system_manager')
    expect(await read()).not.toHaveProperty('credit')
    expect((await put(caps)).status).toBe(403)
    login(f.waiter,f.a.tenantId,'manager')
    expect((await put(caps)).status).toBe(403)
    login(f.cashier,f.a.tenantId,'manager')
    expect(await read()).not.toHaveProperty('idleMinutes')
    expect((await put({...caps,idleMinutes:8})).status).toBe(403)
    for(const customerCap of ['-0.01','0.001','1e2',1,'NaN']){
      expect((await put({...caps,credit:{...credit,customerCap}})).status).toBeGreaterThanOrEqual(400)
    }
    expect((await put({...caps,currency:'KWD',credit:{customerCap:'0.000',deviceCap:'1.000'}})).status).toBe(409)
    const retry=crypto.randomUUID()
    expect((await put(caps,retry)).status).toBe(200)
    expect((await put(caps,retry)).status).toBe(200)
    expect((await put(caps)).status).toBe(409)
    expect(await read()).toMatchObject({revision:'2',credit})
    expect((await pg.query("select metadata from activity_logs where tenant_id=$1 and entity_type='pos_offline_settings' and metadata->>'revision'='2'",[f.a.tenantId])).rows)
      .toEqual([{metadata:expect.objectContaining({previous:expect.objectContaining({customerCap:'100.00',deviceCap:'500.00'}),next:credit})}])
    host='kitchen-b.test'
    login(f.foreign,f.b.tenantId)
    expect(await (await GET(new Request(endpoint,{headers:{host}}))).json()).toMatchObject({idleMinutes:11,revision:'0'})
    await pg.query('update users set is_active=false where tenant_id=$1 and id=$2',[f.b.tenantId,f.foreign])
    expect((await put()).status).toBe(403)
  }finally{
    if(role===undefined) delete process.env.DATABASE_APP_ROLE
    else process.env.DATABASE_APP_ROLE=role
    await pg.close()
  }
},120000)
