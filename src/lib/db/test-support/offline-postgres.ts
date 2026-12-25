/** @jest-environment node */
import {localhostUrl,withOfflineBootstrap} from './offline-bootstrap'
import {randomUUID} from 'node:crypto'
import path from 'node:path'
import {readMigrationFiles} from 'drizzle-orm/migrator'
import {Pool,type QueryConfig} from 'pg'
import {commandsFor} from '@/lib/db/test-support/offline-commands'
import {configurePostgresFixture,login} from '@/lib/db/test-support/offline-fixture'
import {seedRestaurantFixture} from '@/lib/db/test-support/restaurant-fixture'
export let fixture:Awaited<ReturnType<typeof commandsFor>>
export let mockPool:Pool
const testPgUrl = process.env.DATABASE_URL_TEST
export const describeIf = testPgUrl ? describe : describe.skip

async function applyMigrations(pool: Pool) {
  const migrations = readMigrationFiles({ migrationsFolder: path.join(process.cwd(), 'drizzle') })
  // Apply the journaled SQL as written. Breakpoints allow enum changes to
  // commit before later statements use the new values.
  for (const migration of migrations) {
    for (const statement of migration.sql) {
      if (!statement.trim()) continue
      try {
        await pool.query(statement)
      } catch (error) {
        throw new Error('Migration replay failed at ' + migration.folderMillis + ': ' + String(error), {
          cause: error,
        })
      }
    }
  }
}

// Probe with the second connection before starting the follower. NO KEY UPDATE
// conflicts with FOR UPDATE but not an incidental FK key-share lock.
export async function expectLocked(table:'pos_opening_entries'|'restaurant_orders'|'pos_offline_devices'|'pos_offline_reviews',tenantId:string,id:string){
  await expect(mockPool.query(`select id from ${table} where tenant_id=$1 and id=$2 for no key update nowait`,[tenantId,id]))
    .rejects.toMatchObject({code:'55P03'})
}

