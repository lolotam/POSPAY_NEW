import type { Pool, PoolClient } from 'pg'

export function localhostUrl(testPgUrl: string){
  const url=new URL(testPgUrl)
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.search || url.hash) throw new Error('Local disposable PostgreSQL required')
  return url
}

const startupCodes = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', '57P01', '57P03', '53300', '3D000'])

// Only the readiness probe may repeat. A startup process can accept a TCP
// connection before the test database is writable or while initdb restarts.
async function readyClient(pool: Pool): Promise<PoolClient> {
  const deadline = Date.now() + 60_000
  for (;;) {
    let client: PoolClient | undefined
    try {
      client = await pool.connect()
      const { rows } = await client.query<{ready:boolean}>(
        "select not pg_is_in_recovery() and current_setting('transaction_read_only') = 'off' as ready",
      )
      if (rows[0]?.ready) return client
    } catch (error) {
      client?.release(true)
      client = undefined
      const { code, message } = error as Error & {code?:string}
      if (!startupCodes.has(code ?? '') && !/^Connection (terminated unexpectedly|terminated due to connection timeout)/i.test(message)) throw error
      if (Date.now() >= deadline) throw error
    }
    client?.release(true)
    if (Date.now() >= deadline) throw new Error('Local PostgreSQL is not writable')
    await new Promise(resolve => setTimeout(resolve, 250))
  }
}

// Each file creates a unique database, but journal entries also provision
// cluster roles. Keep one session on the shared control DB through all DDL.
export async function withOfflineBootstrap(pool: Pool, setup: (client: PoolClient) => Promise<void>) {
  const client = await readyClient(pool)
  try {
    await client.query("select pg_advisory_lock(hashtext('pospay.offline.pg.bootstrap'), 1)")
    try {
      await setup(client)
    } finally {
      await client.query("select pg_advisory_unlock(hashtext('pospay.offline.pg.bootstrap'), 1)")
    }
  } finally {
    client.release(true)
  }
}
