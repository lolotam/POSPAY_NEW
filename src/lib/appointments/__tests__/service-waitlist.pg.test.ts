/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from '@/lib/db/schema'
import { joinWaitlist, matchWaitlist, promoteWaitlist, waitlistPromoteSchema } from '../waitlist'
import { seedBookingShift } from '../booking/test-support/fixtures'
import { createBooking } from '../booking/create'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import { seedDepositCompany } from '../test-support/service-deposit'
import { observeDepositAdvisoryWait, validateDepositPgTarget, withDepositPgDatabase } from '../test-support/service-deposit-postgres'
jest.mock('server-only', () => ({}), { virtual: true })
jest.mock('@/lib/auth', () => ({}))
const target = validateDepositPgTarget(process.env.TEST_PG_URL)
const run = target === undefined ? describe.skip : describe
run('waitlist writers', () => {
  it.each([false,true])('serializes promotion against another %s booking writer', async ordinary => {
    await withDepositPgDatabase(target!, async pool => {
      const a=await seedDepositCompany(pool.query.bind(pool),{country:'KW',currency:'KWD',autoPost:false})
      const day=new Date(Date.now()+30*86400000).toISOString().slice(0,10)
      await seedBookingShift(pool.query.bind(pool),a,{day})
      const [left,right,observer]=await Promise.all([pool.connect(),pool.connect(),pool.connect()])
      const session={user:{id:a.actor,tenantId:a.tenantId}}
      try {
        for(const client of [left,right]){
          await client.query('BEGIN')
          await client.query("SELECT set_config('app.tenant_id', $1, true),set_config('app.branch_ids','*',true)",[a.tenantId])
        }
        const response=await joinWaitlist(drizzle(left,{schema}),session,COMPANY_SCOPE,randomUUID(),{branchId:a.east,itemId:a.item,preferredDate:day,customerId:a.customer})
        const {id}=await response.json()
        const match=await matchWaitlist(drizzle(left,{schema}),session,COMPANY_SCOPE,{branchId:a.east,preferredDate:day,staffUserId:a.staff,
          scheduledDate:day,scheduledTime:'09:00',availableMinutes:40})
        const {rows}=await match.json()
        const input=waitlistPromoteSchema.parse({version:1,confirmed:true,booking:rows[0].booking})
        await left.query('COMMIT')
        await left.query('BEGIN')
        await left.query("SELECT set_config('app.tenant_id', $1, true),set_config('app.branch_ids','*',true)",[a.tenantId])
        const winner=ordinary ? await createBooking(drizzle(left,{schema}),session,COMPANY_SCOPE,randomUUID(),input.booking)
          : await promoteWaitlist(drizzle(left,{schema}),session,COMPANY_SCOPE,id,randomUUID(),input)
        expect(winner.status).toBe(201)
        await observeDepositAdvisoryWait(left,right,observer,async()=>{
          await expect(promoteWaitlist(drizzle(right,{schema}),session,COMPANY_SCOPE,id,randomUUID(),input))
            .rejects.toMatchObject({response:expect.objectContaining({status:409})})
        },()=>left.query('COMMIT'))
        await right.query('ROLLBACK')
        expect((await observer.query('SELECT state FROM service_waitlist_entries WHERE id=$1',[id])).rows)
          .toEqual([{state:ordinary?'waiting':'booked'}])
        expect((await observer.query('SELECT count(*)::int AS count FROM service_appointments WHERE tenant_id=$1 AND scheduled_date=$2',[a.tenantId,day])).rows)
          .toEqual([{count:1}])
      }finally{await Promise.all([left,right,observer].map(c=>c.query('ROLLBACK').finally(()=>c.release())))}
    })
  },120_000)
  it('serializes duplicate joins and retains one active request', async () => {
    await withDepositPgDatabase(target!, async pool => {
      const a = await seedDepositCompany(pool.query.bind(pool), { country: 'KW', currency: 'KWD', autoPost: false })
      const [left, right, observer] = await Promise.all([pool.connect(), pool.connect(), pool.connect()])
      try {
        for (const client of [left,right]) {
          await client.query('BEGIN')
          await client.query("SELECT set_config('app.tenant_id', $1, true),set_config('app.branch_ids','*',true)",[a.tenantId])
        }
        const session = { user: { id: a.actor, tenantId: a.tenantId } }
        // The seeded tenant uses UTC and joins must be inside its two-year booking window.
        const { rows: [date] } = await left.query<{ day: string }>(
          "SELECT to_char((clock_timestamp() AT TIME ZONE 'UTC') + interval '30 days', 'YYYY-MM-DD') AS day")
        const input = { branchId: a.east, itemId: a.item, preferredDate: date.day, customerId: a.customer }
        expect((await joinWaitlist(drizzle(left,{schema}),session,COMPANY_SCOPE,randomUUID(),input)).status).toBe(201)
        await observeDepositAdvisoryWait(left,right,observer,async () => {
          expect((await joinWaitlist(drizzle(right,{schema}),session,COMPANY_SCOPE,randomUUID(),input)).status).toBe(200)
        },() => left.query('COMMIT'))
        await right.query('COMMIT')
        expect((await observer.query('SELECT count(*)::int AS count FROM service_waitlist_entries WHERE tenant_id=$1',[a.tenantId])).rows).toEqual([{count:1}])
      } finally { await Promise.all([left,right,observer].map(c=>c.query('ROLLBACK').finally(()=>c.release()))) }
    })
  },120_000)
})