export function postgresRace(){
  let afterLock:((sql:string,pid:number,client:import("pg").PoolClient)=>Promise<void>)|undefined
  let negative:{pattern:RegExp,probe:()=>Promise<void>}|undefined
  // Remove one matching row lock on the production statement only. A second
  // connection must now be able to take the exact same lock with NOWAIT.
  async function withoutLock(pattern:RegExp,run:()=>Promise<Response>,probe:()=>Promise<void>){
    negative={pattern,probe}
    try{
      const response=await run()
      expect(negative).toBeUndefined()
      return response
    }finally{negative=undefined}
  }
  let caseNumber=0
  let unsafeReporter:number|undefined
  let adminPool: Pool
  let databaseName: string | undefined

  let casePool:Pool|undefined
  async function createDatabase(){
    const url = localhostUrl(testPgUrl!)
    adminPool = new Pool({ connectionString: url.toString(), max: 1, connectionTimeoutMillis: 3000 })
    await withOfflineBootstrap(adminPool, async admin => {
      const name = 'qa_commands_' + randomUUID().replaceAll('-', '')
      await admin.query('CREATE DATABASE "' + name + '" TEMPLATE template0')
      databaseName = name
      url.pathname = '/' + name
      // Only the disposable DDL session avoids a disk flush per breakpoint.
      // The two competing application connections retain server defaults.
      const ddl=new Pool({connectionString:url.toString(),max:1,options:'-c synchronous_commit=off'})
      try { await applyMigrations(ddl) } finally { await ddl.end() }
    })
  }

  async function seedCase(){
    if(!databaseName)throw new Error('Missing disposable database')
    const url=localhostUrl(testPgUrl!)
    url.pathname='/'+databaseName
    const suffix='-'+randomUUID().replaceAll('-','')
    const pool=new Pool({ connectionString:url.toString(), max:2, statement_timeout:20_000 })
    casePool=mockPool=pool
    process.env.DATABASE_APP_ROLE='app_user'
    process.env.NEXT_PUBLIC_BASE_DOMAIN='test'
    // Every independent restaurant represents a distinct client. Keep the
    // real challenge quota and use a stable documentation address per case.
    const clientIp='192.0.2.'+(++caseNumber)
    process.env.TRUSTED_PROXY_HOPS='1'
    configurePostgresFixture(pool,async()=>{
      const client=await pool.connect()
      const {rows}=await client.query<{pid:number}>('select pg_backend_pid() pid')
      return {
        release:()=>client.release(),
        async query(query:string|QueryConfig,values?:unknown[]){
          // Negative control only. Restore the old locking join on the actual
          // recheck with its original parameters, connection and RLS context.
          const text=typeof query==='string'?query:query.text
          if(unsafeReporter===rows[0].pid && /from "pos_offline_actions" inner join "pos_offline_reviews"[\s\S]*terminal_match_state/i.test(text)){
            unsafeReporter=undefined
            query=typeof query==='string'?text+' for update':{...query,text:text+' for update'}
          }
          if(negative?.pattern.test(text)){
            const {probe}=negative
            negative=undefined
            const unlocked=text.replace(/ for (no key )?update$/i,'')
            expect(unlocked).not.toEqual(text)
            const result=await client.query(typeof query==='string'?unlocked:{...query,text:unlocked},values)
            await probe()
            return result
          }
          const result=await client.query(query,values)
          if(afterLock)await afterLock(typeof query==='string'?query:query.text,rows[0].pid,client)
          return result
        }
      }
    },suffix,clientIp)
    const seeded=await seedRestaurantFixture(pool,suffix)
    const b2=await seeded.b.branch('B2',false)
    login(seeded.cashier,seeded.a.tenantId)
    fixture=await commandsFor({...seeded,b2,pg:mockPool})
    const quota=await pool.query("select attempts from rate_limit_attempts where category='offline-challenge' and key=$1",[clientIp])
    expect(quota.rows).toEqual([{attempts:2}])
  }

  async function endCase(){
    afterLock=undefined
    const pool=casePool
    casePool=undefined
    if(!pool)return
    try {
      const {closeAllPools}=await import('@/lib/db')
      await closeAllPools()
    } finally { await pool.end() }
  }

  async function teardown(){
    try {
      await endCase()
    } finally {
      try {
        if(databaseName)await adminPool.query('DROP DATABASE "' + databaseName + '"')
      } finally {
        databaseName=undefined
        await adminPool?.end()
      }
    }
  }

  async function setup(){
    await createDatabase()
    await seedCase()
  }

  async function waitForBlockedBackend(blocker: number, waiting?:RegExp) {
    const deadline = Date.now() + 5_000
    while (Date.now() < deadline) {
      const { rows } = await adminPool.query<{ statement: string }>(
        'SELECT query as statement FROM pg_stat_activity WHERE datname = $1 AND $2 = ANY(pg_blocking_pids(pid))',
        [databaseName, blocker],
      )
      if (rows.some(row=>!waiting||waiting.test(row.statement))) return
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    throw new Error('The second route never waited for ' + blocker)
  }

  // Pause the report after its first candidate read. A new bill is committed,
  // then the recovery route holds its review while the report rechecks scope.
  // Without the recheck the join locks the action and waits on this review.
  async function reportDuringRecovery(report:()=>Promise<Response>,register:()=>Promise<()=>Promise<Response>>,unsafeJoin:boolean){
    const discovered=Promise.withResolvers<void>()
    const continueReport=Promise.withResolvers<void>()
    const holdingReview=Promise.withResolvers<number>()
    const continueRecovery=Promise.withResolvers<void>()
    let reporter=0
    afterLock=async(text,pid)=>{
      if(!/from "pos_offline_actions"[\s\S]*terminal_match_state/i.test(text))return
      afterLock=undefined
      reporter=pid
      discovered.resolve()
      await continueReport.promise
    }
    const reporting=report()
    let recovering:Promise<Response>|undefined
    try{
      await Promise.race([discovered.promise,reporting.then(()=>{throw Error('Report skipped discovery')})])
      const recover=await register()
      afterLock=async(text,pid)=>{
        if(!/from "pos_offline_reviews"[\s\S]*for update/i.test(text))return
        afterLock=undefined
        holdingReview.resolve(pid)
        await continueRecovery.promise
      }
      recovering=recover()
      const reviewer=await Promise.race([holdingReview.promise,recovering.then(()=>{throw Error('Recovery missed review lock')})])
      expect(reviewer).not.toBe(reporter)
      if(unsafeJoin)unsafeReporter=reporter
      continueReport.resolve()
      const done=reporting.then(()=>true)
      let blocked=false
      const deadline=Date.now()+5000
      while(!await Promise.race([done,new Promise<false>(resolve=>setTimeout(()=>resolve(false),20))])){
        const {rows}=await adminPool.query('select $1::int=any(pg_blocking_pids($2)) as waiting',[reviewer,reporter])
        if(rows[0].waiting){blocked=true;break}
        if(Date.now()>deadline)throw Error('Report did not finish its candidate recheck')
      }
      // In the negative control this closes the action/review deadlock cycle.
      continueRecovery.resolve()
      const replies=await Promise.all([reporting,recovering])
      expect(blocked).toBe(false)
      return replies
    }finally{
      unsafeReporter=undefined
      afterLock=undefined
      continueReport.resolve()
      continueRecovery.resolve()
      await Promise.allSettled([reporting,recovering])
    }
  }

  async function race(lock:RegExp,first:()=>Promise<Response>,second:()=>Promise<Response>,proof:{verify:()=>Promise<void>,waiting?:RegExp,observeFollower?:(text:string,pid:number)=>void}){
    let entered!:(pid:number)=>void,release!:()=>void
    const held=new Promise<number>(resolve=>{entered=resolve})
    const gate=new Promise<void>(resolve=>{release=resolve})
    afterLock=async(text,pid)=>{
      if(!lock.test(text))return
      afterLock=undefined
      entered(pid)
      await gate
    }
    const leader=first()
    let follower:Promise<Response>|undefined
    try{
      const blocker=await Promise.race([held,leader.then(async res=>{throw Error('Winner missed lock '+res.status)})])
      await proof.verify()
      const observe=proof.observeFollower
      if(observe)afterLock=async(text,pid)=>{if(pid!==blocker)observe(text,pid)}
      follower=second()
      // Observe early failures and always drain both route promises before teardown.
      const both=Promise.all([leader,follower])
      void both.catch(()=>{})
      try{await waitForBlockedBackend(blocker,proof.waiting)}finally{release()}
      return await both
    }finally{
      release()
      afterLock=undefined
      await Promise.allSettled([leader,follower])
    }
  }


  // Hold each connection immediately after its INSERT, with both FK checks
  // complete in immediate mode, before either request can try to lock the shared opening.
  async function togetherAtReservation(immediate:boolean,first:()=>Promise<Response>,second:()=>Promise<Response>){
    const pids=new Set<number>()
    let release!:()=>void
    const gate=new Promise<void>(resolve=>{release=resolve})
    let timedOut=false
    const timer=setTimeout(()=>{timedOut=true;release()},10000)
    afterLock=async(text,pid,client)=>{
      if(!/insert into "pos_offline_actions"/i.test(text))return
      // 0169 defers the opening FK. Exercise both the default and an early check.
      if(immediate)await client.query('SET CONSTRAINTS pos_offline_actions_opening_fk IMMEDIATE')
      pids.add(pid)
      if(pids.size===2)release()
      await gate
    }
    try{
      const results=await Promise.allSettled([first(),second()])
      for(const result of results)if(result.status==='rejected')throw result.reason
      expect(timedOut).toBe(false)
      expect(pids.size).toBe(2)
      return results.map(result=>result.status==='fulfilled'?result.value.status:undefined)
    }finally{
      clearTimeout(timer)
      afterLock=undefined
    }
  }
  return {setup,teardown,race,withoutLock,reportDuringRecovery,togetherAtReservation,createDatabase,seedCase,endCase}
}

// One clean database per Jest file, never reused across invocations. Each
// scenario has distinct tenant IDs, host names, installations and sessions.
export function isolatedPostgresRaces(){
  const {createDatabase,seedCase,endCase,teardown,race,withoutLock,reportDuringRecovery,togetherAtReservation}=postgresRace()
  if(testPgUrl){
    beforeAll(createDatabase,300_000)
    beforeEach(seedCase,120_000)
    afterEach(endCase,120_000)
    afterAll(teardown,120_000)
  }
  return {race,withoutLock,reportDuringRecovery,togetherAtReservation}
}
