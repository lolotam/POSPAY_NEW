/** @jest-environment node */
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

// Settlement runs independent scenarios on fresh clones of one migrated database.
let templateName:string|undefined
function localhostUrl(){
  const url=new URL(testPgUrl!)
  if (!['localhost','127.0.0.1','[::1]'].includes(url.hostname) || url.search) throw new Error('Local disposable PostgreSQL required')
  return url
}

export function migratedTemplate(){
  let admin:Pool|undefined
  beforeAll(async()=>{
    const url=localhostUrl()
    admin=new Pool({connectionString:url.toString()})
    const name='qa_offline_'+randomUUID().replaceAll('-','')
    await admin.query('CREATE DATABASE "' + name + '" TEMPLATE template0')
    templateName=name
    url.pathname='/'+name
    const target=new Pool({connectionString:url.toString(),max:1})
    try{await applyMigrations(target)}finally{await target.end()}
  },120_000)
  afterAll(async()=>{
    try{
      if(templateName)await admin?.query('DROP DATABASE "' + templateName + '"')
    }finally{
      templateName=undefined
      await admin?.end()
    }
  },120_000)
}

export function postgresRace(){
  let afterLock:((sql:string,pid:number,client:import("pg").PoolClient)=>Promise<void>)|undefined
  let adminPool: Pool
  let databaseName: string | undefined

  async function setup(){
    const url = localhostUrl()
    adminPool = new Pool({ connectionString: url.toString() })
    const name = 'qa_commands_' + randomUUID().replaceAll('-', '')
    await adminPool.query('CREATE DATABASE "' + name + '" TEMPLATE "' + (templateName ?? 'template0') + '"')
    databaseName = name

    url.pathname = '/' + name
    mockPool = new Pool({ connectionString: url.toString(), max: 2, statement_timeout: 20_000 })
    if(!templateName)await applyMigrations(mockPool)
    process.env.DATABASE_APP_ROLE='app_user'
    process.env.NEXT_PUBLIC_BASE_DOMAIN='test'
    configurePostgresFixture(mockPool,async()=>{
      const client=await mockPool.connect()
      const {rows}=await client.query<{pid:number}>('select pg_backend_pid() pid')
      return {
        release:()=>client.release(),
        async query(query:string|QueryConfig,values?:unknown[]){
          const result=await client.query(query,values)
          if(afterLock)await afterLock(typeof query==='string'?query:query.text,rows[0].pid,client)
          return result
        }
      }
    })
    const seeded=await seedRestaurantFixture(mockPool)
    login(seeded.cashier,seeded.a.tenantId)
    fixture=await commandsFor({...seeded,pg:mockPool})
  }

  async function teardown(){
    try {
      // getDb caches the shared Drizzle instance across describe blocks.
      const {closeAllPools}=await import('@/lib/db')
      await closeAllPools()
      await mockPool?.end()
      if (databaseName) await adminPool.query('DROP DATABASE "' + databaseName + '"')
    } finally {
      await adminPool?.end()
    }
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

  async function race(lock:RegExp,first:()=>Promise<Response>,second:()=>Promise<Response>,proof:{verify:()=>Promise<void>,waiting?:RegExp}){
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
  return {setup,teardown,race,togetherAtReservation}
}
