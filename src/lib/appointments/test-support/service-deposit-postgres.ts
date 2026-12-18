import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { Pool, type PoolClient, type PoolConfig } from 'pg'
import { applyJournaledMigration } from '@/lib/db/test-support/replay-migrations'

const localTarget = /^postgres(?:ql)?:\/\/(?:[^@/?#\s\\]+@)?(?:localhost|127\.0\.0\.1|\[::1\])(?::([0-9]{1,5}))?\/test_[a-z0-9_]+$(?![\s\S])/

export function validateDepositPgTarget(
  target: string | undefined,
  env: Readonly<Record<string, string | undefined>> = process.env,
) {
  if (target === undefined) return undefined
  const invalid = () => new Error('Expected a local disposable PostgreSQL test URL')
  const match = localTarget.exec(target)
  if (!match || (match[1] && (+match[1] < 1 || +match[1] > 65535)) ||
    Object.keys(env).some(key => /^PG[A-Z_]+$/i.test(key))) throw invalid()
  try {
    const url = new URL(target)
    for (const field of [url.username, url.password]) {
      if (decodeURIComponent(field).includes('\0')) throw invalid()
    }
  } catch {
    throw invalid()
  }
  return target
}

type MigratedTemplate = { name: string; admin: Pool; options: PoolConfig }
const templates = new Map<string, Promise<MigratedTemplate>>()

async function dropOwnDatabase(admin: Pool, database: string) {
  if (!/^test_deposit_(?:tpl|case)_[a-f0-9]{32}$/.test(database)) throw new Error('Invalid disposable database name')
  await admin.query(`ALTER DATABASE "${database}" ALLOW_CONNECTIONS false`)
  await admin.query('SELECT pg_terminate_backend(pid, 5000) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()', [database])
  await admin.query(`DROP DATABASE "${database}"`)
}

export async function preservingFailure<T>(run: () => Promise<T>, cleanup: () => Promise<void>): Promise<T> {
  let failed = false
  let original: unknown
  try {
    return await run()
  } catch (error) {
    failed = true
    original = error
    throw error
  } finally {
    try {
      await cleanup()
    } catch (error) {
      if (!failed) throw error
      throw new AggregateError([original, error], `Test failed: ${String(original)}; cleanup failed: ${String(error)}`)
    }
  }
}

afterAll(async () => {
  for (const pending of templates.values()) {
    const template = await pending.catch(() => null)
    if (!template) continue
    try { await dropOwnDatabase(template.admin, template.name) }
    finally { await template.admin.end() }
  }
  templates.clear()
}, 30_000)

async function migrateTemplate(target: string): Promise<MigratedTemplate> {
  const url = new URL(validateDepositPgTarget(target)!)
  const options = {
    host: url.hostname === '[::1]' ? '::1' : '127.0.0.1',
    port: Number(url.port || 5432),
    user: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    ssl: false,
    connectionTimeoutMillis: 5000,
    statement_timeout: 60_000,
    idle_in_transaction_session_timeout: 60_000,
    max: 4,
  }
  const name = 'test_deposit_tpl_' + randomUUID().replaceAll('-', '')
  const admin = new Pool({ ...options, database: url.pathname.slice(1) })
  let created = false
  try {
    const { rows: [server] } = await admin.query<{ server_version_num: string }>('SHOW server_version_num')
    if (!server || !/^18[0-9]{4}$/.test(server.server_version_num)) {
      throw new Error('Expected PostgreSQL 18 for deposit interleaves')
    }
    await admin.query(`CREATE DATABASE "${name}" TEMPLATE template0`)
    created = true
    const pool = new Pool({ ...options, database: name })
    try {
      const client = await pool.connect()
      try {
        const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8')) as {
          entries: Array<{ tag: string }>
        }
        const depositMigration = journal.entries.findIndex(({ tag }) => tag === '0182_service_deposits')
        if (depositMigration === -1) throw new Error('Missing service deposit migration 0182')
        for (const { tag } of journal.entries.slice(0, depositMigration + 1)) {
          await applyJournaledMigration({ exec: statement => client.query(statement) }, tag)
        }
      } finally {
        client.release()
      }
    } finally {
      await pool.end()
    }
    return { name, admin, options }
  } catch (error) {
    return preservingFailure<MigratedTemplate>(async () => { throw error }, async () => {
      try { if (created) await dropOwnDatabase(admin, name) }
      finally { await admin.end() }
    })
  }
}

export async function withDepositPgDatabase<T>(target: string, run: (pool: Pool) => Promise<T>) {
  if (!templates.has(target)) templates.set(target, migrateTemplate(target))
  const { name, admin, options } = await templates.get(target)!
  const database = 'test_deposit_case_' + randomUUID().replaceAll('-', '')
  await admin.query(`CREATE DATABASE "${database}" TEMPLATE "${name}"`)
  const pool = new Pool({ ...options, database })
  const checkedOut = new Set<PoolClient>()
  pool.on('acquire', client => checkedOut.add(client))
  pool.on('release', (_error, client) => checkedOut.delete(client))
  return preservingFailure(() => run(pool), async () => {
    // Destroy leaked checked-out clients before draining the pool.
    for (const client of checkedOut) client.release(true)
    await preservingFailure(() => pool.end(), () => dropOwnDatabase(admin, database))
  })
}

async function backendPid(client: PoolClient) {
  const { rows: [row] } = await client.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
  return row.pid
}

export async function observeDepositAdvisoryWait(
  winner: PoolClient | number,
  competitor: PoolClient,
  observer: PoolClient,
  compete: () => Promise<unknown>,
  release: () => Promise<unknown>,
  waitEvent: 'advisory' | 'transactionid' = 'advisory',
) {
  const [leftPid, rightPid, observerPid] = await Promise.all(
    [typeof winner === 'number' ? Promise.resolve(winner) : backendPid(winner),
      backendPid(competitor), backendPid(observer)],
  )
  if (new Set([leftPid, rightPid, observerPid]).size !== 3) throw new Error('Expected independent PostgreSQL sessions')
  let settled = false
  const result = compete().then(
    () => ({ ok: true } as const),
    (error: unknown) => ({ ok: false, error } as const),
  ).finally(() => { settled = true })
  return preservingFailure(async () => {
    const deadline = performance.now() + 30_000
    while (!settled && performance.now() < deadline) {
      // The observer can itself be in a transaction; refresh the statistics snapshot.
      await observer.query('SELECT pg_stat_clear_snapshot()')
      const { rows: [row] } = await observer.query<{ blocked: boolean }>(`
        SELECT $1::int = ANY(pg_blocking_pids(pid))
          AND wait_event_type = 'Lock' AND wait_event = $3 AS blocked
        FROM pg_stat_activity WHERE pid = $2`, [leftPid, rightPid, waitEvent])
      if (row?.blocked && !settled) {
        await release()
        const outcome = await result
        if (!outcome.ok) throw outcome.error
        return
      }
    }
    await observer.query('SELECT pg_stat_clear_snapshot()')
    const activity = await observer.query(`SELECT pid, state, wait_event_type, wait_event, query,
      pg_blocking_pids(pid) AS blockers FROM pg_stat_activity WHERE datname = current_database()`)
    const locks = await observer.query(`SELECT l.* FROM pg_locks l JOIN pg_stat_activity a USING (pid)
      WHERE a.datname = current_database()`)
    const outcome = settled ? await result : undefined
    const diagnostic = `Expected advisory blocker is missing; activity=${JSON.stringify(activity.rows)}; locks=${JSON.stringify(locks.rows)}`
    if (outcome && !outcome.ok) throw new AggregateError([outcome.error], `${diagnostic}; contender failed: ${String(outcome.error)}`)
    throw new Error(diagnostic)
  }, async () => {
    try {
      if (!settled) await observer.query('SELECT pg_cancel_backend($1::int)', [rightPid])
    } finally {
      await result
    }
  })
}
