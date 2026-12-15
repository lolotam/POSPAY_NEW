/** @jest-environment node */
import {randomUUID} from 'node:crypto'
import {submit} from '@/lib/db/test-support/offline-commands'
import {login,prove,call} from '@/lib/db/test-support/offline-fixture'
import {expectLocked,mockPool,fixture,postgresRace,describeIf} from '@/lib/db/test-support/offline-postgres'
import {boundary} from '../offline/sync'
import {canonical} from '../offline/queue'
import {POST as sync} from '@/app/api/pos/offline/sync/route'
import {POST as resolve} from '@/app/api/pos/offline/reviews/[reviewId]/resolve/route'
import {POST as reject} from '@/app/api/pos/offline/reviews/[reviewId]/reject/route'
describeIf('Restaurant operations serialize (PostgreSQL)',()=>{
  const {setup,teardown,race}=postgresRace()
  beforeAll(setup,120_000)
  afterAll(teardown,120_000)
  it.each([true,false])('serializes direct and sync replay, direct first = %s',async directFirst=>{
    const f=fixture
    login(f.cashier,f.a.tenantId)
    const cmd=f.make(directFirst?1:2)
    const header=boundary([cmd])
    const digest=f.hash(canonical(header))
    const body={formatVersion:1,chains:[{...header,digest,signature:f.proof(digest)}],actions:[cmd],
      deviceId:f.deviceId,currentGrantId:f.grantId,...await prove(f.key,{deviceId:f.deviceId,purpose:'sync'})}
    const directCall=()=>submit(cmd)
    const syncCall=()=>call(sync,body)
    const [winner,loser]=await race(/from "pos_offline_devices"[\s\S]*for (?:no key )?update/i,
      directFirst?directCall:syncCall,directFirst?syncCall:directCall,{
        verify:()=>expectLocked('pos_offline_devices',f.a.tenantId,f.deviceId)
      })
    expect([winner.status,loser.status]).toEqual([200,200])
    // Ignore the committed winner's body, then recover after short-lived cache cleanup.
    await mockPool.query('delete from idempotency_keys where tenant_id=$1',[f.a.tenantId])
    const restored=await (await directCall()).json()
    const recovered=await loser.json()
    expect(directFirst?recovered.results[0].restaurantOrderId:recovered.id).toBe(restored.id)
    const saved=await mockPool.query('select id from restaurant_orders where tenant_id=$1 and client_order_id=$2',[f.a.tenantId,cmd.clientOrderId])
    expect(saved.rows).toEqual([{id:restored.id}])
    expect((await mockPool.query('select state from pos_offline_actions where tenant_id=$1 and id=$2',[f.a.tenantId,cmd.actionId])).rows).toEqual([{state:'confirmed'}])
  },60000)

  it('locks the original review revision across two manager decisions',async()=>{
    const f=fixture
    login(f.cashier,f.a.tenantId)
    const cmd=f.make(3,{operation:'line.remove',restaurantOrderId:f.a1.order.id,clientOrderId:f.a1.order.id,
      baseVersion:new Date(0).toISOString(),body:{id:f.a1.line.id}})
    expect((await submit(cmd)).status).toBe(409)
    const [review]=(await mockPool.query('select id from pos_offline_reviews where tenant_id=$1 and action_id=$2',[f.a.tenantId,cmd.actionId])).rows
    const decide=(manager:string)=>{
      login(manager,f.a.tenantId,'manager')
      return call(reject,{decisionId:randomUUID(),expectedReviewVersion:'1',reason:'Incorrect bill'},{reviewId:review.id})
    }
    const replies=await race(/from "pos_offline_reviews"[\s\S]*for update/i,()=>decide(f.colleague),()=>decide(f.waiter),{
       verify:()=>expectLocked('pos_offline_reviews',f.a.tenantId,review.id)
     })
    expect(replies.map(r=>r.status)).toEqual([200,409])
    expect((await mockPool.query('select actor_user_id from pos_offline_action_events where tenant_id=$1 and review_id=$2 and decision_id is not null',[f.a.tenantId,review.id])).rows).toEqual([{actor_user_id:f.colleague}])
  },60000)

  it('F1 accepts a held create while the original register submits another bill',async()=>{
    const f=fixture
    const {tenantId,openingId}=f.scope
    login(f.cashier,tenantId)
    const held=f.make(10),next=f.make(11)
    const active=(flag:boolean)=>mockPool.query('update items set is_active=$3 where tenant_id=$1 and id=$2',[tenantId,f.line.itemId,flag])
    await active(false)
    expect((await submit(held)).status).toBe(409)
    await active(true)
    const [review]=(await mockPool.query('select id from pos_offline_reviews where tenant_id=$1 and action_id=$2',[tenantId,held.actionId])).rows
    login(f.colleague,tenantId,'manager')
    const approve=()=>call(resolve,{decision:'accept_valid_action',decisionId:randomUUID(),expectedReviewVersion:'1',reason:'Restored item'},{reviewId:review.id})
    const follower=()=>{
      login(f.cashier,tenantId)
      return submit(next)
    }
    const replies=await race(/from "pos_opening_entries"[\s\S]*for no key update/i,approve,follower,{
      verify:()=>expectLocked('pos_opening_entries',tenantId,openingId),
      waiting:/pos_opening_entries/i
    })
    expect(replies.map(r=>r.status)).toEqual([200,200])
    const ids=[held.actionId,next.actionId]
    expect((await mockPool.query("select id from pos_offline_actions where tenant_id=$1 and id=any($2::uuid[]) and state='confirmed'",[tenantId,ids])).rowCount).toBe(2)
    expect((await mockPool.query("select id from pos_offline_reviews where tenant_id=$1 and action_id=any($2::uuid[]) and reason_code='Shift closed'",[tenantId,ids])).rowCount).toBe(0)
  },60000)
})
