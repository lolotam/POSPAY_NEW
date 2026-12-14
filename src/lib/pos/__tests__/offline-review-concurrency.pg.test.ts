/** @jest-environment node */
import {randomUUID} from 'node:crypto'
import path from 'node:path'
import {Pool} from 'pg'
import {readMigrationFiles} from 'drizzle-orm/migrator'
let mockPool:Pool
const testPgUrl = process.env.DATABASE_URL_TEST
const describeIf = testPgUrl ? describe : describe.skip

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

describeIf('Restaurant operations serialize (PostgreSQL)', () => {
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

  it.each([true,false])('serializes a permanent action reservation, commit first = %s',async commit=>{
    const id=randomUUID()
    const one=await mockPool.connect(),two=await mockPool.connect()
    const sql='insert into race_actions(id,state) values($1,$2) on conflict do nothing returning state'
    try{
      await one.query('create table if not exists race_actions (like pos_offline_actions including indexes)')
      // Test the actual unique indexes with both sessions, without requiring business parents.
      const columns=await one.query("select column_name from information_schema.columns where table_name='race_actions' and column_name<>'id' and is_nullable='NO'")
      for(const row of columns.rows)await one.query('alter table race_actions alter column "' + row.column_name + '" drop not null')
      await one.query('begin')
      const blocker=(await one.query('select pg_backend_pid() pid')).rows[0].pid
      await one.query(sql,[id,'confirmed'])
      const waiting=two.query(sql,[id,'conflict'])
      await waitForBlockedBackend(blocker)
      await one.query(commit?'commit':'rollback')
      await waiting
      expect((await two.query(sql,[id,'unknown'])).rowCount).toBe(0)
      expect((await two.query('select state from race_actions where id=$1',[id])).rows).toEqual([{state:commit?'confirmed':'conflict'}])
    }finally{await one.query('rollback');one.release();two.release()}
  },30000)

  it('permits one manager at a review revision',async()=>{
    const id=randomUUID()
    const a=await mockPool.connect(),b=await mockPool.connect()
    try{
      await a.query('create table race_review(id uuid primary key,revision bigint not null)')
      await a.query('insert into race_review values($1,1)',[id])
      const sql='update race_review set revision=revision+1 where id=$1 and revision=1'
      await a.query('begin')
      const pid=(await a.query('select pg_backend_pid() pid')).rows[0].pid
      expect((await a.query(sql,[id])).rowCount).toBe(1)
      const waiting=b.query(sql,[id])
      await waitForBlockedBackend(pid)
      await a.query('commit')
      expect((await waiting).rowCount).toBe(0)
    }finally{await a.query('rollback');a.release();b.release()}
  },30000)
})
