/** @jest-environment node */
/**
 * 034 CLI→runtime supervised seam test for the restaurant service-charge suite
 * (specs/034-restaurant-phase5-e2e-closure/supervision-verification.md §5
 * "Missing test cases to author", item 4). Authored against candidate
 * e24d510cadfa811cf2f6e79d68e3056182193c45 (pospay/main).
 *
 * The CLI worker environment resolves to a frozen context. The pool
 * verifies eight database fields and two host fields against that lease.
 * A mismatch destroys the client before the suite sends any query.
 * Four cases change the worker lease's database name, database OID,
 * owner role or effective role while holding the observed identity fixed.
 * The runtime copies runId and leaseId from the lease into the evidence.
 * These cases cannot verify those two values independently.
 * Expired leases prevent pool construction and local administration.
 *
 * Strictly synthetic: caller-supplied environments, injected fake pg pool and
 * host-identity fakes only. The CLI and runtime are inert on import. This suite
 * opens no socket, reads no live environment and touches no database. It
 * authorizes no supervised run, no OD-2 decision and no sign-off claim.
 */

import type { PoolConfig, QueryConfig, QueryResult, QueryResultRow } from 'pg'
import { buildSupervisedWorkerEnv } from '../../../../scripts/qa/restaurant-pg18-cli'
import {
  SupervisedRuntimeError,
  createSupervisedPgPool,
  hasSupervisedEnvMarkers,
  isAllowedPg18Suite,
  resolveSupervisedSuiteContext,
  runSuiteLocalAdminHook,
  shouldSkipSuiteDatabaseAdmin,
  type PgPoolClientLike,
  type PgPoolLike,
} from '../test-support/restaurant-pg18-supervised-runtime'
import type { LeaseManifest } from '../test-support/restaurant-019-verified-pool'

const SERVICE_CHARGE_SUITE = 'src/lib/pos/__tests__/restaurant-service-charge-concurrency.pg.test.ts'
const BASE_NOW_MS = Date.parse('2026-12-23T12:00:00.000Z')
const FUTURE_EXPIRY_ISO = '2026-12-23T12:05:00.000Z'

const RUN_ID = 'run-034-wiring-1'
const LEASE_ID = 'lease-034-wiring-1'
const CLUSTER_ID = 'cluster-034-wiring'
const SERVER_VERSION = '18.1'
const PROCESS_ID = 42007
const PROCESS_STARTED_AT = '2026-12-23T11:00:00.000Z'
const LOCAL_PORT = 55433
const OWNER_ROLE = 'qa_owner_role_034'
const WORKER_ROLE = 'qa_worker_role_034'
const GENERATED_DB = 'qa_service_charge_0123456789abcdef0123456789abcdef'
const CREATED_DB_OID = 24576

function makeLease(overrides: Partial<LeaseManifest> = {}): LeaseManifest {
  return {
    clusterId: CLUSTER_ID,
    processId: PROCESS_ID,
    processStartedAt: PROCESS_STARTED_AT,
    serverVersion: SERVER_VERSION,
    localPort: LOCAL_PORT,
    localPortOwnerPid: PROCESS_ID,
    databaseName: GENERATED_DB,
    databaseOid: CREATED_DB_OID,
    ownerRole: OWNER_ROLE,
    effectiveRole: WORKER_ROLE,
    runId: RUN_ID,
    leaseId: LEASE_ID,
    ...overrides,
  }
}

function makeWorkerEnv(lease: LeaseManifest = makeLease()): Record<string, string> {
  return buildSupervisedWorkerEnv({
    baseEnv: {},
    suite: SERVICE_CHARGE_SUITE,
    lease,
    leaseExpiresAt: FUTURE_EXPIRY_ISO,
    tz: 'UTC',
  })
}

/**
 * The 8 identity fields the supervised runtime reads from the live database
 * row. processId and localPortOwnerPid come from the host-identity observer
 * instead, and runId/leaseId are echoed from the lease itself by
 * construction, so they cannot drift through the live row.
 */
interface FakeIdentityRow {
  cluster_id: string
  server_version: string
  process_started_at: string
  local_port: number
  database_name: string
  database_oid: number
  owner_role: string
  effective_role: string
}

