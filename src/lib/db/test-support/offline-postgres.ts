/** @jest-environment node */
import {randomUUID} from 'node:crypto'
import path from 'node:path'
import {Pool,type QueryConfig} from 'pg'
import {commandsFor} from '@/lib/db/test-support/offline-commands'
import {usePostgres,login} from '@/lib/db/test-support/offline-fixture'
import {seedRestaurantFixture} from '@/lib/db/test-support/restaurant-fixture'
export let fixture:Awaited<ReturnType<typeof commandsFor>>
let afterLock:((sql:string,pid:number)=>Promise<void>)|undefined
import {readMigrationFiles} from 'drizzle-orm/migrator'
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

export function postgresRace(){
  let adminPool: Pool
  let databaseName: string | undefined

  beforeAll(async () => {
    const url = new URL(testPgUrl!)
    if (!['localhost','127.0.0.1','[::1]'].includes(url.hostname) || url.search) throw new Error('Local disposable PostgreSQL required')
    adminPool = new Pool({ connectionString: url.toString() })
    const name = 'qa_commands_' + randomUUID().replaceAll('-', '')
    await adminPool.query('CREATE DATABASE "' + name + '" TEMPLATE template0')
    databaseName = name

    url.pathname = '/' + name
    mockPool = new Pool({ connectionString: url.toString(), max: 2, statement_timeout: 20_000 })
    await applyMigrations(mockPool)
    process.env.DATABASE_APP_ROLE='app_user'
    process.env.NEXT_PUBLIC_BASE_DOMAIN='test'
    usePostgres(mockPool,async()=>{
      const client=await mockPool.connect()
      const {rows}=await client.query<{pid:number}>('select pg_backend_pid() pid')
      return {
        release:()=>client.release(),
        async query(query:string|QueryConfig,values?:unknown[]){
          const result=await client.query(query,values)
          if(afterLock)await afterLock(typeof query==='string'?query:query.text,rows[0].pid)
          return result
        }
      }
    })
    const seeded=await seedRestaurantFixture(mockPool)
    login(seeded.cashier,seeded.a.tenantId)
    fixture=await commandsFor({...seeded,pg:mockPool})
  }, 120_000)

  afterAll(async () => {
    try {
      await mockPool?.end()
      if (databaseName) await adminPool.query('DROP DATABASE "' + databaseName + '"')
    } finally {
      await adminPool?.end()
    }
  })

  async function waitForBlockedBackend(blocker: number) {
    const deadline = Date.now() + 5_000
    while (Date.now() < deadline) {
      const { rows } = await adminPool.query<{ waiting: boolean }>(
        'SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = $1 AND $2 = ANY(pg_blocking_pids(pid))) AS waiting',
        [databaseName, blocker],
      )
      if (rows[0].waiting) return
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    throw new Error('The second route never waited for ' + blocker)
  }


  async function race(lock:RegExp,first:()=>Promise<Response>,second:()=>Promise<Response>){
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
    try{
      const blocker=await Promise.race([held,leader.then(async res=>{throw Error('Winner missed lock '+res.status)})])
      const follower=second()
      try{await waitForBlockedBackend(blocker)}finally{release()}
      return await Promise.all([leader,follower])
    }finally{release();afterLock=undefined}
  }

  return race
}
