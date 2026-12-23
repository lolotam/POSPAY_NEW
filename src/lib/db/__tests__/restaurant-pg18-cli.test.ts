/** @jest-environment node */
import {
  assertJestReportProvesExecutedPass,
  buildSupervisedWorkerEnv,
  createLocalPg18DriverHooks,
  isDirectCliRun,
  parseCliArgs,
  runPg18Cli,
  type LocalPg18DriverOptions,
  type Pg18CliDependencies,
  type Pg18CliResult,
  type Pg18PlanDocument,
  type PgDriverClient,
} from '../../../../scripts/qa/restaurant-pg18-cli'
import {
  superviseRestaurant019,
  type AdminConnection,
  type AdminObservation,
  type CleanupGrant,
  type CleanupTarget,
  type CreatedDatabaseEvidence,
  type DrainObservation,
  type InstanceObservation,
  type LeaseObservation,
  type SourceObservation,
  type SupervisionFailureCode,
  type SupervisorHooks,
  type SupervisorPlan,
  type TargetDatabaseObservation,
} from '../../../../scripts/qa/restaurant-019-supervisor'
import type {
  LeaseManifest,
  PhysicalConnection,
  PhysicalEvidence,
  ResourceLifecycle,
} from '../test-support/restaurant-019-verified-pool'
import type { PoolConfig, QueryArrayConfig, QueryConfig, QueryResult, QueryResultRow } from 'pg'
import {
  ALLOWED_PG18_SUITES,
  FORBIDDEN_RAW_URL_ENV_KEYS,
  SUPERVISED_ENV_KEYS,
  SupervisedRuntimeError,
  assertNoRawUrlEnv,
  assertSupervisedSqlSafe,
  createSupervisedPgPool,
  createSupervisedSuitePool,
  hasSupervisedEnvMarkers,
  resolveSupervisedSuiteContext,
  runSuiteLocalAdminHook,
  type PgPoolClientLike,
  type PgPoolLike,
} from '../test-support/restaurant-pg18-supervised-runtime'

const GIB = 1024 ** 3
const MIN_START_FREE_BYTES = 14 * GIB
const STOP_FREE_BYTES = 8 * GIB

const BASE_NOW_MS = Date.parse('2026-12-23T12:00:00.000Z')
const FUTURE_EXPIRY_ISO = '2026-12-23T12:05:00.000Z'
const PAST_EXPIRY_ISO = '2026-12-23T11:59:59.000Z'

const DEFAULT_SUITE = ALLOWED_PG18_SUITES[2] ?? 'src/lib/pos/__tests__/restaurant-service-charge-concurrency.pg.test.ts'
const PLAN_PATH = 'qa/pg18-plan.json'
const OD2_REF = 'OD-2-2026-12-23-APPROVED'
const OPS_REF = 'OPS-REV-034-T008-001'

const RUN_ID = 'run-034-t008-1'
const LEASE_ID = 'lease-034-t008-1'
const SLOT_ID = 'slot-pg18-1'
const REVISION = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2'
const TEST_DIGEST = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
const CLUSTER_ID = 'cluster-034-local-pg18'
const SERVER_VERSION = '18.1'
const DATA_ROOT = 'devroot:/isolated/pg18-034-run-1'
const PROCESS_ID = 42001
const PROCESS_STARTED_AT = '2026-12-23T11:00:00.000Z'
const LOCAL_PORT = 55432
const ADMIN_DB = 'qa_admin_034'
const ADMIN_DB_OID = 16384
const ADMIN_ROLE = 'qa_admin_role'
const OWNER_ROLE = 'qa_owner_role'
const WORKER_ROLE = 'qa_worker_role'
const ADMIN_CONNECTION_ID = 'backend-admin-conn-1'
const GENERATED_DB = 'qa_service_charge_0123456789abcdef0123456789abcdef'
const CREATED_DB_OID = 24576
const GRANT_ID = 'grant-034-drop-1'
const CANONICAL_PRIVILEGES = ['CONNECT', 'CREATE', 'TEMP', 'CREATEDB']

const SECRET_SAMPLES = [
  'postgres://admin:super-secret@127.0.0.1:55432/qa_admin_034',
  'postgresql://worker:other-secret@127.0.0.1:55432/qa_db',
  'super-secret',
  'other-secret',
  'pw-999',
  'alice@example.com',
]
const SECRET_ERROR_TEXT =
  "postgres://admin:super-secret@127.0.0.1:55432/qa_admin_034 password=pw-999 email='alice@example.com'"

interface Deferred<T> {
  readonly promise: Promise<T>
  resolve(value: T): void
  reject(reason: unknown): void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function delayMs(ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms)
  })
}

function makePlan(overrides: Partial<SupervisorPlan> = {}): SupervisorPlan {
  return {
    runId: RUN_ID,
    leaseId: LEASE_ID,
    slotId: SLOT_ID,
    expectedRevision: REVISION,
    expectedTestDigest: TEST_DIGEST,
    expectedClusterId: CLUSTER_ID,
    expectedServerVersion: SERVER_VERSION,
    expectedDataRoot: DATA_ROOT,
    expectedProcessId: PROCESS_ID,
    expectedProcessStartedAt: PROCESS_STARTED_AT,
    expectedLocalPort: LOCAL_PORT,
    expectedLocalPortOwnerPid: PROCESS_ID,
    expectedAdminDatabase: ADMIN_DB,
    expectedAdminDatabaseOid: ADMIN_DB_OID,
    expectedAdminRole: ADMIN_ROLE,
    expectedOwnerRole: OWNER_ROLE,
    expectedWorkerRole: WORKER_ROLE,
    requiredPrivileges: [...CANONICAL_PRIVILEGES],
    databaseNamePrefix: 'qa_service_charge_',
    timeouts: {
      overallMs: 1000,
      acquireMs: 200,
      verifyMs: 200,
      createMs: 200,
      workerMs: 500,
      drainMs: 150,
      cleanupMs: 200,
    },
    memory: {
      minStartFreeBytes: MIN_START_FREE_BYTES,
      stopFreeBytes: STOP_FREE_BYTES,
    },
    ...overrides,
  }
}

function makePlanDoc(overrides: Partial<Pg18PlanDocument> = {}): Pg18PlanDocument {
  return {
    plan: makePlan(),
    leaseExpiresAt: FUTURE_EXPIRY_ISO,
    od2AuthorizationId: OD2_REF,
    opsReviewRef: OPS_REF,
    ...overrides,
  }
}

function makeValidLease(overrides: Partial<LeaseManifest> = {}): LeaseManifest {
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

function makeSupervisedEnv(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    [SUPERVISED_ENV_KEYS.SUPERVISED]: '1',
    [SUPERVISED_ENV_KEYS.DISABLE_SUITE_DB_ADMIN]: '1',
    [SUPERVISED_ENV_KEYS.SUITE]: DEFAULT_SUITE,
    [SUPERVISED_ENV_KEYS.LEASE_MANIFEST]: JSON.stringify(makeValidLease()),
    [SUPERVISED_ENV_KEYS.LEASE_EXPIRES_AT]: FUTURE_EXPIRY_ISO,
    ...overrides,
  }
}

function makeValidArgv(overrides: readonly string[] = []): string[] {
  return [
    '--plan',
    PLAN_PATH,
    '--suite',
    DEFAULT_SUITE,
    '--tz',
    'UTC',
    '--od2-authorization-id',
    OD2_REF,
    '--ops-review-ref',
    OPS_REF,
    ...overrides,
  ]
}

interface FakeAdmin extends AdminConnection {
  lose(): void
}