interface FakeHostIdentity {
  processId: number
  localPortOwnerPid: number
}

function identityRowFromLease(lease: LeaseManifest): FakeIdentityRow {
  return {
    cluster_id: lease.clusterId,
    server_version: lease.serverVersion,
    process_started_at: lease.processStartedAt,
    local_port: lease.localPort,
    database_name: lease.databaseName,
    database_oid: lease.databaseOid,
    owner_role: lease.ownerRole,
    effective_role: lease.effectiveRole,
  }
}

function hostIdentityFromLease(lease: LeaseManifest): FakeHostIdentity {
  return { processId: lease.processId, localPortOwnerPid: lease.localPortOwnerPid }
}

function isSupervisedIdentitySql(sql: string): boolean {
  return (
    sql.includes('pg_control_system') &&
    sql.includes('pg_postmaster_start_time') &&
    sql.includes('inet_server_port') &&
    sql.includes('pg_get_userbyid')
  )
}

function makeFakeRawPool(identityRow: FakeIdentityRow, hostIdentity: FakeHostIdentity) {
  const capturedConfigs: PoolConfig[] = []
  const identityQueries: string[] = []
  const suiteQueries: Array<{ sql: string | QueryConfig; values: unknown[] | undefined }> = []
  const releaseCalls: Array<boolean | Error | undefined> = []
  const events: string[] = []
  const rawPoolEnd = jest.fn(async (): Promise<void> => {
    events.push('rawPool.end')
  })
  const connect = jest.fn(async (): Promise<PgPoolClientLike> => {
    const client: PgPoolClientLike = {
      query: async <R extends QueryResultRow = QueryResultRow>(
        queryTextOrConfig: string | QueryConfig,
        values?: unknown[],
      ): Promise<QueryResult<R>> => {
        const sql = typeof queryTextOrConfig === 'string' ? queryTextOrConfig : queryTextOrConfig.text
        if (isSupervisedIdentitySql(sql)) {
          identityQueries.push(sql)
          return { rows: [identityRow as unknown as R], command: 'SELECT', rowCount: 1, oid: 0, fields: [] }
        }
        suiteQueries.push({ sql: queryTextOrConfig, values })
        return { rows: [{ ok: 1 } as unknown as R], command: 'SELECT', rowCount: 1, oid: 0, fields: [] }
      },
      release: (err?: boolean | Error): void => {
        events.push('rawClient.release')
        releaseCalls.push(err)
      },
      on: () => client,
      removeListener: () => client,
    }
    return client
  })
  const createPool = jest.fn((config: PoolConfig): PgPoolLike => {
    capturedConfigs.push(config)
    return { connect, end: rawPoolEnd }
  })
  const observeHostIdentity = jest.fn(async (): Promise<FakeHostIdentity> => ({ ...hostIdentity }))
  return { events, createPool, capturedConfigs, identityQueries, suiteQueries, releaseCalls, rawPoolEnd, connect, observeHostIdentity }
}

function catchSupervisedRuntimeError(run: () => unknown): SupervisedRuntimeError {
  try {
    run()
  } catch (error) {
    if (error instanceof SupervisedRuntimeError) return error
    throw error
  }
  throw new Error('Expected the supervised runtime to refuse, but the call resolved.')
}

/**
 * Explicit object rows on every it.each table, matching the approved suites'
 * convention: titles interpolate only the label, never env content or paths.
 */
interface EvidenceDriftCase {
  readonly label: string
  readonly drift: (row: FakeIdentityRow, host: FakeHostIdentity) => void
}

const EVIDENCE_DRIFT_CASES: readonly EvidenceDriftCase[] = [
  { label: 'cluster id', drift: (row, _host) => { row.cluster_id = 'cluster-034-other' } },
  { label: 'postmaster process id', drift: (_row, host) => { host.processId = PROCESS_ID + 1 } },
  { label: 'postmaster start time', drift: (row, _host) => { row.process_started_at = '2026-12-23T10:00:00.000Z' } },
  { label: 'server version', drift: (row, _host) => { row.server_version = '18.2' } },
  { label: 'local port', drift: (row, _host) => { row.local_port = LOCAL_PORT + 1 } },
  { label: 'local port owner pid', drift: (_row, host) => { host.localPortOwnerPid = PROCESS_ID + 2 } },
  { label: 'database name', drift: (row, _host) => { row.database_name = 'qa_service_charge_fedcba9876543210fedcba9876543210' } },
  { label: 'database oid', drift: (row, _host) => { row.database_oid = CREATED_DB_OID + 1 } },
  { label: 'owner role', drift: (row, _host) => { row.owner_role = 'qa_other_owner_role_034' } },
  { label: 'effective role', drift: (row, _host) => { row.effective_role = 'qa_other_worker_role_034' } },
]

