import { readFileSync } from 'node:fs'
import pg from 'pg'

// This job takes no database URL. Its only network is the isolated demo bridge.
if (process.env.POSPAY_MOBILE_DEMO !== '1' || process.env.DATABASE_URL || process.env.DATABASE_PRIVILEGED_URL) {
  throw new Error('Refusing to initialize outside the Android demo network')
}
const db = new pg.Client({
  host: 'demo-db', database: 'pospay_android_demo', user: 'postgres',
  password: readFileSync('/admin/postgres', 'utf8'),
})
await db.connect()
try {
  const { rows: [state] } = await db.query(
    "SELECT current_database() AS name, current_setting('server_version_num') AS version, to_regclass('public.accounts') AS accounts"
  )
  if (state.name !== 'pospay_android_demo' || Number(state.version) !== 180007) throw new Error('Wrong demo database')
  await db.query('BEGIN')
  if (!state.accounts) {
    const { entries } = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8'))
    for (const { tag } of entries) {
      const sql = readFileSync('drizzle/' + tag + '.sql', 'utf8')
      for (const statement of sql.split('--> statement-breakpoint')) {
        if (statement.trim()) await db.query(statement)
      }
    }
    const password = readFileSync('/keys/tenant', 'utf8')
    if (!/^[a-f0-9]{64}$/.test(password)) throw new Error('Invalid demo tenant credential')
    await db.query("CREATE ROLE demo_login LOGIN NOINHERIT PASSWORD '" + password + "'")
    console.log('Initialized isolated demo schema:', entries.length)
  }
  // The scoped pool resolves branch membership under RLS before SET LOCAL ROLE.
  await db.query('GRANT app_user TO demo_login WITH INHERIT TRUE')
  await db.query(readFileSync('deploy/mobile-demo/provision.sql', 'utf8'))
  // The demo sale tables (037 T4): idempotent mobile_demo DDL after provisioning.
  await db.query(readFileSync('deploy/mobile-demo/pos.sql', 'utf8'))
  const privileged = readFileSync('/keys/privileged', 'utf8')
  if (!/^[a-f0-9]{64}$/.test(privileged)) throw new Error('Invalid demo service credential')
  const service = await db.query("SELECT 1 FROM pg_roles WHERE rolname = 'demo_service'")
  if (!service.rowCount) {
    await db.query("CREATE ROLE demo_service LOGIN BYPASSRLS PASSWORD '" + privileged + "'")
  }
  await db.query(`
    GRANT USAGE ON SCHEMA public, mobile_demo TO demo_service;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO demo_service;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO demo_service;
    GRANT EXECUTE ON FUNCTION public.update_tenant_storage(uuid) TO demo_service;
    GRANT EXECUTE ON FUNCTION mobile_demo.provision_owner(uuid) TO demo_service;
  `)
  await db.query('COMMIT')
} catch (error) {
  await db.query('ROLLBACK')
  console.error('Demo bootstrap failed', error.code || error.name, error.constraint || '')
  process.exitCode = 1
} finally {
  await db.end()
}