function makeFakeAdmin(id = 'admin-handle-1'): FakeAdmin {
  const listeners = new Set<() => void>()
  let connected = true
  return {
    id,
    get connected() {
      return connected
    },
    onLost(listener: () => void): () => void {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    lose(): void {
      connected = false
      for (const listener of [...listeners]) {
        listener()
      }
    },
  }
}

function makeSourceObservation(): SourceObservation {
  return { revision: REVISION, testDigest: TEST_DIGEST }
}

function makeLeaseObservation(overrides: Partial<LeaseObservation> = {}): LeaseObservation {
  return {
    runId: RUN_ID,
    leaseId: LEASE_ID,
    slotId: SLOT_ID,
    active: true,
    exclusive: true,
    ...overrides,
  }
}

function makeInstanceObservation(overrides: Partial<InstanceObservation> = {}): InstanceObservation {
  return {
    clusterId: CLUSTER_ID,
    serverVersion: SERVER_VERSION,
    dedicated: true,
    disposable: true,
    loopbackOnly: true,
    sharedDataDir: false,
    dataRoot: DATA_ROOT,
    processId: PROCESS_ID,
    processStartedAt: PROCESS_STARTED_AT,
    localPort: LOCAL_PORT,
    localPortOwnerPid: PROCESS_ID,
    freeMemoryBytes: 16 * GIB,
    ...overrides,
  }
}

function makeAdminObservation(overrides: Partial<AdminObservation> = {}): AdminObservation {
  return {
    connectionId: ADMIN_CONNECTION_ID,
    clusterId: CLUSTER_ID,
    serverVersion: SERVER_VERSION,
    databaseName: ADMIN_DB,
    databaseOid: ADMIN_DB_OID,
    effectiveRole: ADMIN_ROLE,
    grantedPrivileges: [...CANONICAL_PRIVILEGES],
    processId: PROCESS_ID,
    processStartedAt: PROCESS_STARTED_AT,
    localPort: LOCAL_PORT,
    localPortOwnerPid: PROCESS_ID,
    ...overrides,
  }
}

function makeTargetObservation(
  databaseName = GENERATED_DB,
  overrides: Partial<TargetDatabaseObservation> = {},
): TargetDatabaseObservation {
  return {
    databaseName,
    databaseOid: CREATED_DB_OID,
    ownerRole: OWNER_ROLE,
    unexpectedClientCount: 0,
    ...overrides,
  }
}

function makeGrant(target: CleanupTarget, overrides: Partial<CleanupGrant> = {}): CleanupGrant {
  return {
    grantId: GRANT_ID,
    runId: target.runId,
    leaseId: target.leaseId,
    clusterId: target.clusterId,
    databaseName: target.databaseName,
    databaseOid: target.databaseOid,
    ownerRole: target.ownerRole,
    scope: 'drop_created_database',
    authorized: true,
    used: false,
    ...overrides,
  }
}

function makeSyntheticHooks(overrides: Partial<SupervisorHooks> = {}) {
  const admin = makeFakeAdmin()
  const hooks = {
    observeSource: jest.fn(async (): Promise<SourceObservation> => makeSourceObservation()),
    observeLease: jest.fn(async (): Promise<LeaseObservation> => makeLeaseObservation()),
    observeInstance: jest.fn(async (): Promise<InstanceObservation> => makeInstanceObservation()),
    acquireAdmin: jest.fn(async (): Promise<AdminConnection> => admin),
    inspectAdmin: jest.fn(async (_admin: AdminConnection): Promise<AdminObservation> => makeAdminObservation()),
    generateDatabaseName: jest.fn((): string => GENERATED_DB),
    checkDatabaseAbsent: jest.fn(async (_admin: AdminConnection, _name: string): Promise<boolean> => true),
    createDatabase: jest.fn(async (_admin: AdminConnection, _name: string, _owner: string): Promise<void> => undefined),
    captureDatabase: jest.fn(
      async (_admin: AdminConnection, name: string): Promise<CreatedDatabaseEvidence> => ({
        databaseName: name,
        databaseOid: CREATED_DB_OID,
        ownerRole: OWNER_ROLE,
      }),
    ),
    inspectTarget: jest.fn(
      async (_admin: AdminConnection, name: string): Promise<TargetDatabaseObservation> => makeTargetObservation(name),
    ),
    runWorker: jest.fn(async (_lease: LeaseManifest): Promise<void> => undefined),
    drain: jest.fn(async (): Promise<DrainObservation> => ({ acknowledged: true, activeClients: 0 })),
    requestCleanupGrant: jest.fn(
      async (target: CleanupTarget): Promise<CleanupGrant | null | undefined> => makeGrant(target),
    ),
    dropDatabase: jest.fn(
      async (_admin: AdminConnection, _target: CreatedDatabaseEvidence, _grantId: string): Promise<void> => undefined,
    ),
    releaseAdmin: jest.fn(async (_admin: AdminConnection): Promise<void> => undefined),
    ...overrides,
  }
  return { admin, hooks }
}

function makeFakeConnection(id = 'pool-conn-1'): PhysicalConnection & { lose(): void } {
  const listeners = new Set<() => void>()
  let connected = true
  return {
    id,
    get connected() {
      return connected
    },
    onLost(listener: () => void): () => void {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    lose(): void {
      connected = false
      for (const listener of [...listeners]) {
        listener()
      }
    },
  }
}

function makePoolResource(overrides: Partial<ResourceLifecycle> = {}) {
  let counter = 0
  const releases: PhysicalConnection[] = []
  const base: ResourceLifecycle = {
    acquire: jest.fn(async (): Promise<PhysicalConnection> => {
      counter += 1
      return makeFakeConnection(`pool-conn-${counter}`)
    }),
    inspect: jest.fn(async (_client: PhysicalConnection): Promise<PhysicalEvidence> => ({ ...makeValidLease() })),
    release: jest.fn(async (client: PhysicalConnection): Promise<void> => {
      releases.push(client)
    }),
    ...overrides,
  }
  return { resource: base, releases }
}

interface RecordedQuery {
  readonly sql: string
  readonly values: readonly unknown[] | undefined
}

function makeFakePgDriver(
  responder: (sql: string, values?: readonly unknown[]) => Array<Record<string, unknown>>,
  options?: { defaultInstanceIdentity?: boolean },
) {
  const defaultInstanceIdentity = options?.defaultInstanceIdentity ?? true
  const queries: RecordedQuery[] = []
  const listeners: Record<'error' | 'end', Set<() => void>> = {
    error: new Set<() => void>(),
    end: new Set<() => void>(),
  }
  const connect = jest.fn(async (): Promise<void> => undefined)
  const end = jest.fn(async (): Promise<void> => undefined)
  const client: PgDriverClient = {
    connect,
    query: async <R extends Record<string, unknown>>(
      sql: string,
      values?: readonly unknown[],
    ): Promise<{ rows: R[] }> => {
      queries.push({ sql, values })
      const rows = responder(sql, values)
      if (
        defaultInstanceIdentity &&
        rows.length === 0 &&
        sql.includes('pg_control_system') &&
        sql.includes('pg_postmaster_start_time') &&
        sql.includes('inet_server_port')
      ) {
        return {
          rows: [
            {
              cluster_id: CLUSTER_ID,
              process_started_at: PROCESS_STARTED_AT,
              local_port: LOCAL_PORT,
            },
          ] as unknown as R[],
        }
      }
      return { rows: rows as R[] }
    },
    end,
    on: (event, listener) => {
      listeners[event].add(listener)
      return client
    },
    removeListener: (event, listener) => {
      listeners[event].delete(listener)
      return client
    },
  }
  const createClient = jest.fn((): PgDriverClient => client)
  return { client, createClient, connect, end, queries }
}

function expectNoSecrets(value: unknown): void {
  const serialized = JSON.stringify(value)
  for (const sample of SECRET_SAMPLES) {
    expect(serialized).not.toContain(sample)
  }
}

describe('restaurant-pg18-cli supervised lifecycle and fault injection', () => {
  afterEach(() => {
    jest.useRealTimers()
  })

  describe('1. Single create/drop cycle on happy path', () => {
    it('runs createDatabase 1x, dropDatabase 1x with matching grantId, and releaseAdmin 1x', async () => {
      const { admin, hooks } = makeSyntheticHooks()
      const capturedWorkerEnvRef: { current: Record<string, string> | null } = { current: null }
      const loadPlan = jest.fn(async (): Promise<Pg18PlanDocument> => makePlanDoc())
      const createHooks = jest.fn(
        (context: Parameters<Pg18CliDependencies['createHooks']>[0]): SupervisorHooks => {
          capturedWorkerEnvRef.current = context.workerEnv(makeValidLease())
          return hooks
        },
      )

      const res = await runPg18Cli({
        argv: [
          '--plan',
          PLAN_PATH,
          '--suite',
          DEFAULT_SUITE,
          '--tz',
          'Asia/Kuwait',
          '--od2-authorization-id',
          OD2_REF,
          '--ops-review-ref',
          OPS_REF,
        ],
        env: { PATH: '/usr/bin', NODE_ENV: 'test', DATABASE_URL: undefined },
        deps: { loadPlan, createHooks },
        now: () => BASE_NOW_MS,
      })

      expect(res.exitCode).toBe(0)
      expect(res.ok).toBe(true)
      expect(res.suite).toBe(DEFAULT_SUITE)
      expect(res.quarantine.quarantined).toBe(false)
      expect(res.quarantine.disposition).toBe('dropped')
      expect(res.drainCompleted).toBe(true)
      expect(res.cancelled).toBe(false)
      expect(res.expired).toBe(false)
      expect(res.admissionStopped).toBe(false)
      expect(res.workerCancelled).toBe(false)
      expect(res.failure).toBeUndefined()
      expect(res.result?.phase).toBe('complete')
      expect(res.result?.cleanupExecuted).toBe(true)
      expect(res.result?.adminReleased).toBe(true)

      expect(hooks.createDatabase).toHaveBeenCalledTimes(1)
      expect(hooks.dropDatabase).toHaveBeenCalledTimes(1)
      expect(hooks.dropDatabase).toHaveBeenCalledWith(
        admin,
        { databaseName: GENERATED_DB, databaseOid: CREATED_DB_OID, ownerRole: OWNER_ROLE },
        GRANT_ID,
      )
      expect(hooks.releaseAdmin).toHaveBeenCalledTimes(1)
      expect(capturedWorkerEnvRef.current).not.toBeNull()
      expect(capturedWorkerEnvRef.current?.[SUPERVISED_ENV_KEYS.SUPERVISED]).toBe('1')
      expect(capturedWorkerEnvRef.current?.TZ).toBe('Asia/Kuwait')
    })

    it('buildSupervisedWorkerEnv returns allow-listed sanitized env with all 5 supervision keys and TZ', () => {
      const lease = makeValidLease()
      const baseEnv: Record<string, string | undefined> = {
        PATH: '/usr/local/bin',
        HOME: '/tmp/qa-home',
        NODE_ENV: 'test',
        NODE_OPTIONS: '--max-old-space-size=2048 postgres://user:pass@127.0.0.1:5432/secret',
        TEMP: 'postgresql://user:pass@localhost:5432/secret',
        UNLISTED_SECRET: 'must-be-dropped',
      }
      for (const forbiddenKey of FORBIDDEN_RAW_URL_ENV_KEYS) {
        baseEnv[forbiddenKey] = `forbidden-value-for-${forbiddenKey}`
      }

      const workerEnv = buildSupervisedWorkerEnv({
        baseEnv,
        suite: DEFAULT_SUITE,
        lease,
        leaseExpiresAt: FUTURE_EXPIRY_ISO,
        tz: 'Asia/Kuwait',
      })

      expect(workerEnv.PATH).toBe('/usr/local/bin')
      expect(workerEnv.HOME).toBe('/tmp/qa-home')
      expect(workerEnv.NODE_ENV).toBe('test')
      expect(workerEnv.TZ).toBe('Asia/Kuwait')
      expect(workerEnv[SUPERVISED_ENV_KEYS.SUPERVISED]).toBe('1')
      expect(workerEnv[SUPERVISED_ENV_KEYS.DISABLE_SUITE_DB_ADMIN]).toBe('1')
      expect(workerEnv[SUPERVISED_ENV_KEYS.SUITE]).toBe(DEFAULT_SUITE)
      expect(workerEnv[SUPERVISED_ENV_KEYS.LEASE_MANIFEST]).toBe(JSON.stringify(lease))
      expect(workerEnv[SUPERVISED_ENV_KEYS.LEASE_EXPIRES_AT]).toBe(FUTURE_EXPIRY_ISO)

      expect(workerEnv.NODE_OPTIONS).toBeUndefined()
      expect(workerEnv.TEMP).toBeUndefined()
      expect(workerEnv.UNLISTED_SECRET).toBeUndefined()
      for (const forbiddenKey of FORBIDDEN_RAW_URL_ENV_KEYS) {
        expect(workerEnv[forbiddenKey]).toBeUndefined()
      }
      const serialized = JSON.stringify(workerEnv)
      expect(serialized).not.toContain('postgres://')
      expect(serialized).not.toContain('postgresql://')
    })

    it('isDirectCliRun matches exact POSIX/Windows CLI paths and rejects lookalikes and Jest paths', () => {
      expect(isDirectCliRun(['node', 'scripts/qa/restaurant-pg18-cli.ts'])).toBe(true)
      expect(isDirectCliRun(['node', '/abs/path/scripts/qa/restaurant-pg18-cli.ts'])).toBe(true)
      expect(isDirectCliRun(['node', 'C:\\repo\\scripts\\qa\\restaurant-pg18-cli.ts'])).toBe(true)
      expect(isDirectCliRun(['node', 'scripts\\qa\\restaurant-pg18-cli.ts'])).toBe(true)

      expect(isDirectCliRun(['node', 'evil-scripts/qa/restaurant-pg18-cli.ts'])).toBe(false)
      expect(isDirectCliRun(['node', '/tmp/evil-scripts/qa/restaurant-pg18-cli.ts'])).toBe(false)
      expect(isDirectCliRun(['node'])).toBe(false)
      expect(isDirectCliRun([])).toBe(false)
      expect(isDirectCliRun(['node', '/repo/node_modules/jest/bin/jest.js'])).toBe(false)
      expect(isDirectCliRun(['node', 'src/lib/db/__tests__/restaurant-pg18-cli.test.ts'])).toBe(false)
    })
  })

  describe('2. Raw URL, forbidden flags/env, unlisted suites, missing refs, and invalid plan rejection', () => {
    it.each(FORBIDDEN_RAW_URL_ENV_KEYS)(
      'rejects forbidden env key %s with RAW_URL_REJECTED and zero echo',
      async (forbiddenKey) => {
        const loadPlan = jest.fn(async (): Promise<Pg18PlanDocument> => makePlanDoc())
        const createHooks = jest.fn((): SupervisorHooks => makeSyntheticHooks().hooks)
        const res = await runPg18Cli({
          argv: makeValidArgv(),
          env: { [forbiddenKey]: SECRET_SAMPLES[0] },
          deps: { loadPlan, createHooks },
          now: () => BASE_NOW_MS,
        })

        expect(res.exitCode).toBe(2)
        expect(res.ok).toBe(false)
        expect(res.failure?.code).toBe('RAW_URL_REJECTED')
        expect(loadPlan).not.toHaveBeenCalled()
        expect(createHooks).not.toHaveBeenCalled()
        expectNoSecrets(res)
      },
    )

    const rawUrlEnvValueCases: ReadonlyArray<readonly [string, string]> = [
      ['CUSTOM_CONN', 'postgres://admin:super-secret@127.0.0.1:55432/qa_admin_034'],
      ['NODE_OPTIONS', '--require foo postgresql://worker:other-secret@127.0.0.1:55432/qa_db'],
    ]

    it.each(rawUrlEnvValueCases)('rejects arbitrary env key %s embedding a raw PostgreSQL URL', async (key, value) => {
      const loadPlan = jest.fn(async (): Promise<Pg18PlanDocument> => makePlanDoc())
      const createHooks = jest.fn((): SupervisorHooks => makeSyntheticHooks().hooks)
      const res = await runPg18Cli({
        argv: makeValidArgv(),
        env: { [key]: value },
        deps: { loadPlan, createHooks },
        now: () => BASE_NOW_MS,
      })

      expect(res.exitCode).toBe(2)
      expect(res.ok).toBe(false)
      expect(res.failure?.code).toBe('RAW_URL_REJECTED')
      expect(loadPlan).not.toHaveBeenCalled()
      expect(createHooks).not.toHaveBeenCalled()
      expectNoSecrets(res)
    })

    const lowercaseForbiddenEnvCases: ReadonlyArray<readonly [string, string]> = [
      ['pgpassword', 'super-secret'],
      ['database_url', SECRET_SAMPLES[0] ?? ''],
    ]

    it.each(lowercaseForbiddenEnvCases)(
      'rejects lowercase forbidden env key %s in assertNoRawUrlEnv and strips it in buildSupervisedWorkerEnv',
      (key, value) => {
        let caught: unknown = null
        try {
          assertNoRawUrlEnv({ [key]: value })
        } catch (error) {
          caught = error
        }
        expect(caught).toBeInstanceOf(SupervisedRuntimeError)
        expect((caught as SupervisedRuntimeError).code).toBe('RAW_URL_REJECTED')
        expectNoSecrets((caught as Error).message)

        const workerEnv = buildSupervisedWorkerEnv({
          baseEnv: { PATH: '/usr/bin', [key]: value },
          suite: DEFAULT_SUITE,
          lease: makeValidLease(),
          leaseExpiresAt: FUTURE_EXPIRY_ISO,
          tz: 'UTC',
        })
        expect(workerEnv[key]).toBeUndefined()
        expect(workerEnv[key.toUpperCase()]).toBeUndefined()
        expectNoSecrets(workerEnv)
      },
    )

    const FORBIDDEN_FLAG_NAMES = ['url', 'database-url', 'connection-string', 'pg-url', 'dsn', 'password'] as const

    it.each(FORBIDDEN_FLAG_NAMES)(
      'rejects forbidden CLI flag --%s in both space and equals forms with zero echo',
      async (flag) => {
        const loadPlan = jest.fn(async (): Promise<Pg18PlanDocument> => makePlanDoc())
        const createHooks = jest.fn((): SupervisorHooks => makeSyntheticHooks().hooks)

        for (const extra of [
          [`--${flag}`, 'super-secret'],
          [`--${flag}=postgresql://worker:other-secret@127.0.0.1:55432/qa_db`],
        ]) {
          const parsed = parseCliArgs(makeValidArgv(extra))
          expect(parsed.ok).toBe(false)
          if (!parsed.ok) {
            expect(parsed.code).toBe('RAW_URL_REJECTED')
            expectNoSecrets(parsed)
          }

          const res = await runPg18Cli({
            argv: makeValidArgv(extra),
            env: {},
            deps: { loadPlan, createHooks },
            now: () => BASE_NOW_MS,
          })
          expect(res.exitCode).toBe(2)
          expect(res.failure?.code).toBe('RAW_URL_REJECTED')
          expectNoSecrets(res)
        }
        expect(loadPlan).not.toHaveBeenCalled()
        expect(createHooks).not.toHaveBeenCalled()
      },
    )

    it('rejects raw URL positional and inline tokens', () => {
      const positional = parseCliArgs([...makeValidArgv(), SECRET_SAMPLES[0]])
      expect(positional.ok).toBe(false)
      if (!positional.ok) {
        expect(positional.code).toBe('RAW_URL_REJECTED')
        expectNoSecrets(positional)
      }

      const inline = parseCliArgs([
        '--plan',
        PLAN_PATH,
        '--suite',
        DEFAULT_SUITE,
        `--ops-review-ref=${SECRET_SAMPLES[1]}`,
      ])
      expect(inline.ok).toBe(false)
      if (!inline.ok) {
        expect(inline.code).toBe('RAW_URL_REJECTED')
        expectNoSecrets(inline)
      }
    })

    it('accepts all 10 canonical ALLOWED_PG18_SUITES in parseCliArgs', () => {
      expect(ALLOWED_PG18_SUITES).toHaveLength(10)
      for (const suite of ALLOWED_PG18_SUITES) {
        const parsed = parseCliArgs(['--plan', PLAN_PATH, '--suite', suite])
        expect(parsed.ok).toBe(true)
        if (parsed.ok) {
          expect(parsed.value.suite).toBe(suite)
          expect(parsed.value.tz).toBe('UTC')
        }
      }
    })

    it.each([
      'src/lib/pos/__tests__/unlisted-suite.pg.test.ts',
      'src/lib/pos/__tests__/../__tests__/order-to-kitchen-concurrency.pg.test.ts',
      'src\\lib\\pos\\__tests__\\order-to-kitchen-concurrency.pg.test.ts',
      './src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts',
      '/repo/src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts',
      'C:/repo/src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts',
    ])('rejects invalid or unlisted suite path %s with UNLISTED_SUITE_REJECTED', (badSuite) => {
      const parsed = parseCliArgs(['--plan', PLAN_PATH, '--suite', badSuite])
      expect(parsed.ok).toBe(false)
      if (!parsed.ok) {
        expect(parsed.code).toBe('UNLISTED_SUITE_REJECTED')
      }
    })

    const invalidCliArgCases: ReadonlyArray<readonly [string, readonly string[]]> = [
      ['unknown flag', ['--plan', PLAN_PATH, '--suite', DEFAULT_SUITE, '--bogus', 'value']],
      ['duplicate flag', ['--plan', PLAN_PATH, '--suite', DEFAULT_SUITE, '--suite', DEFAULT_SUITE]],
      ['missing --plan', ['--suite', DEFAULT_SUITE]],
      ['missing --suite', ['--plan', PLAN_PATH]],
      ['invalid --tz', ['--plan', PLAN_PATH, '--suite', DEFAULT_SUITE, '--tz', 'America/New_York']],
      ['empty --plan value', ['--plan', '   ', '--suite', DEFAULT_SUITE]],
      ['empty --suite inline value', ['--plan', PLAN_PATH, '--suite=']],
      ['positional token', [PLAN_PATH, '--suite', DEFAULT_SUITE]],
      ['dangling flag value', ['--plan', PLAN_PATH, '--suite']],
    ]

    it.each(invalidCliArgCases)('rejects malformed CLI args (%s) with CLI_ARGS_REJECTED', (_label, argv) => {
      const parsed = parseCliArgs(argv)
      expect(parsed.ok).toBe(false)
      if (!parsed.ok) {
        expect(parsed.code).toBe('CLI_ARGS_REJECTED')
      }
    })

    it('rejects throwing loadPlan, malformed plan shapes, and malformed leaseExpiresAt with PLAN_FILE_REJECTED', async () => {
      const createHooks = jest.fn((): SupervisorHooks => makeSyntheticHooks().hooks)

      const throwingRes = await runPg18Cli({
        argv: makeValidArgv(),
        env: {},
        deps: {
          loadPlan: async () => {
            throw new Error(SECRET_ERROR_TEXT)
          },
          createHooks,
        },
        now: () => BASE_NOW_MS,
      })
      expect(throwingRes.exitCode).toBe(2)
      expect(throwingRes.failure?.code).toBe('PLAN_FILE_REJECTED')
      expectNoSecrets(throwingRes)

      const badShapeRes = await runPg18Cli({
        argv: makeValidArgv(),
        env: {},
        deps: {
          loadPlan: async () => ({ plan: null as unknown as SupervisorPlan, leaseExpiresAt: FUTURE_EXPIRY_ISO }),
          createHooks,
        },
        now: () => BASE_NOW_MS,
      })
      expect(badShapeRes.exitCode).toBe(2)
      expect(badShapeRes.failure?.code).toBe('PLAN_FILE_REJECTED')

      for (const badExpiry of ['not-a-timestamp', '2026-12-23T12:05:00', '2026-12-23 12:05:00Z']) {
        const expiryRes = await runPg18Cli({
          argv: makeValidArgv(),
          env: {},
          deps: {
            loadPlan: async () => makePlanDoc({ leaseExpiresAt: badExpiry }),
            createHooks,
          },
          now: () => BASE_NOW_MS,
        })
        expect(expiryRes.exitCode).toBe(2)
        expect(expiryRes.failure?.code).toBe('PLAN_FILE_REJECTED')
      }
      expect(createHooks).not.toHaveBeenCalled()
    })

    it('rejects loadPlan embedding postgres:// with RAW_URL_REJECTED and { plan: {}, leaseExpiresAt } with PLAN_FILE_REJECTED', async () => {
      const createHooks = jest.fn((): SupervisorHooks => makeSyntheticHooks().hooks)

      const urlInPlanRes = await runPg18Cli({
        argv: makeValidArgv(),
        env: {},
        deps: {
          loadPlan: async () => makePlanDoc({ opsReviewRef: SECRET_SAMPLES[0] }),
          createHooks,
        },
        now: () => BASE_NOW_MS,
      })
      expect(urlInPlanRes.exitCode).toBe(2)
      expect(urlInPlanRes.ok).toBe(false)
      expect(urlInPlanRes.failure?.code).toBe('RAW_URL_REJECTED')
      expect(urlInPlanRes.quarantine.quarantined).toBe(false)
      expectNoSecrets(urlInPlanRes)

      const emptyPlanDoc: Pg18PlanDocument = JSON.parse(
        JSON.stringify({ plan: {}, leaseExpiresAt: FUTURE_EXPIRY_ISO }),
      )
      const emptyPlanRes = await runPg18Cli({
        argv: makeValidArgv(),
        env: {},
        deps: {
          loadPlan: async () => emptyPlanDoc,
          createHooks,
        },
        now: () => BASE_NOW_MS,
      })
      expect(emptyPlanRes.exitCode).toBe(2)
      expect(emptyPlanRes.ok).toBe(false)
      expect(emptyPlanRes.failure?.code).toBe('PLAN_FILE_REJECTED')
      expect(emptyPlanRes.quarantine.quarantined).toBe(false)
      expect(createHooks).not.toHaveBeenCalled()
    })

    it('classifies loadPlan rejections: RAW_URL_REJECTED preserved and generic Error mapped to PLAN_FILE_REJECTED', async () => {
      const createHooks = jest.fn((): SupervisorHooks => makeSyntheticHooks().hooks)

      const rawUrlRejectedRes = await runPg18Cli({
        argv: makeValidArgv(),
        env: {},
        deps: {
          loadPlan: async () => {
            throw new SupervisedRuntimeError('RAW_URL_REJECTED')
          },
          createHooks,
        },
        now: () => BASE_NOW_MS,
      })
      expect(rawUrlRejectedRes.exitCode).toBe(2)
      expect(rawUrlRejectedRes.ok).toBe(false)
      expect(rawUrlRejectedRes.failure?.code).toBe('RAW_URL_REJECTED')
      expect(rawUrlRejectedRes.quarantine.quarantined).toBe(false)
      expect(createHooks).not.toHaveBeenCalled()
      expectNoSecrets(rawUrlRejectedRes)

      const genericErrorRes = await runPg18Cli({
        argv: makeValidArgv(),
        env: {},
        deps: {
          loadPlan: async () => {
            throw new Error('ENOENT')
          },
          createHooks,
        },
        now: () => BASE_NOW_MS,
      })
      expect(genericErrorRes.exitCode).toBe(2)
      expect(genericErrorRes.ok).toBe(false)
      expect(genericErrorRes.failure?.code).toBe('PLAN_FILE_REJECTED')
      expect(genericErrorRes.quarantine.quarantined).toBe(false)
      expect(createHooks).not.toHaveBeenCalled()
      expectNoSecrets(genericErrorRes)
    })

    it('rejects missing od2AuthorizationId and opsReviewRef when requireLiveAuthorization is omitted or true', async () => {
      const createHooks = jest.fn((): SupervisorHooks => makeSyntheticHooks().hooks)
      const baseArgv = ['--plan', PLAN_PATH, '--suite', DEFAULT_SUITE]

      for (const flag of [undefined, true]) {
        const noOd2 = await runPg18Cli({
          argv: baseArgv,
          env: {},
          deps: {
            loadPlan: async () => makePlanDoc({ od2AuthorizationId: undefined, opsReviewRef: OPS_REF }),
            createHooks,
            ...(flag !== undefined ? { requireLiveAuthorization: flag } : {}),
          },
          now: () => BASE_NOW_MS,
        })
        expect(noOd2.exitCode).toBe(2)
        expect(noOd2.failure?.code).toBe('OD2_AUTHORIZATION_REQUIRED')

        const noOps = await runPg18Cli({
          argv: baseArgv,
          env: {},
          deps: {
            loadPlan: async () => makePlanDoc({ od2AuthorizationId: OD2_REF, opsReviewRef: '   ' }),
            createHooks,
            ...(flag !== undefined ? { requireLiveAuthorization: flag } : {}),
          },
          now: () => BASE_NOW_MS,
        })
        expect(noOps.exitCode).toBe(2)
        expect(noOps.failure?.code).toBe('OPS_REVIEW_REQUIRED')
      }
      expect(createHooks).not.toHaveBeenCalled()
    })

    it('allows missing od2AuthorizationId and opsReviewRef when requireLiveAuthorization is false', async () => {
      const { hooks } = makeSyntheticHooks()
      const res = await runPg18Cli({
        argv: ['--plan', PLAN_PATH, '--suite', DEFAULT_SUITE],
        env: {},
        deps: {
          loadPlan: async () => makePlanDoc({ od2AuthorizationId: undefined, opsReviewRef: undefined }),
          createHooks: () => hooks,
          requireLiveAuthorization: false,
        },
        now: () => BASE_NOW_MS,
      })

      expect(res.exitCode).toBe(0)
      expect(res.ok).toBe(true)
      expect(res.failure).toBeUndefined()
      expect(res.quarantine.quarantined).toBe(false)
      expect(hooks.createDatabase).toHaveBeenCalledTimes(1)
      expect(hooks.dropDatabase).toHaveBeenCalledTimes(1)
    })
  })

  describe('3. Supervised mode disables suite-local DB administration', () => {
    it('runs create_database and drop_database hooks when supervision env is completely unset', async () => {
      const createHook = jest.fn(async () => 'created-local')
      const dropHook = jest.fn(async () => 'dropped-local')

      const createRes = await runSuiteLocalAdminHook({}, 'create_database', createHook, { now: () => BASE_NOW_MS })
      const dropRes = await runSuiteLocalAdminHook(
        { PATH: '/usr/bin', [SUPERVISED_ENV_KEYS.SUPERVISED]: '' },
        'drop_database',
        dropHook,
        { now: () => BASE_NOW_MS },
      )

      expect(createRes).toEqual({ skipped: false, value: 'created-local' })
      expect(dropRes).toEqual({ skipped: false, value: 'dropped-local' })
      expect(createHook).toHaveBeenCalledTimes(1)
      expect(dropHook).toHaveBeenCalledTimes(1)
    })

    it('skips both create_database and drop_database hooks under valid supervised env', async () => {
      const env = makeSupervisedEnv()
      const createHook = jest.fn(async () => 'never-created')
      const dropHook = jest.fn(async () => 'never-dropped')

      const createRes = await runSuiteLocalAdminHook(env, 'create_database', createHook, { now: () => BASE_NOW_MS })
      const dropRes = await runSuiteLocalAdminHook(env, 'drop_database', dropHook, { now: () => BASE_NOW_MS })

      expect(createRes).toEqual({ skipped: true, reason: 'supervised_by_cli', action: 'create_database' })
      expect(dropRes).toEqual({ skipped: true, reason: 'supervised_by_cli', action: 'drop_database' })
      expect(createHook).not.toHaveBeenCalled()
      expect(dropHook).not.toHaveBeenCalled()
    })

    const invalidSupervisedEnvCases: ReadonlyArray<
      readonly [string, Record<string, string | undefined>, string]
    > = [
      ['partial flags', { [SUPERVISED_ENV_KEYS.SUPERVISED]: '1' }, 'SUPERVISED_MODE_REQUIRED'],
      [
        'invalid JSON lease manifest',
        makeSupervisedEnv({ [SUPERVISED_ENV_KEYS.LEASE_MANIFEST]: '{not-json' }),
        'SUPERVISED_LEASE_INVALID',
      ],
      [
        'non-PG18 serverVersion',
        makeSupervisedEnv({
          [SUPERVISED_ENV_KEYS.LEASE_MANIFEST]: JSON.stringify(makeValidLease({ serverVersion: '17.4' })),
        }),
        'SUPERVISED_LEASE_INVALID',
      ],
      [
        'out-of-namespace databaseName',
        makeSupervisedEnv({
          [SUPERVISED_ENV_KEYS.LEASE_MANIFEST]: JSON.stringify(makeValidLease({ databaseName: 'pospay_main' })),
        }),
        'SUPERVISED_LEASE_INVALID',
      ],
      [
        'expired lease',
        makeSupervisedEnv({ [SUPERVISED_ENV_KEYS.LEASE_EXPIRES_AT]: PAST_EXPIRY_ISO }),
        'SUPERVISED_LEASE_EXPIRED',
      ],
      [
        'raw URL in env',
        makeSupervisedEnv({ DATABASE_URL: SECRET_SAMPLES[0] }),
        'RAW_URL_REJECTED',
      ],
    ]

    it.each(invalidSupervisedEnvCases)(
      'fails closed without running hook on %s',
      async (_label, env, expectedCode) => {
      const hook = jest.fn(async () => 'must-never-run')
      await expect(
        runSuiteLocalAdminHook(env, 'create_database', hook, { now: () => BASE_NOW_MS }),
      ).rejects.toMatchObject({
        name: 'SupervisedRuntimeError',
        code: expectedCode,
      })
      expect(hook).not.toHaveBeenCalled()
    })

    it.each([
      'CREATE DATABASE qa_evil',
      'dRoP dAtAbAsE qa_evil',
      'ALTER DATABASE qa_evil SET timezone TO UTC',
      'CREATE\nDATABASE qa_evil',
      'DROP\r\n  \t DATABASE qa_evil',
      'CREATE -- hidden comment\n DATABASE qa_evil',
      'CREATE /* outer /* nested */ still comment */ DATABASE qa_evil',
      '/* lead */ DROP /* a /* b */ c */ DATABASE /* tail */ qa_evil',
      'CREATE/*x*/DATABASE foo',
      'DROP/**/DATABASE foo',
      'ALTER/*a*/DATABASE foo',
      "SELECT '--'; DROP DATABASE foo;",
      "SELECT '/*'; DROP DATABASE foo;",
      'SELECT $$/*$$; DROP DATABASE foo;',
      'SELECT "/*"; DROP DATABASE foo;',
      "SELECT E'it\\'s'; DROP DATABASE foo;",
      'SELECT 1 AS a$$; ALTER DATABASE qa_service_charge_0123456789abcdef0123456789abcdef RESET ALL',
      'SELECT 1 AS a$tag$; DROP DATABASE foo;',
      'SELECT $1$; DROP DATABASE foo;',
      "SELECT E'a'\n'\\''; ALTER DATABASE qa_service_charge_0123456789abcdef0123456789abcdef RESET ALL",
      "SELECT E'a' -- comment\n'\\''; DROP DATABASE foo;",
    ])('blocks forbidden database-admin SQL %j in assertSupervisedSqlSafe and executeSupervisedQuery', async (sql) => {
      let caught: unknown = null
      try {
        assertSupervisedSqlSafe(sql)
      } catch (error) {
        caught = error
      }
      expect(caught).toBeInstanceOf(SupervisedRuntimeError)
      expect((caught as SupervisedRuntimeError).code).toBe('SUITE_DB_ADMIN_FORBIDDEN_IN_SUPERVISED_MODE')

      const context = resolveSupervisedSuiteContext(makeSupervisedEnv(), { now: () => BASE_NOW_MS })
      const { resource } = makePoolResource()
      const pool = createSupervisedSuitePool({
        context,
        resource,
        timeouts: { acquireMs: 50, verifyMs: 50, drainMs: 50 },
        now: () => BASE_NOW_MS,
      })
      const client = makeFakeConnection('sql-conn')
      const runQuery = jest.fn(async () => ({ rowCount: 0 }))

      await expect(pool.executeSupervisedQuery(client, sql, runQuery)).rejects.toMatchObject({
        code: 'SUITE_DB_ADMIN_FORBIDDEN_IN_SUPERVISED_MODE',
      })
      expect(runQuery).not.toHaveBeenCalled()
    })

    it('allows ordinary SELECT and DML queries and comment-only mentions of DATABASE admin', async () => {
      const context = resolveSupervisedSuiteContext(makeSupervisedEnv(), { now: () => BASE_NOW_MS })
      const { resource } = makePoolResource()
      const pool = createSupervisedSuitePool({
        context,
        resource,
        timeouts: { acquireMs: 50, verifyMs: 50, drainMs: 50 },
        now: () => BASE_NOW_MS,
      })
      const client = makeFakeConnection('sql-safe-conn')

      for (const safeSql of [
        'SELECT 1 AS ok',
        'INSERT INTO orders (id) VALUES ($1)',
        'UPDATE orders SET total = $1 WHERE id = $2',
        'DELETE FROM order_items WHERE id = $1',
        '-- CREATE DATABASE commented_out\nSELECT 1',
        '/* DROP /* DATABASE */ nested */ SELECT 1',
        "SELECT 'DROP DATABASE'",
        "SELECT E'DROP DATABASE'",
        "SELECT E'DROP '\n'DATABASE'",
      ]) {
        expect(() => assertSupervisedSqlSafe(safeSql)).not.toThrow()
        const runQuery = jest.fn(async () => 'ok')
        await expect(pool.executeSupervisedQuery(client, safeSql, runQuery)).resolves.toBe('ok')
        expect(runQuery).toHaveBeenCalledWith(client, safeSql)
      }
    })
  })

  describe('4. Verified pool per-checkout identity and lease checks', () => {
    const DRIFT_CASES: ReadonlyArray<readonly [keyof LeaseManifest, string | number]> = [
      ['clusterId', 'other-cluster'],
      ['processId', 99999],
      ['processStartedAt', '2026-12-23T09:00:00.000Z'],
      ['serverVersion', '18.2'],
      ['localPort', 55433],
      ['localPortOwnerPid', 99998],
      ['databaseName', 'qa_service_charge_fedcba9876543210fedcba9876543210'],
      ['databaseOid', 99997],
      ['ownerRole', 'other_owner'],
      ['effectiveRole', 'other_worker'],
      ['runId', 'other-run'],
      ['leaseId', 'other-lease'],
    ]

    it.each(DRIFT_CASES)('rejects 1st checkout when %s drifts and releases client once', async (field, driftedValue) => {
      const context = resolveSupervisedSuiteContext(makeSupervisedEnv(), { now: () => BASE_NOW_MS })
      const drifted: PhysicalEvidence = { ...makeValidLease(), [field]: driftedValue }
      const { resource, releases } = makePoolResource({
        inspect: jest.fn(async () => drifted),
      })
      const pool = createSupervisedSuitePool({
        context,
        resource,
        timeouts: { acquireMs: 50, verifyMs: 50, drainMs: 50 },
        now: () => BASE_NOW_MS,
      })
      const work = jest.fn(async () => 'should-not-run')

      await expect(pool.withClient(work)).rejects.toThrow()
      expect(resource.inspect).toHaveBeenCalledTimes(1)
      expect(work).not.toHaveBeenCalled()
      expect(releases).toHaveLength(1)
    })

    it('invokes inspect on every checkout and rejects drift on 2nd checkout', async () => {
      const context = resolveSupervisedSuiteContext(makeSupervisedEnv(), { now: () => BASE_NOW_MS })
      let inspectCount = 0
      const { resource, releases } = makePoolResource({
        inspect: jest.fn(async (): Promise<PhysicalEvidence> => {
          inspectCount += 1
          return inspectCount === 1
            ? { ...makeValidLease() }
            : { ...makeValidLease(), databaseOid: CREATED_DB_OID + 1 }
        }),
      })
      const pool = createSupervisedSuitePool({
        context,
        resource,
        timeouts: { acquireMs: 50, verifyMs: 50, drainMs: 50 },
        now: () => BASE_NOW_MS,
      })
      const work = jest.fn(async () => 'ok')

      await expect(pool.withClient(work)).resolves.toBe('ok')
      await expect(pool.withClient(work)).rejects.toThrow()

      expect(resource.inspect).toHaveBeenCalledTimes(2)
      expect(work).toHaveBeenCalledTimes(1)
      expect(releases).toHaveLength(2)
    })

    it('rejects pre-checkout and post-inspect lease expiry while releasing acquired client once', async () => {
      const context = resolveSupervisedSuiteContext(makeSupervisedEnv(), { now: () => BASE_NOW_MS })
      const expiresAtMs = Date.parse(FUTURE_EXPIRY_ISO)

      const expiredPoolParts = makePoolResource()
      const expiredPool = createSupervisedSuitePool({
        context,
        resource: expiredPoolParts.resource,
        timeouts: { acquireMs: 50, verifyMs: 50, drainMs: 50 },
        now: () => expiresAtMs,
      })
      expect(expiredPool.isAdmissionClosed()).toBe(true)
      const workPre = jest.fn(async () => 'nope')
      await expect(expiredPool.withClient(workPre)).rejects.toMatchObject({ code: 'SUPERVISED_LEASE_EXPIRED' })
      await expect(expiredPool.withClient(workPre)).rejects.toMatchObject({ code: 'SUPERVISED_LEASE_EXPIRED' })
      const expiredQuery = jest.fn(async () => 'nope')
      await expect(
        expiredPool.executeSupervisedQuery(makeFakeConnection('exp-conn'), 'SELECT 1', expiredQuery),
      ).rejects.toMatchObject({ code: 'SUPERVISED_LEASE_EXPIRED' })
      expect(expiredPool.isAdmissionClosed()).toBe(true)
      expect(expiredPoolParts.resource.acquire).not.toHaveBeenCalled()
      expect(workPre).not.toHaveBeenCalled()
      expect(expiredQuery).not.toHaveBeenCalled()

      let currentNow = BASE_NOW_MS
      const postInspectParts = makePoolResource({
        inspect: jest.fn(async () => {
          currentNow = expiresAtMs + 1
          return { ...makeValidLease() }
        }),
      })
      const postInspectPool = createSupervisedSuitePool({
        context,
        resource: postInspectParts.resource,
        timeouts: { acquireMs: 50, verifyMs: 50, drainMs: 50 },
        now: () => currentNow,
      })
      const workPost = jest.fn(async () => 'nope')
      await expect(postInspectPool.withClient(workPost)).rejects.toMatchObject({ code: 'SUPERVISED_LEASE_EXPIRED' })
      await expect(postInspectPool.withClient(workPost)).rejects.toMatchObject({ code: 'SUPERVISED_LEASE_EXPIRED' })
      expect(postInspectPool.isAdmissionClosed()).toBe(true)
      expect(workPost).not.toHaveBeenCalled()
      expect(postInspectParts.releases).toHaveLength(1)
    })

    it('rejects pre-aborted signal, mid-inspect abort, and stopAdmission without calling work', async () => {
      const context = resolveSupervisedSuiteContext(makeSupervisedEnv(), { now: () => BASE_NOW_MS })

      const preAborted = new AbortController()
      preAborted.abort()
      const preParts = makePoolResource()
      const prePool = createSupervisedSuitePool({
        context,
        resource: preParts.resource,
        timeouts: { acquireMs: 50, verifyMs: 50, drainMs: 50 },
        signal: preAborted.signal,
        now: () => BASE_NOW_MS,
      })
      expect(prePool.isAdmissionClosed()).toBe(true)
      const preWork = jest.fn(async () => 'nope')
      await expect(prePool.withClient(preWork)).rejects.toMatchObject({ code: 'SUPERVISED_RUN_CANCELLED' })
      const preQuery = jest.fn(async () => 'nope')
      await expect(
        prePool.executeSupervisedQuery(makeFakeConnection('abort-conn'), 'SELECT 1', preQuery),
      ).rejects.toMatchObject({ code: 'SUPERVISED_RUN_CANCELLED' })
      expect(preParts.resource.acquire).not.toHaveBeenCalled()
      expect(preWork).not.toHaveBeenCalled()
      expect(preQuery).not.toHaveBeenCalled()

      const midController = new AbortController()
      const midParts = makePoolResource({
        inspect: jest.fn(async () => {
          midController.abort()
          return { ...makeValidLease() }
        }),
      })
      const midPool = createSupervisedSuitePool({
        context,
        resource: midParts.resource,
        timeouts: { acquireMs: 50, verifyMs: 50, drainMs: 50 },
        signal: midController.signal,
        now: () => BASE_NOW_MS,
      })
      const midWork = jest.fn(async () => 'nope')
      await expect(midPool.withClient(midWork)).rejects.toMatchObject({ code: 'SUPERVISED_RUN_CANCELLED' })
      expect(midWork).not.toHaveBeenCalled()
      expect(midParts.releases).toHaveLength(1)

      const closedParts = makePoolResource()
      const closedPool = createSupervisedSuitePool({
        context,
        resource: closedParts.resource,
        timeouts: { acquireMs: 50, verifyMs: 50, drainMs: 50 },
        now: () => BASE_NOW_MS,
      })
      closedPool.stopAdmission()
      expect(closedPool.isAdmissionClosed()).toBe(true)
      const closedWork = jest.fn(async () => 'nope')
      await expect(closedPool.withClient(closedWork)).rejects.toMatchObject({ code: 'SUPERVISED_ADMISSION_CLOSED' })
      expect(closedParts.resource.acquire).not.toHaveBeenCalled()
      expect(closedWork).not.toHaveBeenCalled()
    })

    it('drain() on a stuck checkout settles cleanly with acknowledged: false and activeClients >= 1', async () => {
      const context = resolveSupervisedSuiteContext(makeSupervisedEnv(), { now: () => BASE_NOW_MS })
      const stuck = deferred<void>()
      const entered = deferred<void>()
      const { resource, releases } = makePoolResource()
      const pool = createSupervisedSuitePool({
        context,
        resource,
        timeouts: { acquireMs: 50, verifyMs: 50, drainMs: 25 },
        now: () => BASE_NOW_MS,
      })

      const checkout = pool.withClient(async () => {
        entered.resolve()
        await stuck.promise
        return 'released-after-drain'
      })
      await entered.promise

      const drainStatus = await pool.drain()
      expect(drainStatus.acknowledged).toBe(false)
      expect(drainStatus.activeClients).toBeGreaterThanOrEqual(1)
      expect(pool.isAdmissionClosed()).toBe(true)

      stuck.resolve()
      await expect(checkout).resolves.toBe('released-after-drain')
      expect(releases).toHaveLength(1)
    })
  })

  describe('5. Fault injection proving zero unsafe drops and quarantine', () => {
    it('retains and quarantines with 0 drops and 0 secret echo when worker throws a secret-bearing error', async () => {
      const { hooks } = makeSyntheticHooks({
        runWorker: jest.fn(async () => {
          throw new Error(SECRET_ERROR_TEXT)
        }),
      })

      const res: Pg18CliResult = await runPg18Cli({
        argv: makeValidArgv(),
        env: {},
        deps: {
          loadPlan: async () => makePlanDoc(),
          createHooks: () => hooks,
        },
        now: () => BASE_NOW_MS,
      })

      expect(res.exitCode).toBe(1)
      expect(res.ok).toBe(false)
      expect(res.result?.disposition).toBe('retained')
      expect(res.result?.failure?.code).toBe('WORKER_FAILED')
      expect(res.quarantine.quarantined).toBe(true)
      expect(hooks.dropDatabase).not.toHaveBeenCalled()
      expectNoSecrets(res)
    })

    it('quarantines with 0 drops on incomplete drain, throwing drain, and timed-out drain', async () => {
      const incomplete = makeSyntheticHooks({
        drain: jest.fn(async (): Promise<DrainObservation> => ({ acknowledged: false, activeClients: 1 })),
      })
      const incompleteRes = await runPg18Cli({
        argv: makeValidArgv(),
        env: {},
        deps: { loadPlan: async () => makePlanDoc(), createHooks: () => incomplete.hooks },
        now: () => BASE_NOW_MS,
      })
      expect(incompleteRes.exitCode).toBe(1)
      expect(incompleteRes.drainCompleted).toBe(false)
      expect(incompleteRes.quarantine.quarantined).toBe(true)
      expect(incomplete.hooks.dropDatabase).not.toHaveBeenCalled()

      const throwing = makeSyntheticHooks({
        drain: jest.fn(async (): Promise<DrainObservation> => {
          throw new Error(SECRET_ERROR_TEXT)
        }),
      })
      const throwingRes = await runPg18Cli({
        argv: makeValidArgv(),
        env: {},
        deps: { loadPlan: async () => makePlanDoc(), createHooks: () => throwing.hooks },
        now: () => BASE_NOW_MS,
      })
      expect(throwingRes.exitCode).toBe(1)
      expect(throwingRes.drainCompleted).toBe(false)
      expect(throwingRes.quarantine.quarantined).toBe(true)
      expect(throwing.hooks.dropDatabase).not.toHaveBeenCalled()
      expectNoSecrets(throwingRes)

      const hangDrain = deferred<DrainObservation>()
      const timedOut = makeSyntheticHooks({
        drain: jest.fn(() => hangDrain.promise),
      })
      const fastDrainPlan = makePlanDoc({
        plan: makePlan({
          timeouts: {
            overallMs: 500,
            acquireMs: 100,
            verifyMs: 100,
            createMs: 100,
            workerMs: 100,
            drainMs: 30,
            cleanupMs: 100,
          },
        }),
      })
      const timedOutRes = await runPg18Cli({
        argv: makeValidArgv(),
        env: {},
        deps: { loadPlan: async () => fastDrainPlan, createHooks: () => timedOut.hooks },
        now: () => BASE_NOW_MS,
      })
      hangDrain.resolve({ acknowledged: true, activeClients: 0 })
      expect(timedOutRes.exitCode).toBe(1)
      expect(timedOutRes.drainCompleted).toBe(false)
      expect(timedOutRes.quarantine.quarantined).toBe(true)
      expect(timedOut.hooks.dropDatabase).not.toHaveBeenCalled()
    })

    const round34FaultCases: ReadonlyArray<
      readonly [
        | 'drifted_oid_round3'
        | 'drifted_owner_round4'
        | 'unexpected_client_round3'
        | 'lost_admin_round3'
        | 'inactive_lease_round4'
        | 'mutated_grant_used_round4',
        SupervisionFailureCode,
      ]
    > = [
      ['drifted_oid_round3', 'TARGET_EVIDENCE_REJECTED'],
      ['drifted_owner_round4', 'TARGET_EVIDENCE_REJECTED'],
      ['unexpected_client_round3', 'TARGET_EVIDENCE_REJECTED'],
      ['lost_admin_round3', 'ADMIN_CONNECTION_LOST'],
      ['inactive_lease_round4', 'LEASE_EVIDENCE_REJECTED'],
      ['mutated_grant_used_round4', 'GRANT_EVIDENCE_REJECTED'],
    ]

    it.each(round34FaultCases)(
      'quarantines with 0 drops on Round 3/4 identity loss (%s)',
      async (fault, expectedCode) => {
        let targetCalls = 0
        let adminInspectCalls = 0
        let leaseCalls = 0
        const liveGrantRef: { current: CleanupGrant | null } = { current: null }

        const { admin, hooks } = makeSyntheticHooks({
          inspectTarget: jest.fn(async (_admin: AdminConnection, name: string): Promise<TargetDatabaseObservation> => {
            targetCalls += 1
            if (fault === 'drifted_oid_round3' && targetCalls === 2) {
              return makeTargetObservation(name, { databaseOid: CREATED_DB_OID + 10 })
            }
            if (fault === 'unexpected_client_round3' && targetCalls === 2) {
              return makeTargetObservation(name, { unexpectedClientCount: 1 })
            }
            if (fault === 'drifted_owner_round4' && targetCalls === 3) {
              return makeTargetObservation(name, { ownerRole: 'drifted_owner' })
            }
            if (fault === 'mutated_grant_used_round4' && targetCalls === 3 && liveGrantRef.current !== null) {
              liveGrantRef.current.used = true
            }
            return makeTargetObservation(name)
          }),
          inspectAdmin: jest.fn(async (): Promise<AdminObservation> => {
            adminInspectCalls += 1
            if (fault === 'lost_admin_round3' && adminInspectCalls === 3) {
              admin.lose()
            }
            return makeAdminObservation()
          }),
          observeLease: jest.fn(async (): Promise<LeaseObservation> => {
            leaseCalls += 1
            if (fault === 'inactive_lease_round4' && leaseCalls === 4) {
              return makeLeaseObservation({ active: false })
            }
            return makeLeaseObservation()
          }),
          requestCleanupGrant: jest.fn(async (target: CleanupTarget): Promise<CleanupGrant> => {
            liveGrantRef.current = makeGrant(target)
            return liveGrantRef.current
          }),
        })

        const res = await runPg18Cli({
          argv: makeValidArgv(),
          env: {},
          deps: { loadPlan: async () => makePlanDoc(), createHooks: () => hooks },
          now: () => BASE_NOW_MS,
        })

        expect(res.exitCode).toBe(1)
        expect(res.ok).toBe(false)
        expect(res.quarantine.quarantined).toBe(true)
        expect(res.result?.disposition).toBe('retained')
        expect(res.result?.failure?.code).toBe(expectedCode)
        expect(hooks.dropDatabase).not.toHaveBeenCalled()
      },
    )

    it('marks ambiguous and quarantines with 0 drops when createDatabase throws', async () => {
      const { hooks } = makeSyntheticHooks({
        createDatabase: jest.fn(async () => {
          throw new Error(SECRET_ERROR_TEXT)
        }),
      })

      const res = await runPg18Cli({
        argv: makeValidArgv(),
        env: {},
        deps: { loadPlan: async () => makePlanDoc(), createHooks: () => hooks },
        now: () => BASE_NOW_MS,
      })

      expect(res.exitCode).toBe(1)
      expect(res.result?.disposition).toBe('ambiguous')
      expect(res.result?.failure?.code).toBe('CREATE_UNRESOLVED')
      expect(res.quarantine.quarantined).toBe(true)
      expect(hooks.dropDatabase).not.toHaveBeenCalled()
      expectNoSecrets(res)
    })

    it('calls dropDatabase exactly once (0 retries) and marks ambiguous when dropDatabase throws', async () => {
      const { hooks } = makeSyntheticHooks({
        dropDatabase: jest.fn(async () => {
          throw new Error(SECRET_ERROR_TEXT)
        }),
      })

      const res = await runPg18Cli({
        argv: makeValidArgv(),
        env: {},
        deps: { loadPlan: async () => makePlanDoc(), createHooks: () => hooks },
        now: () => BASE_NOW_MS,
      })

      expect(res.exitCode).toBe(1)
      expect(res.result?.disposition).toBe('ambiguous')
      expect(res.result?.failure?.code).toBe('DROP_UNRESOLVED')
      expect(res.result?.cleanupExecuted).toBe(false)
      expect(res.quarantine.quarantined).toBe(true)
      expect(hooks.dropDatabase).toHaveBeenCalledTimes(1)
      expectNoSecrets(res)
    })
  })

  describe('6. Expiry and cancellation lifecycle', () => {
    it('refuses pre-admission expired lease with exitCode 1, expired: true, and zero hooks called', async () => {
      const createHooks = jest.fn((): SupervisorHooks => makeSyntheticHooks().hooks)
      const res = await runPg18Cli({
        argv: makeValidArgv(),
        env: {},
        deps: {
          loadPlan: async () => makePlanDoc({ leaseExpiresAt: PAST_EXPIRY_ISO }),
          createHooks,
        },
        now: () => BASE_NOW_MS,
      })

      expect(res.exitCode).toBe(1)
      expect(res.ok).toBe(false)
      expect(res.expired).toBe(true)
      expect(res.cancelled).toBe(false)
      expect(res.failure?.code).toBe('LEASE_EXPIRED')
      expect(createHooks).not.toHaveBeenCalled()
    })

    it('refuses pre-admission aborted signal with exitCode 1, cancelled: true, and zero hooks called', async () => {
      const controller = new AbortController()
      controller.abort()
      const createHooks = jest.fn((): SupervisorHooks => makeSyntheticHooks().hooks)
      const res = await runPg18Cli({
        argv: makeValidArgv(),
        env: {},
        deps: {
          loadPlan: async () => makePlanDoc(),
          createHooks,
        },
        signal: controller.signal,
        now: () => BASE_NOW_MS,
      })

      expect(res.exitCode).toBe(1)
      expect(res.ok).toBe(false)
      expect(res.cancelled).toBe(true)
      expect(res.expired).toBe(false)
      expect(res.failure?.code).toBe('RUN_CANCELLED')
      expect(createHooks).not.toHaveBeenCalled()
    })

    it('orders stopAdmission, deduplicated cancelWorker 1x, and drain 1x before worker rejection leaves', async () => {
      const events: string[] = []
      const controller = new AbortController()
      const workerSignalRef: { current: AbortSignal | null } = { current: null }

      const cancelWorker = jest.fn(async () => {
        events.push('cancelWorker:start')
        await delayMs(5)
        events.push('cancelWorker:end')
      })
      const stopAdmission = jest.fn(() => {
        events.push('stopAdmission')
      })

      const { hooks } = makeSyntheticHooks({
        runWorker: jest.fn(async () => {
          events.push('worker:start')
          await new Promise<void>((resolve) => {
            const sig = workerSignalRef.current
            if (sig?.aborted) {
              resolve()
              return
            }
            sig?.addEventListener('abort', () => resolve(), { once: true })
            setTimeout(() => controller.abort(), 5)
          })
        }),
        drain: jest.fn(async (): Promise<DrainObservation> => {
          events.push('drain:start')
          await delayMs(5)
          events.push('drain:end')
          return { acknowledged: true, activeClients: 0 }
        }),
        releaseAdmin: jest.fn(async () => {
          events.push('releaseAdmin')
        }),
      })

      const res = await runPg18Cli({
        argv: makeValidArgv(),
        env: {},
        deps: {
          loadPlan: async () => makePlanDoc(),
          createHooks: (context) => {
            workerSignalRef.current = context.signal
            return hooks
          },
          cancelWorker,
          stopAdmission,
        },
        signal: controller.signal,
        now: () => BASE_NOW_MS,
      })

      expect(res.exitCode).toBe(1)
      expect(res.cancelled).toBe(true)
      expect(res.expired).toBe(false)
      expect(res.admissionStopped).toBe(true)
      expect(res.workerCancelled).toBe(true)
      expect(res.drainCompleted).toBe(true)
      expect(res.quarantine.quarantined).toBe(true)
      expect(res.result?.disposition).toBe('retained')
      expect(stopAdmission).toHaveBeenCalledTimes(1)
      expect(cancelWorker).toHaveBeenCalledTimes(1)
      expect(hooks.drain).toHaveBeenCalledTimes(1)
      expect(hooks.dropDatabase).not.toHaveBeenCalled()

      expect(events.indexOf('stopAdmission')).toBeGreaterThanOrEqual(0)
      expect(events.indexOf('stopAdmission')).toBeLessThan(events.indexOf('cancelWorker:start'))
      expect(events.indexOf('cancelWorker:start')).toBeLessThan(events.indexOf('cancelWorker:end'))
      expect(events.indexOf('cancelWorker:end')).toBeLessThan(events.indexOf('drain:start'))
      expect(events.indexOf('drain:start')).toBeLessThan(events.indexOf('drain:end'))
      expect(events.indexOf('drain:end')).toBeLessThan(events.indexOf('releaseAdmin'))
    })

    it('stops admission, cancels worker 1x, drains 1x, and quarantines on mid-worker lease expiry', async () => {
      const events: string[] = []
      const workerSignalRef: { current: AbortSignal | null } = { current: null }
      const soonExpiryIso = new Date(Date.now() + 350).toISOString()
      const expiryPlanDoc = makePlanDoc({
        leaseExpiresAt: soonExpiryIso,
        plan: makePlan({
          timeouts: {
            overallMs: 8000,
            acquireMs: 500,
            verifyMs: 500,
            createMs: 500,
            workerMs: 5000,
            drainMs: 500,
            cleanupMs: 500,
          },
        }),
      })

      const cancelWorker = jest.fn(async () => {
        events.push('cancelWorker:start')
        await delayMs(5)
        events.push('cancelWorker:end')
      })
      const stopAdmission = jest.fn(() => {
        events.push('stopAdmission')
      })

      const { hooks } = makeSyntheticHooks({
        runWorker: jest.fn(async () => {
          await new Promise<void>((resolve) => {
            const sig = workerSignalRef.current
            if (sig?.aborted) {
              resolve()
              return
            }
            sig?.addEventListener('abort', () => resolve(), { once: true })
          })
        }),
        drain: jest.fn(async (): Promise<DrainObservation> => {
          events.push('drain:start')
          await delayMs(5)
          events.push('drain:end')
          return { acknowledged: true, activeClients: 0 }
        }),
        releaseAdmin: jest.fn(async () => {
          events.push('releaseAdmin')
        }),
      })

      const res = await runPg18Cli({
        argv: makeValidArgv(),
        env: {},
        deps: {
          loadPlan: async () => expiryPlanDoc,
          createHooks: (context) => {
            workerSignalRef.current = context.signal
            return hooks
          },
          cancelWorker,
          stopAdmission,
        },
      })

      expect(res.exitCode).toBe(1)
      expect(res.expired).toBe(true)
      expect(res.cancelled).toBe(false)
      expect(res.admissionStopped).toBe(true)
      expect(res.workerCancelled).toBe(true)
      expect(res.drainCompleted).toBe(true)
      expect(res.quarantine.quarantined).toBe(true)
      expect(res.result?.disposition).toBe('retained')
      expect(stopAdmission).toHaveBeenCalledTimes(1)
      expect(cancelWorker).toHaveBeenCalledTimes(1)
      expect(hooks.drain).toHaveBeenCalledTimes(1)
      expect(hooks.dropDatabase).not.toHaveBeenCalled()

      expect(events.indexOf('stopAdmission')).toBeGreaterThanOrEqual(0)
      expect(events.indexOf('stopAdmission')).toBeLessThan(events.indexOf('cancelWorker:start'))
      expect(events.indexOf('cancelWorker:end')).toBeLessThan(events.indexOf('drain:start'))
      expect(events.indexOf('drain:end')).toBeLessThan(events.indexOf('releaseAdmin'))
    })

    it('records drainCompleted: false and quarantines with 0 drops when mid-worker cancel hits a failed drain', async () => {
      const controller = new AbortController()
      const workerSignalRef: { current: AbortSignal | null } = { current: null }
      const cancelWorker = jest.fn(async () => undefined)

      const { hooks } = makeSyntheticHooks({
        runWorker: jest.fn(async () => {
          await new Promise<void>((resolve) => {
            workerSignalRef.current?.addEventListener('abort', () => resolve(), { once: true })
            controller.abort()
          })
        }),
        drain: jest.fn(async (): Promise<DrainObservation> => ({ acknowledged: false, activeClients: 2 })),
      })

      const res = await runPg18Cli({
        argv: makeValidArgv(),
        env: {},
        deps: {
          loadPlan: async () => makePlanDoc(),
          createHooks: (context) => {
            workerSignalRef.current = context.signal
            return hooks
          },
          cancelWorker,
        },
        signal: controller.signal,
        now: () => BASE_NOW_MS,
      })

      expect(res.exitCode).toBe(1)
      expect(res.cancelled).toBe(true)
      expect(res.admissionStopped).toBe(true)
      expect(res.workerCancelled).toBe(true)
      expect(res.drainCompleted).toBe(false)
      expect(res.quarantine.quarantined).toBe(true)
      expect(cancelWorker).toHaveBeenCalledTimes(1)
      expect(hooks.dropDatabase).not.toHaveBeenCalled()
    })

    it('records real drainCompleted: true yet refuses drop when cancel arrives during normal drain()', async () => {
      const controller = new AbortController()
      const { hooks } = makeSyntheticHooks({
        drain: jest.fn(async (): Promise<DrainObservation> => {
          controller.abort()
          return { acknowledged: true, activeClients: 0 }
        }),
      })

      const res = await runPg18Cli({
        argv: makeValidArgv(),
        env: {},
        deps: {
          loadPlan: async () => makePlanDoc(),
          createHooks: () => hooks,
        },
        signal: controller.signal,
        now: () => BASE_NOW_MS,
      })

      expect(res.exitCode).toBe(1)
      expect(res.cancelled).toBe(true)
      expect(res.admissionStopped).toBe(true)
      expect(res.drainCompleted).toBe(true)
      expect(res.quarantine.quarantined).toBe(true)
      expect(hooks.requestCleanupGrant).not.toHaveBeenCalled()
      expect(hooks.dropDatabase).not.toHaveBeenCalled()
    })
  })

  describe('7. createLocalPg18DriverHooks fault injection with synthetic PgDriverClient', () => {
    function makeDriverBaseOptions(
      createClient: () => PgDriverClient,
      overrides: Partial<Parameters<typeof createLocalPg18DriverHooks>[0]> = {},
    ): Parameters<typeof createLocalPg18DriverHooks>[0] {
      return {
        plan: makePlan(),
        host: '127.0.0.1',
        port: LOCAL_PORT,
        adminDatabase: ADMIN_DB,
        adminUser: ADMIN_ROLE,
        workerUser: WORKER_ROLE,
        leaseExpiresAt: FUTURE_EXPIRY_ISO,
        suite: DEFAULT_SUITE,
        tz: 'UTC',
        baseEnv: { PATH: '/usr/bin' },
        createClient,
        observeSource: async () => makeSourceObservation(),
        observeLease: async () => makeLeaseObservation(),
        observeInstance: async () => makeInstanceObservation(),
        requestCleanupGrant: async (target) => makeGrant(target),
        runWorker: async () => undefined,
        ...overrides,
      }
    }

    const invalidDriverOptionCases: ReadonlyArray<readonly [string, Partial<LocalPg18DriverOptions>]> = [
      ['non-loopback 0.0.0.0', { host: '0.0.0.0' }],
      ['non-loopback domain', { host: 'db.example.com' }],
      ['port 0', { port: 0 }],
      ['port 65536', { port: 65536 }],
      ['unsafe adminDatabase identifier', { adminDatabase: 'qa_bad; DROP' }],
      ['uppercase adminUser identifier', { adminUser: 'AdminRole' }],
      ['uppercase workerUser identifier', { workerUser: 'WorkerRole' }],
      ['unsafe expectedOwnerRole', { plan: makePlan({ expectedOwnerRole: 'Bad_Owner' }) }],
      ['unlisted suite', { suite: 'src/lib/pos/__tests__/not-listed.pg.test.ts' }],
    ]

    it.each(invalidDriverOptionCases)('rejects %s before any client is created', (_label, overrides) => {
      const driver = makeFakePgDriver(() => [])
      expect(() =>
        createLocalPg18DriverHooks(makeDriverBaseOptions(driver.createClient, overrides)),
      ).toThrow()
      expect(driver.createClient).not.toHaveBeenCalled()
    })

    it('executes exact 1 CREATE DATABASE and 1 DROP DATABASE through superviseRestaurant019 with canonical privileges', async () => {
      const observedWorkerEnvRef: { current: Record<string, string> | null } = { current: null }
      const driver = makeFakePgDriver((sql) => {
        if (sql.includes('pg_backend_pid')) return [{ pid: 9001 }]
        if (sql.includes('AS present FROM pg_stat_activity')) return [{ present: 1 }]
        if (sql.includes('current_database() AS name')) return [{ name: ADMIN_DB, oid: ADMIN_DB_OID }]
        if (sql.includes('current_user AS role')) return [{ role: ADMIN_ROLE }]
        if (sql === 'SHOW server_version') return [{ server_version: SERVER_VERSION }]
        if (sql.includes('has_database_privilege')) {
          return [{
            p_connect: true,
            p_create: true,
            p_temp: true,
            rolsuper: false,
            rolcreaterole: false,
            rolcreatedb: true,
          }]
        }
        if (sql.includes('AS present FROM pg_database')) return [{ present: 0 }]
        if (sql.includes('pg_get_userbyid(datdba)')) return [{ oid: CREATED_DB_OID, owner: OWNER_ROLE }]
        if (sql.includes('AS active FROM pg_stat_activity')) return [{ active: 0 }]
        return []
      })

      const hooks = createLocalPg18DriverHooks(
        makeDriverBaseOptions(driver.createClient, {
          runWorker: async (_lease, workerEnv) => {
            observedWorkerEnvRef.current = workerEnv
          },
        }),
      )

      const res = await superviseRestaurant019({ plan: makePlan(), hooks })

      expect(res.ok).toBe(true)
      expect(res.disposition).toBe('dropped')
      expect(res.cleanupExecuted).toBe(true)
      expect(res.adminReleased).toBe(true)
      expect(driver.connect).toHaveBeenCalledTimes(1)
      expect(driver.end).toHaveBeenCalledTimes(1)
      expect(observedWorkerEnvRef.current).not.toBeNull()
      expect(observedWorkerEnvRef.current?.[SUPERVISED_ENV_KEYS.SUPERVISED]).toBe('1')

      const createQueries = driver.queries.filter((q) => q.sql.startsWith('CREATE DATABASE '))
      const dropQueries = driver.queries.filter((q) => q.sql.startsWith('DROP DATABASE '))
      expect(createQueries).toHaveLength(1)
      expect(createQueries[0]?.sql).toBe(
        `CREATE DATABASE "${res.databaseName}" OWNER "${OWNER_ROLE}" TEMPLATE template0`,
      )
      expect(dropQueries).toHaveLength(1)
      expect(dropQueries[0]?.sql).toBe(`DROP DATABASE "${res.databaseName}"`)
    })

    it('refuses unissued grantId, mismatched target grant, and grant replay without unauthorized DROP SQL', async () => {
      const driver = makeFakePgDriver((sql) => {
        if (sql.includes('pg_backend_pid')) return [{ pid: 9001 }]
        if (sql.includes('AS present FROM pg_stat_activity')) return [{ present: 1 }]
        if (sql.includes('current_database() AS name')) return [{ name: ADMIN_DB, oid: ADMIN_DB_OID }]
        if (sql.includes('current_user AS role')) return [{ role: ADMIN_ROLE }]
        if (sql === 'SHOW server_version') return [{ server_version: SERVER_VERSION }]
        if (sql.includes('has_database_privilege')) {
          return [{
            p_connect: true,
            p_create: true,
            p_temp: true,
            rolsuper: false,
            rolcreaterole: false,
            rolcreatedb: true,
          }]
        }
        if (sql.includes('pg_get_userbyid(datdba)')) return [{ oid: CREATED_DB_OID, owner: OWNER_ROLE }]
        return []
      })

      const hooks = createLocalPg18DriverHooks(makeDriverBaseOptions(driver.createClient))
      const admin = await hooks.acquireAdmin()
      const target = await hooks.captureDatabase(admin, GENERATED_DB)

      await expect(hooks.dropDatabase(admin, target, 'unissued-grant-id')).rejects.toThrow()
      expect(driver.queries.filter((q) => q.sql.startsWith('DROP DATABASE '))).toHaveLength(0)

      await hooks.requestCleanupGrant({
        runId: RUN_ID,
        leaseId: LEASE_ID,
        clusterId: CLUSTER_ID,
        databaseName: target.databaseName,
        databaseOid: target.databaseOid,
        ownerRole: target.ownerRole,
      })

      await expect(
        hooks.dropDatabase(admin, { ...target, databaseOid: CREATED_DB_OID + 1 }, GRANT_ID),
      ).rejects.toThrow()
      expect(driver.queries.filter((q) => q.sql.startsWith('DROP DATABASE '))).toHaveLength(0)

      await hooks.dropDatabase(admin, target, GRANT_ID)
      expect(driver.queries.filter((q) => q.sql.startsWith('DROP DATABASE '))).toHaveLength(1)

      await expect(hooks.dropDatabase(admin, target, GRANT_ID)).rejects.toThrow()
      expect(driver.queries.filter((q) => q.sql.startsWith('DROP DATABASE '))).toHaveLength(1)
    })

    it('refuses cleanup grant when boundDatabase has not been captured with 0 DROP DATABASE queries', async () => {
      const driver = makeFakePgDriver(() => [])
      const hooks = createLocalPg18DriverHooks(makeDriverBaseOptions(driver.createClient))
      const admin = await hooks.acquireAdmin()
      const target: CreatedDatabaseEvidence = {
        databaseName: GENERATED_DB,
        databaseOid: CREATED_DB_OID,
        ownerRole: OWNER_ROLE,
      }

      await hooks.requestCleanupGrant({
        runId: RUN_ID,
        leaseId: LEASE_ID,
        clusterId: CLUSTER_ID,
        databaseName: target.databaseName,
        databaseOid: target.databaseOid,
        ownerRole: target.ownerRole,
      })

      await expect(hooks.dropDatabase(admin, target, GRANT_ID)).rejects.toThrow()
      expect(driver.queries.filter((q) => q.sql.startsWith('DROP DATABASE '))).toHaveLength(0)
    })

    const mismatchedGrantCases: ReadonlyArray<readonly [string, Partial<CleanupGrant>]> = [
      ['mismatched runId', { runId: 'other-run' }],
      ['mismatched leaseId', { leaseId: 'other-lease' }],
      ['mismatched clusterId', { clusterId: 'other-cluster' }],
      ['mismatched databaseName', { databaseName: 'qa_service_charge_fedcba9876543210fedcba9876543210' }],
      ['mismatched ownerRole', { ownerRole: 'other_owner' }],
      ['mismatched scope', { scope: 'other_scope' as unknown as CleanupGrant['scope'] }],
      ['unauthorized grant', { authorized: false }],
      ['already used grant', { used: true }],
      ['blank grantId', { grantId: '   ' }],
    ]

    it.each(mismatchedGrantCases)(
      'refuses cleanup grant with %s and executes 0 DROP DATABASE queries',
      async (_label, grantOverride) => {
        const driver = makeFakePgDriver((sql) => {
          if (sql.includes('pg_get_userbyid(datdba)')) return [{ oid: CREATED_DB_OID, owner: OWNER_ROLE }]
          return []
        })
        const hooks = createLocalPg18DriverHooks(
          makeDriverBaseOptions(driver.createClient, {
            requestCleanupGrant: async (cleanupTarget) => ({
              ...makeGrant(cleanupTarget),
              ...grantOverride,
            }),
          }),
        )
        const admin = await hooks.acquireAdmin()
        const target = await hooks.captureDatabase(admin, GENERATED_DB)

        const returnedGrant = await hooks.requestCleanupGrant({
          runId: RUN_ID,
          leaseId: LEASE_ID,
          clusterId: CLUSTER_ID,
          databaseName: target.databaseName,
          databaseOid: target.databaseOid,
          ownerRole: target.ownerRole,
        })

        await expect(hooks.dropDatabase(admin, target, returnedGrant?.grantId ?? GRANT_ID)).rejects.toThrow()
        expect(driver.queries.filter((q) => q.sql.startsWith('DROP DATABASE '))).toHaveLength(0)
      },
    )

    it('rejects silent backend PID change on a 2nd inspectAdmin call with 0 DROP DATABASE queries', async () => {
      let pidCallCount = 0
      const driver = makeFakePgDriver((sql) => {
        if (sql.includes('pg_backend_pid')) {
          pidCallCount += 1
          return [{ pid: pidCallCount === 1 ? 9001 : 9002 }]
        }
        if (sql.includes('AS present FROM pg_stat_activity')) return [{ present: 1 }]
        if (sql.includes('current_database() AS name')) return [{ name: ADMIN_DB, oid: ADMIN_DB_OID }]
        if (sql.includes('current_user AS role')) return [{ role: ADMIN_ROLE }]
        if (sql === 'SHOW server_version') return [{ server_version: SERVER_VERSION }]
        if (sql.includes('has_database_privilege')) {
          return [{
            p_connect: true,
            p_create: true,
            p_temp: true,
            rolsuper: false,
            rolcreaterole: false,
            rolcreatedb: true,
          }]
        }
        return []
      })

      const hooks = createLocalPg18DriverHooks(makeDriverBaseOptions(driver.createClient))
      const admin = await hooks.acquireAdmin()
      await expect(hooks.inspectAdmin(admin)).resolves.toMatchObject({ databaseName: ADMIN_DB })
      await expect(hooks.inspectAdmin(admin)).rejects.toThrow()
      expect(driver.queries.filter((q) => q.sql.startsWith('DROP DATABASE '))).toHaveLength(0)
    })

    it('rejects NaN OID and NaN active client counts with 0 DROP DATABASE queries', async () => {
      const nanAdminOidDriver = makeFakePgDriver((sql) => {
        if (sql.includes('pg_backend_pid')) return [{ pid: 9001 }]
        if (sql.includes('AS present FROM pg_stat_activity')) return [{ present: 1 }]
        if (sql.includes('current_database() AS name')) return [{ name: ADMIN_DB, oid: Number.NaN }]
        return []
      })
      const nanAdminOidHooks = createLocalPg18DriverHooks(makeDriverBaseOptions(nanAdminOidDriver.createClient))
      const nanAdmin = await nanAdminOidHooks.acquireAdmin()
      await expect(nanAdminOidHooks.inspectAdmin(nanAdmin)).rejects.toThrow()
      expect(nanAdminOidDriver.queries.filter((q) => q.sql.startsWith('DROP DATABASE '))).toHaveLength(0)

      const nanCaptureDriver = makeFakePgDriver((sql) => {
        if (sql.includes('pg_get_userbyid(datdba)')) return [{ oid: Number.NaN, owner: OWNER_ROLE }]
        return []
      })
      const nanCaptureHooks = createLocalPg18DriverHooks(makeDriverBaseOptions(nanCaptureDriver.createClient))
      const nanCaptureAdmin = await nanCaptureHooks.acquireAdmin()
      await expect(nanCaptureHooks.captureDatabase(nanCaptureAdmin, GENERATED_DB)).rejects.toThrow()
      expect(nanCaptureDriver.queries.filter((q) => q.sql.startsWith('DROP DATABASE '))).toHaveLength(0)

      const nanActiveDriver = makeFakePgDriver((sql) => {
        if (sql.includes('pg_backend_pid')) return [{ pid: 9001 }]
        if (sql.includes('AS present FROM pg_stat_activity')) return [{ present: 1 }]
        if (sql.includes('current_database() AS name')) return [{ name: ADMIN_DB, oid: ADMIN_DB_OID }]
        if (sql.includes('current_user AS role')) return [{ role: ADMIN_ROLE }]
        if (sql === 'SHOW server_version') return [{ server_version: SERVER_VERSION }]
        if (sql.includes('has_database_privilege')) {
          return [{
            p_connect: true,
            p_create: true,
            p_temp: true,
            rolsuper: false,
            rolcreaterole: false,
            rolcreatedb: true,
          }]
        }
        if (sql.includes('pg_get_userbyid(datdba)')) return [{ oid: CREATED_DB_OID, owner: OWNER_ROLE }]
        if (sql.includes('AS active FROM pg_stat_activity')) return [{ active: Number.NaN }]
        return []
      })
      const nanActiveHooks = createLocalPg18DriverHooks(makeDriverBaseOptions(nanActiveDriver.createClient))
      const nanActiveAdmin = await nanActiveHooks.acquireAdmin()
      await nanActiveHooks.inspectAdmin(nanActiveAdmin)
      await nanActiveHooks.captureDatabase(nanActiveAdmin, GENERATED_DB)
      await expect(nanActiveHooks.inspectTarget(nanActiveAdmin, GENERATED_DB)).rejects.toThrow()
      await expect(nanActiveHooks.drain()).resolves.toEqual({ acknowledged: false, activeClients: 1 })
      expect(nanActiveDriver.queries.filter((q) => q.sql.startsWith('DROP DATABASE '))).toHaveLength(0)
    })

    it.each(['unexpected_client', 'drifted_oid'] as const)(
      'stops cleanup with 0 DROP DATABASE queries on %s at inspectTarget',
      async (fault) => {
        let workerDone = false
        const driver = makeFakePgDriver((sql) => {
          if (sql.includes('pg_backend_pid')) return [{ pid: 9001 }]
          if (sql.includes('AS present FROM pg_stat_activity')) return [{ present: 1 }]
          if (sql.includes('current_database() AS name')) return [{ name: ADMIN_DB, oid: ADMIN_DB_OID }]
          if (sql.includes('current_user AS role')) return [{ role: ADMIN_ROLE }]
          if (sql === 'SHOW server_version') return [{ server_version: SERVER_VERSION }]
          if (sql.includes('has_database_privilege')) {
            return [{
              p_connect: true,
              p_create: true,
              p_temp: true,
              rolsuper: false,
              rolcreaterole: false,
              rolcreatedb: true,
            }]
          }
          if (sql.includes('AS present FROM pg_database')) return [{ present: 0 }]
          if (sql.includes('pg_get_userbyid(datdba)')) {
            return [{
              oid: fault === 'drifted_oid' && workerDone ? CREATED_DB_OID + 77 : CREATED_DB_OID,
              owner: OWNER_ROLE,
            }]
          }
          if (sql.includes('AS active FROM pg_stat_activity')) {
            return [{ active: fault === 'unexpected_client' && workerDone ? 1 : 0 }]
          }
          return []
        })

        const hooks = createLocalPg18DriverHooks(
          makeDriverBaseOptions(driver.createClient, {
            runWorker: async () => {
              workerDone = true
            },
            drainWorker: async () => ({ acknowledged: true, activeClients: 0 }),
          }),
        )

        const res = await superviseRestaurant019({ plan: makePlan(), hooks })

        expect(res.ok).toBe(false)
        expect(res.disposition).toBe('retained')
        expect(res.failure?.code).toBe('TARGET_EVIDENCE_REJECTED')
        expect(driver.queries.filter((q) => q.sql.startsWith('DROP DATABASE '))).toHaveLength(0)
      },
    )
  })

  describe('8. Supervised env markers and createSupervisedPgPool facade (Codex P1 #1)', () => {
    interface FakeSupervisedPoolIdentity {
      cluster_id: string
      server_version: string
      process_started_at: string
      local_port: number
      database_name: string
      database_oid: number
      owner_role: string
      effective_role: string
    }

    function makeValidIdentityRow(
      overrides: Partial<FakeSupervisedPoolIdentity> = {},
    ): FakeSupervisedPoolIdentity {
      return {
        cluster_id: CLUSTER_ID,
        server_version: SERVER_VERSION,
        process_started_at: PROCESS_STARTED_AT,
        local_port: LOCAL_PORT,
        database_name: GENERATED_DB,
        database_oid: CREATED_DB_OID,
        owner_role: OWNER_ROLE,
        effective_role: WORKER_ROLE,
        ...overrides,
      }
    }

    function isSupervisedIdentitySql(sql: string): boolean {
      return (
        sql.includes('pg_control_system') &&
        sql.includes('pg_postmaster_start_time') &&
        sql.includes('inet_server_port') &&
        sql.includes('pg_get_userbyid')
      )
    }

    function makeFakeSupervisedPool(options?: {
      identity?: FakeSupervisedPoolIdentity | (() => FakeSupervisedPoolIdentity)
      onQuery?: (
        queryTextOrConfig: string | QueryConfig,
        values?: unknown[],
      ) => QueryResultRow[]
      events?: string[]
    }) {
      const capturedConfigs: PoolConfig[] = []
      const recordedQueries: Array<{ query: string | QueryConfig; values: unknown[] | undefined }> = []
      const releaseCalls: Array<boolean | Error | undefined> = []
      const identityQueries: string[] = []
      const connect = jest.fn(async (): Promise<PgPoolClientLike> => {
        const listeners: Record<'error' | 'end', Set<(...args: unknown[]) => void>> = {
          error: new Set(),
          end: new Set(),
        }
        const client: PgPoolClientLike = {
          query: async <R extends QueryResultRow = QueryResultRow>(
            queryTextOrConfig: string | QueryConfig,
            values?: unknown[],
          ): Promise<QueryResult<R>> => {
            const sql = typeof queryTextOrConfig === 'string' ? queryTextOrConfig : queryTextOrConfig.text
            if (isSupervisedIdentitySql(sql)) {
              identityQueries.push(sql)
              const row =
                typeof options?.identity === 'function'
                  ? options.identity()
                  : (options?.identity ?? makeValidIdentityRow())
              return {
                rows: [row] as unknown as R[],
                command: 'SELECT',
                rowCount: 1,
                oid: 0,
                fields: [],
              }
            }
            recordedQueries.push({ query: queryTextOrConfig, values })
            const rows = options?.onQuery ? options.onQuery(queryTextOrConfig, values) : []
            return {
              rows: rows as R[],
              command: 'SELECT',
              rowCount: rows.length,
              oid: 0,
              fields: [],
            }
          },
          release: (err?: boolean | Error): void => {
            releaseCalls.push(err)
            options?.events?.push('rawClient.release')
          },
          on: (event, listener) => {
            listeners[event].add(listener)
            return client
          },
          removeListener: (event, listener) => {
            listeners[event].delete(listener)
            return client
          },
        }
        return client
      })
      const end = jest.fn(async (): Promise<void> => {
        options?.events?.push('rawPool.end')
      })
      const createPool = jest.fn((config: PoolConfig): PgPoolLike => {
        capturedConfigs.push(config)
        return { connect, end }
      })
      return {
        createPool,
        capturedConfigs,
        recordedQueries,
        identityQueries,
        releaseCalls,
        connect,
        end,
      }
    }

    it('hasSupervisedEnvMarkers returns false for empty, undefined, and unrelated env and true for whitespace-only markers', () => {
      expect(hasSupervisedEnvMarkers({})).toBe(false)
      expect(hasSupervisedEnvMarkers({ PATH: '/usr/bin', DATABASE_URL_TEST: 'local-placeholder' })).toBe(false)
      const emptyEnv: Record<string, string | undefined> = {}
      const undefinedEnv: Record<string, string | undefined> = {}
      for (const key of Object.values(SUPERVISED_ENV_KEYS)) {
        emptyEnv[key] = ''
        undefinedEnv[key] = undefined
      }
      expect(hasSupervisedEnvMarkers(emptyEnv)).toBe(false)
      expect(hasSupervisedEnvMarkers(undefinedEnv)).toBe(false)
      for (const key of Object.values(SUPERVISED_ENV_KEYS)) {
        expect(hasSupervisedEnvMarkers({ [key]: '   ' })).toBe(true)
      }
    })

    const supervisedEnvKeyList: readonly string[] = Object.values(SUPERVISED_ENV_KEYS)

    it.each<string>(supervisedEnvKeyList)(
      'hasSupervisedEnvMarkers returns true when %s is set individually',
      (envKey) => {
        expect(hasSupervisedEnvMarkers({ [envKey]: '1' })).toBe(true)
      },
    )

    it('assertJestReportProvesExecutedPass accepts valid executed pass reports and rejects invalid shapes', () => {
      const validReport = {
        success: true,
        numFailedTests: 0,
        numFailedTestSuites: 0,
        numPassedTests: 14,
        numPendingTests: 0,
      }
      expect(() => assertJestReportProvesExecutedPass(validReport)).not.toThrow()

      const invalidReports: readonly unknown[] = [
        null,
        [],
        { ...validReport, success: false },
        { ...validReport, numFailedTests: 1 },
        { ...validReport, numFailedTestSuites: 1 },
        { ...validReport, numPassedTests: 0 },
        { ...validReport, numPendingTests: 1 },
        { ...validReport, numPassedTests: 1.5 },
      ]
      for (const invalidReport of invalidReports) {
        expect(() => assertJestReportProvesExecutedPass(invalidReport)).toThrow()
      }
    })

    it('configures discrete loopback PoolConfig with no connectionString and verifies identity on query and connect', async () => {
      const fake = makeFakeSupervisedPool({
        onQuery: (queryTextOrConfig, values) => {
          const isArrayMode =
            typeof queryTextOrConfig !== 'string' &&
            'rowMode' in queryTextOrConfig &&
            queryTextOrConfig.rowMode === 'array'
          const effectiveValues: readonly unknown[] | undefined =
            values ?? (typeof queryTextOrConfig !== 'string' ? queryTextOrConfig.values : undefined)
          if (isArrayMode) {
            return [[effectiveValues?.[0] ?? 1]] as unknown as QueryResultRow[]
          }
          return [{ ok: 1, val: effectiveValues?.[0] ?? null }]
        },
      })
      const handle = createSupervisedPgPool({
        env: makeSupervisedEnv(),
        expectedSuite: DEFAULT_SUITE,
        max: 2,
        statementTimeoutMs: 15_000,
        now: () => BASE_NOW_MS,
        createPool: fake.createPool,
      })

      expect(fake.createPool).toHaveBeenCalledTimes(1)
      expect(fake.capturedConfigs[0]).toEqual({
        host: '127.0.0.1',
        port: LOCAL_PORT,
        database: GENERATED_DB,
        user: WORKER_ROLE,
        max: 2,
        statement_timeout: 15_000,
      })
      expect(fake.capturedConfigs[0]?.connectionString).toBeUndefined()
      expect('connectionString' in (fake.capturedConfigs[0] ?? {})).toBe(false)
      expect(handle.databaseName).toBe(GENERATED_DB)

      const stringResult = await handle.pool.query<{ ok: number; val: string }>('SELECT 1 AS ok, $1 AS val', ['hello'])
      expect(stringResult.rows).toEqual([{ ok: 1, val: 'hello' }])
      expect(fake.identityQueries).toHaveLength(1)

      const arrayConfig: QueryArrayConfig = {
        text: 'SELECT $1::int AS n',
        values: [42],
        rowMode: 'array',
      }
      const configResult = await handle.pool.query(arrayConfig)
      expect(configResult.rows).toEqual([[42]])
      expect(fake.recordedQueries[1]?.query).toBe(arrayConfig)
      expect(fake.identityQueries).toHaveLength(2)

      const client = await handle.pool.connect()
      expect(fake.identityQueries).toHaveLength(3)
      const clientRes = await client.query<{ ok: number; val: number }>('SELECT 1 AS ok, $1::int AS val', [7])
      expect(clientRes.rows).toEqual([{ ok: 1, val: 7 }])
      client.release()
      client.release()

      await expect(client.query('SELECT 1')).rejects.toMatchObject({
        name: 'SupervisedRuntimeError',
        code: 'SUPERVISED_ADMISSION_CLOSED',
      })

      await handle.end()
      await handle.end()
      expect(fake.end).toHaveBeenCalledTimes(1)
    })

    it('rejects mismatched expectedSuite with UNLISTED_SUITE_REJECTED before constructing raw pool', () => {
      const fake = makeFakeSupervisedPool()
      let caught: unknown = null
      try {
        createSupervisedPgPool({
          env: makeSupervisedEnv(),
          expectedSuite: 'src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts',
          now: () => BASE_NOW_MS,
          createPool: fake.createPool,
        })
      } catch (error) {
        caught = error
      }
      expect(caught).toBeInstanceOf(SupervisedRuntimeError)
      expect((caught as SupervisedRuntimeError).code).toBe('UNLISTED_SUITE_REJECTED')
      expect(fake.createPool).not.toHaveBeenCalled()
    })

    const liveIdentityDriftCases: ReadonlyArray<
      readonly [keyof FakeSupervisedPoolIdentity, string | number]
    > = [
      ['cluster_id', 'drifted-cluster'],
      ['process_started_at', '2026-12-23T08:00:00.000Z'],
      ['local_port', LOCAL_PORT + 1],
      ['database_oid', CREATED_DB_OID + 99],
      ['effective_role', 'drifted_worker'],
    ]

    it.each(liveIdentityDriftCases)(
      'rejects live identity drift on %s for both pool.query and pool.connect and destroys failed physical clients',
      async (field, driftedValue) => {
        const driftedIdentity = makeValidIdentityRow({ [field]: driftedValue })

        const queryFake = makeFakeSupervisedPool({ identity: driftedIdentity })
        const queryHandle = createSupervisedPgPool({
          env: makeSupervisedEnv(),
          expectedSuite: DEFAULT_SUITE,
          now: () => BASE_NOW_MS,
          createPool: queryFake.createPool,
        })

        await expect(queryHandle.pool.query('SELECT 1')).rejects.toThrow()
        expect(queryFake.identityQueries).toHaveLength(1)
        expect(queryFake.recordedQueries).toHaveLength(0)
        expect(queryFake.releaseCalls).toHaveLength(1)
        expect(queryFake.releaseCalls).toContain(true)
        await queryHandle.end()

        const connectFake = makeFakeSupervisedPool({ identity: driftedIdentity })
        const connectHandle = createSupervisedPgPool({
          env: makeSupervisedEnv(),
          expectedSuite: DEFAULT_SUITE,
          now: () => BASE_NOW_MS,
          createPool: connectFake.createPool,
        })

        await expect(connectHandle.pool.connect()).rejects.toThrow()
        expect(connectFake.identityQueries).toHaveLength(1)
        expect(connectFake.recordedQueries).toHaveLength(0)
        expect(connectFake.releaseCalls).toHaveLength(1)
        expect(connectFake.releaseCalls).toContain(true)
        await connectHandle.end()
      },
    )

    const forbiddenAdminSqlCases: ReadonlyArray<string> = [
      'CREATE DATABASE qa_forbidden',
      'DROP DATABASE qa_forbidden',
      'ALTER DATABASE qa_forbidden RESET ALL',
    ]

    it.each(forbiddenAdminSqlCases)(
      'blocks %s on both pool.query and client.query without reaching raw pool',
      async (sql) => {
        const fake = makeFakeSupervisedPool()
        const handle = createSupervisedPgPool({
          env: makeSupervisedEnv(),
          expectedSuite: DEFAULT_SUITE,
          now: () => BASE_NOW_MS,
          createPool: fake.createPool,
        })

        await expect(handle.pool.query(sql)).rejects.toMatchObject({
          name: 'SupervisedRuntimeError',
          code: 'SUITE_DB_ADMIN_FORBIDDEN_IN_SUPERVISED_MODE',
        })

        const client = await handle.pool.connect()
        await expect(client.query(sql)).rejects.toMatchObject({
          name: 'SupervisedRuntimeError',
          code: 'SUITE_DB_ADMIN_FORBIDDEN_IN_SUPERVISED_MODE',
        })
        client.release()
        expect(fake.recordedQueries).toHaveLength(0)
        await handle.end()
      },
    )

    it('rejects checkouts after lease expiry or abort signal', async () => {
      let currentNow = BASE_NOW_MS
      const fakeExpired = makeFakeSupervisedPool()
      const expiredHandle = createSupervisedPgPool({
        env: makeSupervisedEnv(),
        expectedSuite: DEFAULT_SUITE,
        now: () => currentNow,
        createPool: fakeExpired.createPool,
      })
      currentNow = Date.parse(FUTURE_EXPIRY_ISO)
      await expect(expiredHandle.pool.connect()).rejects.toMatchObject({
        name: 'SupervisedRuntimeError',
        code: 'SUPERVISED_LEASE_EXPIRED',
      })
      await expect(expiredHandle.pool.query('SELECT 1')).rejects.toMatchObject({
        name: 'SupervisedRuntimeError',
        code: 'SUPERVISED_LEASE_EXPIRED',
      })
      expect(fakeExpired.connect).not.toHaveBeenCalled()
      await expiredHandle.end()

      const controller = new AbortController()
      const fakeAborted = makeFakeSupervisedPool()
      const abortedHandle = createSupervisedPgPool({
        env: makeSupervisedEnv(),
        expectedSuite: DEFAULT_SUITE,
        signal: controller.signal,
        now: () => BASE_NOW_MS,
        createPool: fakeAborted.createPool,
      })
      controller.abort()
      await expect(abortedHandle.pool.connect()).rejects.toMatchObject({
        name: 'SupervisedRuntimeError',
        code: 'SUPERVISED_RUN_CANCELLED',
      })
      await expect(abortedHandle.pool.query('SELECT 1')).rejects.toMatchObject({
        name: 'SupervisedRuntimeError',
        code: 'SUPERVISED_RUN_CANCELLED',
      })
      expect(fakeAborted.connect).not.toHaveBeenCalled()
      await abortedHandle.end()
    })

    it('pool.end() waits for checked-out connect() client to release before closing rawPool', async () => {
      const events: string[] = []
      const fake = makeFakeSupervisedPool({ events })
      const handle = createSupervisedPgPool({
        env: makeSupervisedEnv(),
        expectedSuite: DEFAULT_SUITE,
        timeouts: { acquireMs: 500, verifyMs: 500, drainMs: 500 },
        now: () => BASE_NOW_MS,
        createPool: fake.createPool,
      })

      const client = await handle.pool.connect()
      events.push('end:start')
      const endPromise = handle.end().then(() => {
        events.push('end:done')
      })

      await delayMs(25)
      expect(fake.end).not.toHaveBeenCalled()
      events.push('caller.release')
      client.release()
      await endPromise

      expect(fake.end).toHaveBeenCalledTimes(1)
      expect(events.indexOf('end:start')).toBeLessThan(events.indexOf('caller.release'))
      expect(events.indexOf('caller.release')).toBeLessThan(events.indexOf('rawClient.release'))
      expect(events.indexOf('rawClient.release')).toBeLessThan(events.indexOf('rawPool.end'))
      expect(events.indexOf('rawPool.end')).toBeLessThan(events.indexOf('end:done'))
    })
  })

  describe('9. Supervisor workerMs and overallMs deadlines during hung worker (Codex P1 #2)', () => {
    it('stops admission, cancels worker 1x, drains 1x, and retains with 0 drops on workerMs timeout', async () => {
      const workerBlocker = deferred<void>()
      let workerStarted = false
      const stopAdmission = jest.fn()
      const cancelWorker = jest.fn(async () => undefined)
      const { hooks } = makeSyntheticHooks({
        runWorker: jest.fn(async () => {
          workerStarted = true
          await workerBlocker.promise
        }),
      })
      const shortWorkerPlan = makePlanDoc({
        leaseExpiresAt: FUTURE_EXPIRY_ISO,
        plan: makePlan({
          timeouts: {
            overallMs: 5_000,
            acquireMs: 500,
            verifyMs: 500,
            createMs: 500,
            workerMs: 20,
            drainMs: 200,
            cleanupMs: 500,
          },
        }),
      })

      let res: Pg18CliResult
      try {
        res = await runPg18Cli({
          argv: makeValidArgv(),
          env: {},
          deps: {
            loadPlan: async () => shortWorkerPlan,
            createHooks: () => hooks,
            stopAdmission,
            cancelWorker,
          },
          now: () => BASE_NOW_MS,
        })
      } finally {
        workerBlocker.resolve()
      }

      expect(workerStarted).toBe(true)
      expect(res.result?.failure?.code).toBe('DEADLINE_EXCEEDED')
      expect(res.exitCode).toBe(1)
      expect(res.ok).toBe(false)
      expect(res.quarantine.quarantined).toBe(true)
      expect(res.admissionStopped).toBe(true)
      expect(res.workerCancelled).toBe(true)
      expect(res.drainCompleted).toBe(true)
      expect(stopAdmission).toHaveBeenCalledTimes(1)
      expect(cancelWorker).toHaveBeenCalledTimes(1)
      expect(hooks.drain).toHaveBeenCalledTimes(1)
      expect(hooks.dropDatabase).not.toHaveBeenCalled()
    })

    it('stops admission, cancels worker 1x, drains 1x, and retains with 0 drops on overallMs timeout', async () => {
      const workerBlocker = deferred<void>()
      let workerStarted = false
      const stopAdmission = jest.fn()
      const cancelWorker = jest.fn(async () => undefined)
      const { hooks } = makeSyntheticHooks({
        runWorker: jest.fn(async () => {
          workerStarted = true
          await workerBlocker.promise
        }),
      })
      const shortOverallPlan = makePlanDoc({
        leaseExpiresAt: FUTURE_EXPIRY_ISO,
        plan: makePlan({
          timeouts: {
            overallMs: 200,
            acquireMs: 500,
            verifyMs: 500,
            createMs: 500,
            workerMs: 5_000,
            drainMs: 200,
            cleanupMs: 500,
          },
        }),
      })

      let res: Pg18CliResult
      try {
        res = await runPg18Cli({
          argv: makeValidArgv(),
          env: {},
          deps: {
            loadPlan: async () => shortOverallPlan,
            createHooks: () => hooks,
            stopAdmission,
            cancelWorker,
          },
          now: () => BASE_NOW_MS,
        })
      } finally {
        workerBlocker.resolve()
      }

      expect(workerStarted).toBe(true)
      expect(res.result?.failure?.code).toBe('DEADLINE_EXCEEDED')
      expect(res.exitCode).toBe(1)
      expect(res.ok).toBe(false)
      expect(res.quarantine.quarantined).toBe(true)
      expect(res.admissionStopped).toBe(true)
      expect(res.workerCancelled).toBe(true)
      expect(res.drainCompleted).toBe(true)
      expect(stopAdmission).toHaveBeenCalledTimes(1)
      expect(cancelWorker).toHaveBeenCalledTimes(1)
      expect(hooks.drain).toHaveBeenCalledTimes(1)
      expect(hooks.dropDatabase).not.toHaveBeenCalled()
    })
  })

  describe('10. inspectAdmin observes live identity and never echoes options.plan (Codex P1 #3)', () => {
    interface LiveIdentityValues {
      cluster_id: string
      process_started_at: string
      local_port: number
    }

    function makeIdentityResponder(live: LiveIdentityValues) {
      return (sql: string): Array<Record<string, unknown>> => {
        if (sql.includes('pg_backend_pid')) return [{ pid: 9001 }]
        if (sql.includes('AS present FROM pg_stat_activity')) return [{ present: 1 }]
        if (sql.includes('current_database() AS name')) return [{ name: ADMIN_DB, oid: ADMIN_DB_OID }]
        if (sql.includes('current_user AS role')) return [{ role: ADMIN_ROLE }]
        if (sql === 'SHOW server_version') return [{ server_version: SERVER_VERSION }]
        if (sql.includes('has_database_privilege')) {
          return [{
            p_connect: true,
            p_create: true,
            p_temp: true,
            rolsuper: false,
            rolcreaterole: false,
            rolcreatedb: true,
          }]
        }
        if (
          sql.includes('pg_control_system') &&
          sql.includes('pg_postmaster_start_time') &&
          sql.includes('inet_server_port')
        ) {
          return [{ ...live }]
        }
        return []
      }
    }

    const liveDriftCases: ReadonlyArray<
      readonly [keyof LiveIdentityValues, keyof InstanceObservation, string | number]
    > = [
      ['process_started_at', 'processStartedAt', '2026-12-23T11:45:00.000Z'],
      ['cluster_id', 'clusterId', 'cluster-restarted-other'],
      ['local_port', 'localPort', 55433],
    ]

    it.each(liveDriftCases)(
      'rejects inspectAdmin when live %s mismatches observeInstance and returns live values when matched',
      async (sqlField, instanceField, driftedValue) => {
        const liveIdentity: LiveIdentityValues = {
          cluster_id: CLUSTER_ID,
          process_started_at: PROCESS_STARTED_AT,
          local_port: LOCAL_PORT,
          [sqlField]: driftedValue,
        }

        const mismatchDriver = makeFakePgDriver(makeIdentityResponder(liveIdentity), {
          defaultInstanceIdentity: false,
        })
        const mismatchHooks = createLocalPg18DriverHooks({
          plan: makePlan(),
          host: '127.0.0.1',
          port: LOCAL_PORT,
          adminDatabase: ADMIN_DB,
          adminUser: ADMIN_ROLE,
          workerUser: WORKER_ROLE,
          leaseExpiresAt: FUTURE_EXPIRY_ISO,
          suite: DEFAULT_SUITE,
          tz: 'UTC',
          baseEnv: { PATH: '/usr/bin' },
          createClient: mismatchDriver.createClient,
          observeSource: async () => makeSourceObservation(),
          observeLease: async () => makeLeaseObservation(),
          observeInstance: async () => makeInstanceObservation(),
          requestCleanupGrant: async (target) => makeGrant(target),
          runWorker: async () => undefined,
        })
        const mismatchAdmin = await mismatchHooks.acquireAdmin()
        await expect(mismatchHooks.inspectAdmin(mismatchAdmin)).rejects.toThrow()
        expect(mismatchDriver.queries.filter((q) => q.sql.startsWith('CREATE DATABASE '))).toHaveLength(0)

        const matchedObservation = makeInstanceObservation({ [instanceField]: driftedValue })
        const matchedDriver = makeFakePgDriver(makeIdentityResponder(liveIdentity), {
          defaultInstanceIdentity: false,
        })
        const matchedHooks = createLocalPg18DriverHooks({
          plan: makePlan(),
          host: '127.0.0.1',
          port: LOCAL_PORT,
          adminDatabase: ADMIN_DB,
          adminUser: ADMIN_ROLE,
          workerUser: WORKER_ROLE,
          leaseExpiresAt: FUTURE_EXPIRY_ISO,
          suite: DEFAULT_SUITE,
          tz: 'UTC',
          baseEnv: { PATH: '/usr/bin' },
          createClient: matchedDriver.createClient,
          observeSource: async () => makeSourceObservation(),
          observeLease: async () => makeLeaseObservation(),
          observeInstance: async () => matchedObservation,
          requestCleanupGrant: async (target) => makeGrant(target),
          runWorker: async () => undefined,
        })
        const matchedAdmin = await matchedHooks.acquireAdmin()
        const inspected = await matchedHooks.inspectAdmin(matchedAdmin)
        expect(inspected.clusterId).toBe(liveIdentity.cluster_id)
        expect(inspected.processStartedAt).toBe(liveIdentity.process_started_at)
        expect(inspected.localPort).toBe(liveIdentity.local_port)
        await matchedHooks.releaseAdmin(matchedAdmin)

        const supervisedRes = await superviseRestaurant019({ plan: makePlan(), hooks: matchedHooks })
        expect(supervisedRes.ok).toBe(false)
        expect(['ADMIN_EVIDENCE_REJECTED', 'INSTANCE_EVIDENCE_REJECTED']).toContain(supervisedRes.failure?.code)
        expect(matchedDriver.queries.filter((q) => q.sql.startsWith('CREATE DATABASE '))).toHaveLength(0)
      },
    )

    const driftedPidCases: ReadonlyArray<readonly ['processId' | 'localPortOwnerPid', number]> = [
      ['processId', 77001],
      ['localPortOwnerPid', 77002],
    ]

    it.each(driftedPidCases)(
      'inspectAdmin returns observed %s instead of options.plan and creates 0 databases',
      async (pidField, driftedPid) => {
        const liveIdentity: LiveIdentityValues = {
          cluster_id: CLUSTER_ID,
          process_started_at: PROCESS_STARTED_AT,
          local_port: LOCAL_PORT,
        }
        const driver = makeFakePgDriver(makeIdentityResponder(liveIdentity), {
          defaultInstanceIdentity: false,
        })
        const hooks = createLocalPg18DriverHooks({
          plan: makePlan(),
          host: '127.0.0.1',
          port: LOCAL_PORT,
          adminDatabase: ADMIN_DB,
          adminUser: ADMIN_ROLE,
          workerUser: WORKER_ROLE,
          leaseExpiresAt: FUTURE_EXPIRY_ISO,
          suite: DEFAULT_SUITE,
          tz: 'UTC',
          baseEnv: { PATH: '/usr/bin' },
          createClient: driver.createClient,
          observeSource: async () => makeSourceObservation(),
          observeLease: async () => makeLeaseObservation(),
          observeInstance: async () => makeInstanceObservation({ [pidField]: driftedPid }),
          requestCleanupGrant: async (target) => makeGrant(target),
          runWorker: async () => undefined,
        })

        const admin = await hooks.acquireAdmin()
        const inspected = await hooks.inspectAdmin(admin)
        expect(inspected[pidField]).toBe(driftedPid)
        await hooks.releaseAdmin(admin)

        const supervisedRes = await superviseRestaurant019({ plan: makePlan(), hooks })
        expect(supervisedRes.ok).toBe(false)
        expect(['ADMIN_EVIDENCE_REJECTED', 'INSTANCE_EVIDENCE_REJECTED']).toContain(supervisedRes.failure?.code)
        expect(driver.queries.filter((q) => q.sql.startsWith('CREATE DATABASE '))).toHaveLength(0)
      },
    )
  })

  describe('11. Pre-create cancel and lease expiry guards (Codex P2 #4)', () => {
    it('aborts inside Round 1 observeSource without calling acquireAdmin, createDatabase, runWorker, or dropDatabase', async () => {
      const controller = new AbortController()
      const { hooks } = makeSyntheticHooks({
        observeSource: jest.fn(async (): Promise<SourceObservation> => {
          controller.abort()
          return makeSourceObservation()
        }),
      })

      const res = await runPg18Cli({
        argv: makeValidArgv(),
        env: {},
        deps: { loadPlan: async () => makePlanDoc(), createHooks: () => hooks },
        signal: controller.signal,
        now: () => BASE_NOW_MS,
      })

      expect(res.exitCode).toBe(1)
      expect(res.ok).toBe(false)
      expect(res.cancelled).toBe(true)
      expect(res.admissionStopped).toBe(true)
      expect(hooks.acquireAdmin).not.toHaveBeenCalled()
      expect(hooks.createDatabase).not.toHaveBeenCalled()
      expect(hooks.runWorker).not.toHaveBeenCalled()
      expect(hooks.dropDatabase).not.toHaveBeenCalled()
    })

    it('aborts inside acquireAdmin without calling createDatabase or dropDatabase and releases admin 1x', async () => {
      const controller = new AbortController()
      const { admin, hooks } = makeSyntheticHooks({
        acquireAdmin: jest.fn(async (): Promise<AdminConnection> => {
          controller.abort()
          return admin
        }),
      })

      const res = await runPg18Cli({
        argv: makeValidArgv(),
        env: {},
        deps: { loadPlan: async () => makePlanDoc(), createHooks: () => hooks },
        signal: controller.signal,
        now: () => BASE_NOW_MS,
      })

      expect(res.exitCode).toBe(1)
      expect(res.ok).toBe(false)
      expect(res.cancelled).toBe(true)
      expect(res.admissionStopped).toBe(true)
      expect(hooks.acquireAdmin).toHaveBeenCalledTimes(1)
      expect(hooks.createDatabase).not.toHaveBeenCalled()
      expect(hooks.releaseAdmin).toHaveBeenCalledTimes(1)
      expect(hooks.dropDatabase).not.toHaveBeenCalled()
    })

    it('aborts inside inspectAdmin without calling createDatabase or dropDatabase and releases admin 1x', async () => {
      const controller = new AbortController()
      const { hooks } = makeSyntheticHooks({
        inspectAdmin: jest.fn(async (): Promise<AdminObservation> => {
          controller.abort()
          return makeAdminObservation()
        }),
      })

      const res = await runPg18Cli({
        argv: makeValidArgv(),
        env: {},
        deps: { loadPlan: async () => makePlanDoc(), createHooks: () => hooks },
        signal: controller.signal,
        now: () => BASE_NOW_MS,
      })

      expect(res.exitCode).toBe(1)
      expect(res.ok).toBe(false)
      expect(res.cancelled).toBe(true)
      expect(res.admissionStopped).toBe(true)
      expect(hooks.inspectAdmin).toHaveBeenCalledTimes(1)
      expect(hooks.createDatabase).not.toHaveBeenCalled()
      expect(hooks.releaseAdmin).toHaveBeenCalledTimes(1)
      expect(hooks.dropDatabase).not.toHaveBeenCalled()
    })

    it('stops with expired: true and 0 create/drop calls when lease expires during observeSource or acquireAdmin', async () => {
      const expiresAtMs = Date.parse(FUTURE_EXPIRY_ISO)

      let observeNow = BASE_NOW_MS
      const duringObserve = makeSyntheticHooks({
        observeSource: jest.fn(async (): Promise<SourceObservation> => {
          observeNow = expiresAtMs + 1
          return makeSourceObservation()
        }),
      })
      const observeRes = await runPg18Cli({
        argv: makeValidArgv(),
        env: {},
        deps: { loadPlan: async () => makePlanDoc(), createHooks: () => duringObserve.hooks },
        now: () => observeNow,
      })
      expect(observeRes.exitCode).toBe(1)
      expect(observeRes.ok).toBe(false)
      expect(observeRes.expired).toBe(true)
      expect(duringObserve.hooks.acquireAdmin).not.toHaveBeenCalled()
      expect(duringObserve.hooks.createDatabase).not.toHaveBeenCalled()
      expect(duringObserve.hooks.dropDatabase).not.toHaveBeenCalled()

      let acquireNow = BASE_NOW_MS
      const duringAcquire = makeSyntheticHooks({
        acquireAdmin: jest.fn(async (): Promise<AdminConnection> => {
          acquireNow = expiresAtMs + 1
          return duringAcquire.admin
        }),
      })
      const acquireRes = await runPg18Cli({
        argv: makeValidArgv(),
        env: {},
        deps: { loadPlan: async () => makePlanDoc(), createHooks: () => duringAcquire.hooks },
        now: () => acquireNow,
      })
      expect(acquireRes.exitCode).toBe(1)
      expect(acquireRes.ok).toBe(false)
      expect(acquireRes.expired).toBe(true)
      expect(duringAcquire.hooks.createDatabase).not.toHaveBeenCalled()
      expect(duringAcquire.hooks.releaseAdmin).toHaveBeenCalledTimes(1)
      expect(duringAcquire.hooks.dropDatabase).not.toHaveBeenCalled()
    })
  })
})