interface EnvLeaseTamperCase {
  readonly label: string
  readonly tamper: (lease: LeaseManifest) => LeaseManifest
}

const ENV_LEASE_TAMPER_CASES: readonly EnvLeaseTamperCase[] = [
  { label: 'database oid', tamper: (lease) => ({ ...lease, databaseOid: CREATED_DB_OID + 7 }) },
  { label: 'database name', tamper: (lease) => ({ ...lease, databaseName: 'qa_service_charge_aabbccddeeff00112233445566778899' }) },
  { label: 'owner role', tamper: (lease) => ({ ...lease, ownerRole: 'qa_tampered_owner_role' }) },
  { label: 'effective role', tamper: (lease) => ({ ...lease, effectiveRole: 'qa_tampered_worker_role' }) },
]

describe('restaurant-pg18 service-charge supervised CLI→runtime seam (supervision-verification.md §5 item 4)', () => {
  describe('1. buildSupervisedWorkerEnv output resolves to the exact supervised context', () => {
    it('propagates the exact suite scope, 12-field lease and expiry from the CLI worker-env builder into a frozen context', () => {
      expect(isAllowedPg18Suite(SERVICE_CHARGE_SUITE)).toBe(true)
      const lease = makeLease()
      const workerEnv = makeWorkerEnv(lease)
      const context = resolveSupervisedSuiteContext(workerEnv, { now: () => BASE_NOW_MS })

      expect(hasSupervisedEnvMarkers(workerEnv)).toBe(true)
      expect(Object.isFrozen(context)).toBe(true)
      expect(Object.isFrozen(context.lease)).toBe(true)
      expect(context.supervised).toBe(true)
      expect(context.disableSuiteDbAdmin).toBe(true)
      expect(context.suite).toBe(SERVICE_CHARGE_SUITE)
      expect(context.lease).toEqual(lease)
      expect(context.expiresAtIso).toBe(FUTURE_EXPIRY_ISO)
      expect(context.expiresAtMs).toBe(Date.parse(FUTURE_EXPIRY_ISO))
    })
  })

  describe('2. The resolved context drives createVerifiedPool through the supervised pool facade', () => {
    it('hands a verified client to the suite only after live identity evidence matches the resolved lease exactly', async () => {
      const workerEnv = makeWorkerEnv()
      const context = resolveSupervisedSuiteContext(workerEnv, { now: () => BASE_NOW_MS })
      const fake = makeFakeRawPool(identityRowFromLease(context.lease), hostIdentityFromLease(context.lease))
      const handle = createSupervisedPgPool({
        env: workerEnv,
        expectedSuite: SERVICE_CHARGE_SUITE,
        now: () => BASE_NOW_MS,
        createPool: fake.createPool,
        observeHostIdentity: fake.observeHostIdentity,
      })

      expect(handle.context).toEqual(context)
      expect(handle.databaseName).toBe(context.lease.databaseName)
      expect(fake.createPool).toHaveBeenCalledTimes(1)
      expect(fake.capturedConfigs[0]?.host).toBe('127.0.0.1')
      expect(fake.capturedConfigs[0]?.port).toBe(context.lease.localPort)
      expect(fake.capturedConfigs[0]?.database).toBe(context.lease.databaseName)
      expect(fake.capturedConfigs[0]?.user).toBe(context.lease.effectiveRole)
      expect('connectionString' in (fake.capturedConfigs[0] ?? {})).toBe(false)

      expect(fake.suiteQueries).toHaveLength(0)
      const client = await handle.pool.connect()
      expect(fake.observeHostIdentity).toHaveBeenCalledTimes(1)
      expect(fake.identityQueries).toHaveLength(1)
      const result = await client.query<{ ok: number }>('SELECT 1 AS ok')
      expect(result.rows).toEqual([{ ok: 1 }])
      expect(fake.suiteQueries).toEqual([{ sql: 'SELECT 1 AS ok', values: undefined }])

      client.release()
      const direct = await handle.pool.query<{ ok: number }>('SELECT $1::int AS ok', [1])
      expect(direct.rows).toEqual([{ ok: 1 }])
      expect(fake.identityQueries).toHaveLength(2)
      expect(fake.observeHostIdentity).toHaveBeenCalledTimes(2)
      expect(fake.suiteQueries).toHaveLength(2)
      expect(fake.suiteQueries[1]).toEqual({ sql: 'SELECT $1::int AS ok', values: [1] })
      await handle.end()
      expect(fake.releaseCalls).toEqual([undefined, undefined])
      expect(fake.rawPoolEnd).toHaveBeenCalledTimes(1)
    })

    it('drains a just-released client before ending the raw pool', async () => {
      const lease = makeLease()
      const fake = makeFakeRawPool(identityRowFromLease(lease), hostIdentityFromLease(lease))
      const handle = createSupervisedPgPool({
        env: makeWorkerEnv(lease),
        expectedSuite: SERVICE_CHARGE_SUITE,
        now: () => BASE_NOW_MS,
        createPool: fake.createPool,
        observeHostIdentity: fake.observeHostIdentity,
      })
      const client = await handle.pool.connect()
      fake.events.push('caller.release')
      client.release()
      await handle.end()
      fake.events.push('end:done')
      expect(fake.events).toEqual(['caller.release', 'rawClient.release', 'rawPool.end', 'end:done'])
      expect(fake.releaseCalls).toEqual([undefined])
    })

    it.each<EvidenceDriftCase>(EVIDENCE_DRIFT_CASES)(
      'refuses the checkout and destroys the client when live identity evidence drifts on $label',
      async ({ drift }) => {
        const workerEnv = makeWorkerEnv()
        const context = resolveSupervisedSuiteContext(workerEnv, { now: () => BASE_NOW_MS })
        const row = identityRowFromLease(context.lease)
        const host = hostIdentityFromLease(context.lease)
        drift(row, host)
        const fake = makeFakeRawPool(row, host)
        const handle = createSupervisedPgPool({
          env: workerEnv,
          expectedSuite: SERVICE_CHARGE_SUITE,
          now: () => BASE_NOW_MS,
          createPool: fake.createPool,
          observeHostIdentity: fake.observeHostIdentity,
        })

        await expect(handle.pool.connect()).rejects.toThrow('Physical connection evidence does not match expected lease')
        expect(fake.identityQueries).toHaveLength(1)
        expect(fake.suiteQueries).toHaveLength(0)
        expect(fake.observeHostIdentity).toHaveBeenCalledTimes(1)
        expect(fake.releaseCalls).toEqual([true])
        await expect(handle.pool.connect()).rejects.toThrow('Verified pool is closed; refusing handoff')
        expect(fake.identityQueries).toHaveLength(1)
        await handle.end()
        expect(fake.rawPoolEnd).toHaveBeenCalledTimes(1)
      },
    )

    it.each<EnvLeaseTamperCase>(ENV_LEASE_TAMPER_CASES)(
      'binds the verified pool to the env-resolved lease and refuses the checkout when the worker-env lease drifts on $label while the live identity still matches the original',
      async ({ tamper }) => {
        const originalLease = makeLease()
        const workerEnv = makeWorkerEnv(tamper(originalLease))
        const fake = makeFakeRawPool(identityRowFromLease(originalLease), hostIdentityFromLease(originalLease))
        const handle = createSupervisedPgPool({
          env: workerEnv,
          expectedSuite: SERVICE_CHARGE_SUITE,
          now: () => BASE_NOW_MS,
          createPool: fake.createPool,
          observeHostIdentity: fake.observeHostIdentity,
        })

        await expect(handle.pool.connect()).rejects.toThrow('Physical connection evidence does not match expected lease')
        expect(fake.identityQueries).toHaveLength(1)
        expect(fake.suiteQueries).toHaveLength(0)
        expect(fake.observeHostIdentity).toHaveBeenCalledTimes(1)
        expect(fake.releaseCalls).toEqual([true])
        await expect(handle.pool.query('SELECT 1 AS ok')).rejects.toThrow('Verified pool is closed; refusing handoff')
        expect(fake.connect).toHaveBeenCalledTimes(1)
        expect(fake.suiteQueries).toHaveLength(0)
        await handle.end()
        expect(fake.rawPoolEnd).toHaveBeenCalledTimes(1)
      },
    )

    it('refuses another allowed suite before constructing the service-charge pool', () => {
      const lease = makeLease()
      const workerEnv = buildSupervisedWorkerEnv({
        baseEnv: {},
        suite: 'src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts',
        lease,
        leaseExpiresAt: FUTURE_EXPIRY_ISO,
        tz: 'UTC',
      })
      const fake = makeFakeRawPool(identityRowFromLease(lease), hostIdentityFromLease(lease))
      const error = catchSupervisedRuntimeError(() =>
        createSupervisedPgPool({
          env: workerEnv,
          expectedSuite: SERVICE_CHARGE_SUITE,
          now: () => BASE_NOW_MS,
          createPool: fake.createPool,
          observeHostIdentity: fake.observeHostIdentity,
        }),
      )
      expect(error.code).toBe('UNLISTED_SUITE_REJECTED')
      expect(fake.createPool).not.toHaveBeenCalled()
      expect(fake.observeHostIdentity).not.toHaveBeenCalled()
    })

    it('closes admission with no pool construction and no admin hook when the lease expires during the CLI→worker handoff', async () => {
      const workerEnv = makeWorkerEnv()
      const fake = makeFakeRawPool(identityRowFromLease(makeLease()), hostIdentityFromLease(makeLease()))
      const expiryMs = Date.parse(FUTURE_EXPIRY_ISO)
      const caught = catchSupervisedRuntimeError(() =>
        createSupervisedPgPool({
          env: workerEnv,
          expectedSuite: SERVICE_CHARGE_SUITE,
          now: () => expiryMs,
          createPool: fake.createPool,
          observeHostIdentity: fake.observeHostIdentity,
        }),
      )
      expect(caught.code).toBe('SUPERVISED_LEASE_EXPIRED')
      expect(fake.createPool).not.toHaveBeenCalled()
      expect(fake.connect).not.toHaveBeenCalled()
      expect(fake.observeHostIdentity).not.toHaveBeenCalled()

      const hook = jest.fn(async () => 'must-never-run')
      await expect(
        runSuiteLocalAdminHook(workerEnv, 'create_database', hook, { now: () => expiryMs }),
      ).rejects.toMatchObject({ name: 'SupervisedRuntimeError', code: 'SUPERVISED_LEASE_EXPIRED' })
      await expect(
        runSuiteLocalAdminHook(workerEnv, 'drop_database', hook, { now: () => expiryMs }),
      ).rejects.toMatchObject({ name: 'SupervisedRuntimeError', code: 'SUPERVISED_LEASE_EXPIRED' })
      expect(hook).not.toHaveBeenCalled()
    })
  })

  describe('3. Suite-local database administration stays skipped under the builder-produced env', () => {
    it('skips create_database and drop_database hooks with supervised_by_cli and reports the env as supervised', async () => {
      const workerEnv = makeWorkerEnv()
      const createHook = jest.fn(async () => 'created')
      const dropHook = jest.fn(async () => 'dropped')

      const createResult = await runSuiteLocalAdminHook(workerEnv, 'create_database', createHook, { now: () => BASE_NOW_MS })
      const dropResult = await runSuiteLocalAdminHook(workerEnv, 'drop_database', dropHook, { now: () => BASE_NOW_MS })

      expect(createResult).toEqual({ skipped: true, reason: 'supervised_by_cli', action: 'create_database' })
      expect(dropResult).toEqual({ skipped: true, reason: 'supervised_by_cli', action: 'drop_database' })
      expect(createHook).not.toHaveBeenCalled()
      expect(dropHook).not.toHaveBeenCalled()
      expect(shouldSkipSuiteDatabaseAdmin(workerEnv, { now: () => BASE_NOW_MS })).toBe(true)
    })
  })
})
