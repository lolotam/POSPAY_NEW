/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { fixture,login,request,result } from '../test-support/routes'
import { failWrite } from '../test-support/attendance-controls'
import * as policy from '@/app/api/attendance/policy/route'
import * as grants from '@/app/api/attendance/past-grants/route'

test('strict versioned company policy, owner range, manager grace, replay and audit', async () => {
  const {pg,a} = fixture
  login(a,a.manager)
  await result(await policy.GET(request('GET')),403)
  login(a,await a.person('manager','company'))
  const save = (body:unknown,key:string=randomUUID())=>policy.PUT(request('PUT',body,key))
  await result(await save({lookbackDays:0,expectedVersion:0}),403)
  for (const body of [{graceMinutes:-1},{graceMinutes:0.1},{graceMinutes:'0'},{graceMinutes:0,lookbackDays:0},{tenantId:a.tenantId}]) {
    await result(await save({...body,expectedVersion:0}),400)
  }
  const key = randomUUID(), body = {expectedVersion:0,graceMinutes:0}
  await result(await policy.PUT(request('PUT',body)),400)
  expect(await result(await save(body,key))).toMatchObject({version:1})
  const replay = await save(body,key)
  expect(replay.headers.get('Idempotent-Replay')).toBe('true')
  await result(replay)
  await result(await save({...body,graceMinutes:1},key),422)
  await result(await save(body),409)
  expect(await result(await save({...body,expectedVersion:1}))).toMatchObject({version:1})
  login(a,a.owner)
  await result(await save({expectedVersion:1,lookbackDays:0}))
  expect(await result(await policy.GET(request('GET')))).toMatchObject({version:2,graceMinutes:0,lookbackDays:0,owner:true})
  expect((await pg.query("select id from activity_logs where tenant_id=$1 and entity_type='attendance_policy'",[a.tenantId])).rows).toHaveLength(2)
})

test('owner direct grant, role precedence, revocation and hidden subjects', async () => {
  const {pg,a,b} = fixture
  const body = {userId:a.employee,enabled:true,expectedVersion:0}
  const save = (input:typeof body,key:string=randomUUID())=>grants.PUT(request('PUT',input,key))
  const read = async ()=>result(await grants.GET(request('GET',undefined,undefined,'?userId='+a.employee)))
  login(a,await a.person('manager','company'))
  await result(await save(body),403)
  login(a,a.owner)
  for (const userId of [b.employee,a.revoked.id,a.inactive]) await result(await save({...body,userId}),404)
  const key = randomUUID()
  await result(await save(body,key))
  expect(await read()).toMatchObject({enabled:true,effective:true,roleGranted:false,version:1})
  await pg.query("insert into role_permission_overrides(tenant_id,role,permission_key,is_granted) values ($1,'cashier','correctPastAttendance',false)",[a.tenantId])
  expect(await read()).toMatchObject({enabled:true,effective:false})
  await pg.query("update role_permission_overrides set is_granted=true where tenant_id=$1 and permission_key='correctPastAttendance'",[a.tenantId])
  expect(await read()).toMatchObject({enabled:true,roleGranted:true,effective:true})
  await result(await save({...body,enabled:false,expectedVersion:1}))
  expect(await read()).toMatchObject({enabled:false,effective:true})
  await pg.query('update users set is_active=false where tenant_id=$1 and id=$2',[a.tenantId,a.employee])
  await result(await save(body,key),404)
})

test.each(['activity_logs','idempotency_keys'] as const)('rollback on failed %s',async table=>{
  const {pg,b} = fixture
  login(b,b.owner)
  await failWrite(pg,table,table==='activity_logs'?'INSERT':'UPDATE')
  try {
    await result(await policy.PUT(request('PUT',{graceMinutes:3,expectedVersion:0},randomUUID())),503)
    for (const name of ['attendance_policies','activity_logs','idempotency_keys']) {
      expect((await pg.query('select * from '+name+' where tenant_id=$1',[b.tenantId])).rows).toEqual([])
    }
  } finally { await pg.exec('drop trigger fail_control on '+table) }
})

test('owner selector excludes revoked/ambiguous accounts and HR closure denies even the owner',async()=>{
  const {pg,b} = fixture
  const duplicate = await b.linked()
  await b.person('cashier','company',undefined,false,duplicate.accountId)
  login(b,b.owner)
  const data = await result(await policy.GET(request('GET')))
  const ids = data.people.map((person:{id:string})=>person.id)
  expect(ids).toContain(b.member.id)
  expect(ids).not.toContain(duplicate.id)
  expect(ids).not.toContain(b.revoked.id)
  await pg.query("insert into module_access(tenant_id,role,module_key,is_enabled) values ($1,'owner','hr',false)",[b.tenantId])
  await result(await policy.GET(request('GET')),403)
  await result(await grants.PUT(request('PUT',{userId:b.employee,enabled:true,expectedVersion:0},randomUUID())),403)
})
