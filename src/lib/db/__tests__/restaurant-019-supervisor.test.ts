/** @jest-environment node */
import { superviseRestaurant019 } from '../../../../scripts/qa/restaurant-019-supervisor'
import type { LeaseManifest } from '../test-support/restaurant-019-verified-pool'

const GIB = 1024 ** 3
const MIN_START_FREE_BYTES = 14 * GIB
const STOP_FREE_BYTES = 8 * GIB

const RUN_ID = 'run-019-supervisor-1'
const LEASE_ID = 'lease-019-supervisor-1'
const SLOT_ID = 'slot-pm-019-1'
const REVISION = 'd3ba6482e34e15b7a47e73b6676b7be1ce86e6bb'
const TEST_DIGEST = 'sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
const CLUSTER_ID = 'cluster-019-local-pg18'
const SERVER_VERSION = '18.1'
const DATA_ROOT = 'devroot:/isolated/pg18-019-run-1'
const PROCESS_ID = 41001
const PROCESS_STARTED_AT = '2026-12-22T07:00:00.000Z'
const LOCAL_PORT = 55432
const ADMIN_DB = 'qa_admin_019'
const ADMIN_DB_OID = 16384
const ADMIN_ROLE = 'qa_admin_role'
const OWNER_ROLE = 'qa_owner_role'
const WORKER_ROLE = 'qa_worker_role'
const ADMIN_CONNECTION_ID = 'backend-admin-1'
const GENERATED_DB = 'qa_service_charge_0123456789abcdef0123456789abcdef'
const CREATED_DB_OID = 24576
const GRANT_ID = 'grant-019-drop-1'
const REQUIRED_PRIVILEGES = ['CREATE_DATABASE', 'CONNECT', 'USAGE', 'CREATE_SCHEMA']

const LEASE_MANIFEST_KEYS = [
  'clusterId',
  'databaseName',
  'databaseOid',
  'effectiveRole',
  'leaseId',
  'localPort',
  'localPortOwnerPid',
  'ownerRole',
  'processId',
  'processStartedAt',
  'runId',
  'serverVersion',
]

const SECRET_SAMPLES = [
  'postgres://admin:super-secret@127.0.0.1:55432/qa_admin_019',
  'super-secret',
  'pw-999',
  'tok-888',
  '127.0.0.1',
  'SELECT * FROM customers',
  'alice@example.com',
]
const SECRET_ERROR_TEXT =
  "postgres://admin:super-secret@127.0.0.1:55432/qa_admin_019 password=pw-999 token=tok-888 SELECT * FROM customers WHERE email='alice@example.com'"

interface SupervisorTimeouts {
  readonly overallMs: number
  readonly acquireMs: number
  readonly verifyMs: number
  readonly createMs: number
  readonly workerMs: number
  readonly drainMs: number
  readonly cleanupMs: number
}

interface SupervisorMemoryLimits {
  readonly minStartFreeBytes: number
  readonly stopFreeBytes: number
}

interface SupervisorPlan {
  runId: string
  leaseId: string
  slotId: string
  expectedRevision: string
  expectedTestDigest: string
  expectedClusterId: string
  expectedServerVersion: string
  expectedDataRoot: string
  expectedProcessId: number
  expectedProcessStartedAt: string
  expectedLocalPort: number
  expectedLocalPortOwnerPid: number
  expectedAdminDatabase: string
  expectedAdminDatabaseOid: number
  expectedAdminRole: string
  expectedOwnerRole: string
  expectedWorkerRole: string
  requiredPrivileges: string[]
  databaseNamePrefix: string
  timeouts: SupervisorTimeouts
  memory: SupervisorMemoryLimits
}

interface AdminConnection {
  readonly id: string
  readonly connected: boolean
  onLost(listener: () => void): () => void
}

interface FakeAdminConnection extends AdminConnection {
  lose: () => void
}

interface SourceObservation {
  revision: string
  testDigest: string
}

interface LeaseObservation {
  runId: string
  leaseId: string
  slotId: string
  active: boolean
  exclusive: boolean
}

interface InstanceObservation {
  clusterId: string
  serverVersion: string
  dedicated: boolean
  disposable: boolean
  loopbackOnly: boolean
  sharedDataDir: boolean
  dataRoot: string
  processId: number
  processStartedAt: string
  localPort: number
  localPortOwnerPid: number
  freeMemoryBytes: number
}

interface AdminObservation {
  connectionId: string
  clusterId: string
  serverVersion: string
  databaseName: string
  databaseOid: number
  effectiveRole: string
  grantedPrivileges: string[]
  processId: number
  processStartedAt: string
  localPort: number
  localPortOwnerPid: number
}

interface CreatedDatabaseEvidence {
  databaseName: string
  databaseOid: number
  ownerRole: string
}

interface TargetDatabaseObservation {
  databaseName: string
  databaseOid: number
  ownerRole: string
  unexpectedClientCount: number
}

interface DrainObservation {
  acknowledged: boolean
  activeClients: number
}

interface CleanupTarget {
  readonly runId: string
  readonly leaseId: string
  readonly clusterId: string
  readonly databaseName: string
  readonly databaseOid: number
  readonly ownerRole: string
}

interface CleanupGrant {
  grantId: string
  runId: string
  leaseId: string
  clusterId: string
  databaseName: string
  databaseOid: number
  ownerRole: string
  scope: 'drop_created_database'
  authorized: boolean
  used?: boolean
}

interface SupervisorHooks {
  observeSource(): Promise<SourceObservation>
  observeLease(): Promise<LeaseObservation>
  observeInstance(): Promise<InstanceObservation>
  acquireAdmin(): Promise<AdminConnection>
  inspectAdmin(admin: AdminConnection): Promise<AdminObservation>
  generateDatabaseName(): string
  checkDatabaseAbsent(admin: AdminConnection, databaseName: string): Promise<boolean>
  createDatabase(admin: AdminConnection, databaseName: string, ownerRole: string): Promise<void>
  captureDatabase(admin: AdminConnection, databaseName: string): Promise<CreatedDatabaseEvidence>
  inspectTarget(admin: AdminConnection, databaseName: string): Promise<TargetDatabaseObservation>
  runWorker(lease: LeaseManifest): Promise<void>
  drain(): Promise<DrainObservation>
  requestCleanupGrant(target: CleanupTarget): Promise<CleanupGrant | null | undefined>
  dropDatabase(admin: AdminConnection, target: CreatedDatabaseEvidence, grantId: string): Promise<void>
  releaseAdmin(admin: AdminConnection): Promise<void>
}

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason: unknown) => void
}

const ALLOWED_HOOK_PROPS = new Set<PropertyKey>([
  'observeSource',
  'observeLease',
  'observeInstance',
  'acquireAdmin',
  'inspectAdmin',
  'generateDatabaseName',
  'checkDatabaseAbsent',
  'createDatabase',
  'captureDatabase',
  'inspectTarget',
  'runWorker',
  'drain',
  'requestCleanupGrant',
  'dropDatabase',
  'releaseAdmin',
  'then',
])

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function makeAdmin(id = 'admin-conn-1'): FakeAdminConnection {
  const listeners = new Set<() => void>()
  let connected = true
  return {
    id,
    get connected() {
      return connected
    },
    onLost: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    lose: () => {
      connected = false
      for (const listener of [...listeners]) listener()
    },
  }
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
    requiredPrivileges: [...REQUIRED_PRIVILEGES],
    databaseNamePrefix: 'qa_service_charge_',
    timeouts: {
      overallMs: 1000,
      acquireMs: 50,
      verifyMs: 50,
      createMs: 50,
      workerMs: 100,
      drainMs: 50,
      cleanupMs: 50,
    },
    memory: {
      minStartFreeBytes: MIN_START_FREE_BYTES,
      stopFreeBytes: STOP_FREE_BYTES,
    },
    ...overrides,
  }
}

const validSource = (): SourceObservation => ({
  revision: REVISION,
  testDigest: TEST_DIGEST,
})

const validLease = (): LeaseObservation => ({
  runId: RUN_ID,
  leaseId: LEASE_ID,
  slotId: SLOT_ID,
  active: true,
  exclusive: true,
})

const validInstance = (freeMemoryBytes = MIN_START_FREE_BYTES): InstanceObservation => ({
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
  freeMemoryBytes,
})

const validAdminObservation = (): AdminObservation => ({
  connectionId: ADMIN_CONNECTION_ID,
  clusterId: CLUSTER_ID,
  serverVersion: SERVER_VERSION,
  databaseName: ADMIN_DB,
  databaseOid: ADMIN_DB_OID,
  effectiveRole: ADMIN_ROLE,
  grantedPrivileges: [...REQUIRED_PRIVILEGES],
  processId: PROCESS_ID,
  processStartedAt: PROCESS_STARTED_AT,
  localPort: LOCAL_PORT,
  localPortOwnerPid: PROCESS_ID,
})

const validCaptured = (): CreatedDatabaseEvidence => ({
  databaseName: GENERATED_DB,
  databaseOid: CREATED_DB_OID,
  ownerRole: OWNER_ROLE,
})

const validTarget = (): TargetDatabaseObservation => ({
  databaseName: GENERATED_DB,
  databaseOid: CREATED_DB_OID,
  ownerRole: OWNER_ROLE,
  unexpectedClientCount: 0,
})

const validGrant = (): CleanupGrant => ({
  grantId: GRANT_ID,
  runId: RUN_ID,
  leaseId: LEASE_ID,
  clusterId: CLUSTER_ID,
  databaseName: GENERATED_DB,
  databaseOid: CREATED_DB_OID,
  ownerRole: OWNER_ROLE,
  scope: 'drop_created_database',
  authorized: true,
})

function makeHarness(overrides: Partial<SupervisorHooks> = {}) {
  const admin = makeAdmin()
  const events: string[] = []
  const adminRefs: AdminConnection[] = []
  const releases: AdminConnection[] = []
  const unexpectedAccess: string[] = []

  const recordAdmin = (event: string, conn: AdminConnection) => {
    events.push(event)
    adminRefs.push(conn)
  }

  const base: SupervisorHooks = {
    observeSource: jest.fn(async () => {
      events.push('observeSource')
      return validSource()
    }),
    observeLease: jest.fn(async () => {
      events.push('observeLease')
      return validLease()
    }),
    observeInstance: jest.fn(async () => {
      events.push('observeInstance')
      return validInstance()
    }),
    acquireAdmin: jest.fn(async () => {
      events.push('acquireAdmin')
      return admin
    }),
    inspectAdmin: jest.fn(async (conn: AdminConnection) => {
      recordAdmin('inspectAdmin', conn)
      return validAdminObservation()
    }),
    generateDatabaseName: jest.fn(() => {
      events.push('generateDatabaseName')
      return GENERATED_DB
    }),
    checkDatabaseAbsent: jest.fn(async (conn: AdminConnection, _name: string) => {
      recordAdmin('checkDatabaseAbsent', conn)
      return true
    }),
    createDatabase: jest.fn(async (conn: AdminConnection, _name: string, _ownerRole: string) => {
      recordAdmin('createDatabase', conn)
    }),
    captureDatabase: jest.fn(async (conn: AdminConnection, _name: string) => {
      recordAdmin('captureDatabase', conn)
      return validCaptured()
    }),
    inspectTarget: jest.fn(async (conn: AdminConnection, _name: string) => {
      recordAdmin('inspectTarget', conn)
      return validTarget()
    }),
    runWorker: jest.fn(async (_lease: LeaseManifest) => {
      events.push('runWorker')
    }),
    drain: jest.fn(async () => {
      events.push('drain')
      return { acknowledged: true, activeClients: 0 }
    }),
    requestCleanupGrant: jest.fn(async (_target: CleanupTarget) => {
      events.push('requestCleanupGrant')
      return validGrant()
    }),
    dropDatabase: jest.fn(async (conn: AdminConnection, _target: CreatedDatabaseEvidence, _grantId: string) => {
      recordAdmin('dropDatabase', conn)
    }),
    releaseAdmin: jest.fn(async (conn: AdminConnection) => {
      recordAdmin('releaseAdmin', conn)
      releases.push(conn)
    }),
    ...overrides,
  }

  const hooks = new Proxy(base, {
    get(target, prop, receiver) {
      if (typeof prop === 'symbol' || ALLOWED_HOOK_PROPS.has(prop)) {
        return Reflect.get(target, prop, receiver)
      }
      unexpectedAccess.push(String(prop))
      throw new Error(`Unexpected supervisor hook access: ${String(prop)}`)
    },
  })

  return { admin, base, hooks, events, adminRefs, releases, unexpectedAccess }
}

function expectNoSecrets(value: unknown) {
  const serialized = JSON.stringify(value)
  for (const secret of SECRET_SAMPLES) {
    expect(serialized).not.toContain(secret)
  }
}

function expectSinglePinnedAdmin(admin: AdminConnection, refs: AdminConnection[], releases: AdminConnection[]) {
  expect(refs.length).toBeGreaterThan(0)
  for (const ref of refs) expect(ref).toBe(admin)
  expect(releases).toEqual([admin])
}

const INVALID_PLAN_CASES: Array<[string, (plan: SupervisorPlan) => SupervisorPlan]> = [
  ['empty runId', (p) => ({ ...p, runId: '' })],
  ['whitespace-only runId', (p) => ({ ...p, runId: '   ' })],
  ['empty leaseId', (p) => ({ ...p, leaseId: '' })],
  ['empty slotId', (p) => ({ ...p, slotId: '' })],
  ['empty revision', (p) => ({ ...p, expectedRevision: '' })],
  ['empty test digest', (p) => ({ ...p, expectedTestDigest: '' })],
  ['non-PG18 server version', (p) => ({ ...p, expectedServerVersion: '17.4' })],
  ['non-positive expectedAdminDatabaseOid', (p) => ({ ...p, expectedAdminDatabaseOid: 0 })],
  ['worker role equals admin role', (p) => ({ ...p, expectedWorkerRole: p.expectedAdminRole })],
  ['empty requiredPrivileges', (p) => ({ ...p, requiredPrivileges: [] })],
  ['empty databaseNamePrefix', (p) => ({ ...p, databaseNamePrefix: '' })],
  ['unsafe databaseNamePrefix', (p) => ({ ...p, databaseNamePrefix: 'qa-service-charge;' })],
  ['zero overall timeout', (p) => ({ ...p, timeouts: { ...p.timeouts, overallMs: 0 } })],
  ['negative acquire timeout', (p) => ({ ...p, timeouts: { ...p.timeouts, acquireMs: -1 } })],
  ['NaN verify timeout', (p) => ({ ...p, timeouts: { ...p.timeouts, verifyMs: Number.NaN } })],
  ['infinite cleanup timeout', (p) => ({ ...p, timeouts: { ...p.timeouts, cleanupMs: Number.POSITIVE_INFINITY } })],
  ['start memory floor below 14 GiB', (p) => ({ ...p, memory: { ...p.memory, minStartFreeBytes: MIN_START_FREE_BYTES - 1 } })],
  ['stop memory floor below 8 GiB', (p) => ({ ...p, memory: { ...p.memory, stopFreeBytes: STOP_FREE_BYTES - 1 } })],
  ['start floor not above stop floor', (p) => ({ ...p, memory: { minStartFreeBytes: MIN_START_FREE_BYTES, stopFreeBytes: MIN_START_FREE_BYTES } })],
]

const PRE_CREATE_INSTANCE_REFUSALS: Array<[string, (obs: InstanceObservation) => InstanceObservation]> = [
  ['wrong clusterId', (o) => ({ ...o, clusterId: 'cluster-other' })],
  ['wrong PG18 patch version', (o) => ({ ...o, serverVersion: '18.2' })],
  ['wrong PG major version', (o) => ({ ...o, serverVersion: '17.4' })],
  ['not dedicated', (o) => ({ ...o, dedicated: false })],
  ['not disposable', (o) => ({ ...o, disposable: false })],
  ['not loopback only', (o) => ({ ...o, loopbackOnly: false })],
  ['shared data directory', (o) => ({ ...o, sharedDataDir: true })],
  ['wrong dataRoot', (o) => ({ ...o, dataRoot: 'devroot:/shared/pg18' })],
  ['wrong processId', (o) => ({ ...o, processId: 99999 })],
  ['wrong processStartedAt', (o) => ({ ...o, processStartedAt: '2026-12-22T08:00:00.000Z' })],
  ['wrong localPort', (o) => ({ ...o, localPort: 55433 })],
  ['wrong localPortOwnerPid', (o) => ({ ...o, localPortOwnerPid: 41002 })],
  ['free RAM below 14 GiB', (o) => ({ ...o, freeMemoryBytes: MIN_START_FREE_BYTES - 1 })],
]

const ADMIN_OBSERVATION_REFUSALS: Array<[string, (obs: AdminObservation) => AdminObservation]> = [
  ['empty connectionId', (o) => ({ ...o, connectionId: '' })],
  ['wrong clusterId', (o) => ({ ...o, clusterId: 'cluster-other' })],
  ['wrong serverVersion', (o) => ({ ...o, serverVersion: '18.2' })],
  ['wrong admin databaseName', (o) => ({ ...o, databaseName: 'postgres' })],
  ['wrong admin databaseOid', (o) => ({ ...o, databaseOid: ADMIN_DB_OID + 1 })],
  ['wrong effectiveRole', (o) => ({ ...o, effectiveRole: WORKER_ROLE })],
  ['missing required privilege', (o) => ({ ...o, grantedPrivileges: ['CREATE_DATABASE', 'CONNECT'] })],
  ['wrong processId', (o) => ({ ...o, processId: 99999 })],
  ['wrong processStartedAt', (o) => ({ ...o, processStartedAt: '2026-12-22T09:00:00.000Z' })],
  ['wrong localPort', (o) => ({ ...o, localPort: 55433 })],
  ['wrong localPortOwnerPid', (o) => ({ ...o, localPortOwnerPid: 41002 })],
]

const CAPTURE_REFUSALS: Array<[string, (ev: CreatedDatabaseEvidence) => CreatedDatabaseEvidence]> = [
  ['wrong databaseName', (e) => ({ ...e, databaseName: 'qa_service_charge_fedcba9876543210fedcba9876543210' })],
  ['zero databaseOid', (e) => ({ ...e, databaseOid: 0 })],
  ['negative databaseOid', (e) => ({ ...e, databaseOid: -5 })],
  ['fractional databaseOid', (e) => ({ ...e, databaseOid: 16384.5 })],
  ['admin databaseOid reused', (e) => ({ ...e, databaseOid: ADMIN_DB_OID })],
  ['wrong ownerRole', (e) => ({ ...e, ownerRole: 'unexpected_owner' })],
]

const CLEANUP_GRANT_REFUSALS: Array<[string, CleanupGrant | null | undefined]> = [
  ['null grant', null],
  ['undefined grant', undefined],
  ['unauthorized grant', { ...validGrant(), authorized: false }],
  ['empty grantId', { ...validGrant(), grantId: '' }],
  ['broad scope', { ...validGrant(), scope: 'drop_any_database' } as unknown as CleanupGrant],
  ['wrong runId', { ...validGrant(), runId: 'run-other' }],
  ['wrong leaseId', { ...validGrant(), leaseId: 'lease-other' }],
  ['wrong clusterId', { ...validGrant(), clusterId: 'cluster-other' }],
  ['wrong databaseName', { ...validGrant(), databaseName: 'qa_service_charge_fedcba9876543210fedcba9876543210' }],
  ['wrong databaseOid', { ...validGrant(), databaseOid: CREATED_DB_OID + 1 }],
  ['wrong ownerRole', { ...validGrant(), ownerRole: 'other_owner' }],
  ['already used grant', { ...validGrant(), used: true }],
]

const PRE_HANDOFF_REFUSALS: Array<[string, () => Partial<SupervisorHooks>]> = [
  ['lease drifted', () => ({
    observeLease: jest.fn<Promise<LeaseObservation>, []>()
      .mockResolvedValueOnce(validLease())
      .mockResolvedValueOnce({ ...validLease(), leaseId: 'lease-drifted' }),
  })],
  ['source drifted', () => ({
    observeSource: jest.fn<Promise<SourceObservation>, []>()
      .mockResolvedValueOnce(validSource())
      .mockResolvedValueOnce({ ...validSource(), testDigest: 'sha256:drifted' }),
  })],
  ['process restarted', () => ({
    observeInstance: jest.fn<Promise<InstanceObservation>, []>()
      .mockResolvedValueOnce(validInstance())
      .mockResolvedValueOnce({ ...validInstance(), processStartedAt: '2026-12-22T09:30:00.000Z' }),
  })],
  ['RAM hit 8 GiB stop threshold', () => ({
    observeInstance: jest.fn<Promise<InstanceObservation>, []>()
      .mockResolvedValueOnce(validInstance())
      .mockResolvedValueOnce(validInstance(STOP_FREE_BYTES)),
  })],
  ['admin silently reconnected', () => ({
    inspectAdmin: jest.fn<Promise<AdminObservation>, [AdminConnection]>()
      .mockResolvedValueOnce(validAdminObservation())
      .mockResolvedValueOnce({ ...validAdminObservation(), connectionId: 'backend-admin-2' }),
  })],
  ['target OID mismatch', () => ({
    inspectTarget: jest.fn(async () => ({ ...validTarget(), databaseOid: CREATED_DB_OID + 1 })),
  })],
  ['target owner mismatch', () => ({
    inspectTarget: jest.fn(async () => ({ ...validTarget(), ownerRole: 'wrong_owner' })),
  })],
  ['unexpected client present', () => ({
    inspectTarget: jest.fn(async () => ({ ...validTarget(), unexpectedClientCount: 1 })),
  })],
]

const DRAIN_REFUSALS: Array<[string, () => Partial<SupervisorHooks>]> = [
  ['drain not acknowledged', () => ({ drain: jest.fn(async () => ({ acknowledged: false, activeClients: 0 })) })],
  ['drain reports active clients', () => ({ drain: jest.fn(async () => ({ acknowledged: true, activeClients: 1 })) })],
  ['drain rejects', () => ({ drain: jest.fn(async () => { throw new Error('drain failed') }) })],
]

const PRE_GRANT_RECHECK_REFUSALS: Array<[string, () => Partial<SupervisorHooks>]> = [
  ['process restarted', () => ({
    observeInstance: jest.fn<Promise<InstanceObservation>, []>()
      .mockResolvedValueOnce(validInstance())
      .mockResolvedValueOnce(validInstance())
      .mockResolvedValueOnce({ ...validInstance(), processId: 49999 }),
  })],
  ['processStartedAt changed', () => ({
    observeInstance: jest.fn<Promise<InstanceObservation>, []>()
      .mockResolvedValueOnce(validInstance())
      .mockResolvedValueOnce(validInstance())
      .mockResolvedValueOnce({ ...validInstance(), processStartedAt: '2026-12-22T10:00:00.000Z' }),
  })],
  ['RAM hit 8 GiB stop threshold', () => ({
    observeInstance: jest.fn<Promise<InstanceObservation>, []>()
      .mockResolvedValueOnce(validInstance())
      .mockResolvedValueOnce(validInstance())
      .mockResolvedValueOnce(validInstance(STOP_FREE_BYTES)),
  })],
  ['lease lost exclusivity', () => ({
    observeLease: jest.fn<Promise<LeaseObservation>, []>()
      .mockResolvedValueOnce(validLease())
      .mockResolvedValueOnce(validLease())
      .mockResolvedValueOnce({ ...validLease(), exclusive: false }),
  })],
  ['source digest drifted', () => ({
    observeSource: jest.fn<Promise<SourceObservation>, []>()
      .mockResolvedValueOnce(validSource())
      .mockResolvedValueOnce(validSource())
      .mockResolvedValueOnce({ ...validSource(), testDigest: 'sha256:changed' }),
  })],
  ['admin silently reconnected', () => ({
    inspectAdmin: jest.fn<Promise<AdminObservation>, [AdminConnection]>()
      .mockResolvedValueOnce(validAdminObservation())
      .mockResolvedValueOnce(validAdminObservation())
      .mockResolvedValueOnce({ ...validAdminObservation(), connectionId: 'backend-admin-3' }),
  })],
  ['admin role changed', () => ({
    inspectAdmin: jest.fn<Promise<AdminObservation>, [AdminConnection]>()
      .mockResolvedValueOnce(validAdminObservation())
      .mockResolvedValueOnce(validAdminObservation())
      .mockResolvedValueOnce({ ...validAdminObservation(), effectiveRole: WORKER_ROLE }),
  })],
  ['target OID changed', () => ({
    inspectTarget: jest.fn<Promise<TargetDatabaseObservation>, [AdminConnection, string]>()
      .mockResolvedValueOnce(validTarget())
      .mockResolvedValueOnce({ ...validTarget(), databaseOid: CREATED_DB_OID + 9 }),
  })],
  ['target owner changed', () => ({
    inspectTarget: jest.fn<Promise<TargetDatabaseObservation>, [AdminConnection, string]>()
      .mockResolvedValueOnce(validTarget())
      .mockResolvedValueOnce({ ...validTarget(), ownerRole: 'rogue_owner' }),
  })],
  ['target databaseName changed', () => ({
    inspectTarget: jest.fn<Promise<TargetDatabaseObservation>, [AdminConnection, string]>()
      .mockResolvedValueOnce(validTarget())
      .mockResolvedValueOnce({ ...validTarget(), databaseName: 'qa_service_charge_fedcba9876543210fedcba9876543210' }),
  })],
  ['unexpected clients remain', () => ({
    inspectTarget: jest.fn<Promise<TargetDatabaseObservation>, [AdminConnection, string]>()
      .mockResolvedValueOnce(validTarget())
      .mockResolvedValueOnce({ ...validTarget(), unexpectedClientCount: 2 }),
  })],
]

const POST_GRANT_RECHECK_REFUSALS: Array<[string, (ctx: {
  hasGranted: () => boolean
  recordAdmin: (conn: AdminConnection) => void
}) => Partial<SupervisorHooks>]> = [
  ['stale target OID during grant', ({ hasGranted, recordAdmin }) => ({
    inspectTarget: jest.fn(async (conn: AdminConnection) => {
      recordAdmin(conn)
      return hasGranted()
        ? { ...validTarget(), databaseOid: CREATED_DB_OID + 1 }
        : validTarget()
    }),
  })],
  ['lost lease exclusivity during grant', ({ hasGranted }) => ({
    observeLease: jest.fn(async () => (
      hasGranted()
        ? { ...validLease(), exclusive: false }
        : validLease()
    )),
  })],
  ['changed admin connection during grant', ({ hasGranted, recordAdmin }) => ({
    inspectAdmin: jest.fn(async (conn: AdminConnection) => {
      recordAdmin(conn)
      return hasGranted()
        ? { ...validAdminObservation(), connectionId: 'backend-admin-post-grant' }
        : validAdminObservation()
    }),
  })],
  ['unexpected client during grant', ({ hasGranted, recordAdmin }) => ({
    inspectTarget: jest.fn(async (conn: AdminConnection) => {
      recordAdmin(conn)
      return hasGranted()
        ? { ...validTarget(), unexpectedClientCount: 1 }
        : validTarget()
    }),
  })],
]

const SECRET_ERROR_CASES: Array<[string, () => Partial<SupervisorHooks>]> = [
  ['preflight observeSource', () => ({ observeSource: jest.fn(async () => { throw new Error(SECRET_ERROR_TEXT) }) })],
  ['createDatabase', () => ({ createDatabase: jest.fn(async () => { throw new Error(SECRET_ERROR_TEXT) }) })],
  ['runWorker', () => ({ runWorker: jest.fn(async () => { throw new Error(SECRET_ERROR_TEXT) }) })],
  ['drain', () => ({ drain: jest.fn(async () => { throw new Error(SECRET_ERROR_TEXT) }) })],
  ['dropDatabase', () => ({ dropDatabase: jest.fn(async () => { throw new Error(SECRET_ERROR_TEXT) }) })],
  ['releaseAdmin', () => ({ releaseAdmin: jest.fn(async () => { throw new Error(SECRET_ERROR_TEXT) }) })],
]

describe('restaurant-019 supervisor contract', () => {
  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('runs the full supervised lifecycle with one pinned admin handle and a minimal LeaseManifest', async () => {
    let handedLease: LeaseManifest | undefined
    let instanceChecks = 0
    const { admin, base, hooks, events, adminRefs, releases, unexpectedAccess } = makeHarness({
      observeInstance: jest.fn(async () => {
        instanceChecks += 1
        events.push('observeInstance')
        return validInstance(instanceChecks === 1 ? MIN_START_FREE_BYTES : STOP_FREE_BYTES + 1)
      }),
      runWorker: jest.fn(async (lease: LeaseManifest) => {
        events.push('runWorker')
        handedLease = lease
      }),
    })

    const result = await superviseRestaurant019({ plan: makePlan(), hooks })

    expect(result).toEqual({
      ok: true,
      phase: 'complete',
      disposition: 'dropped',
      runId: RUN_ID,
      leaseId: LEASE_ID,
      revision: REVISION,
      databaseName: GENERATED_DB,
      databaseOid: CREATED_DB_OID,
      ownerRole: OWNER_ROLE,
      cleanupExecuted: true,
      adminReleased: true,
    })

    const createIdx = events.indexOf('createDatabase')
    const captureIdx = events.indexOf('captureDatabase')
    const workerIdx = events.indexOf('runWorker')
    const drainIdx = events.indexOf('drain')
    const grantIdx = events.indexOf('requestCleanupGrant')
    const dropIdx = events.indexOf('dropDatabase')
    const releaseIdx = events.indexOf('releaseAdmin')

    const expectedRecheckEvents = [
      'inspectAdmin',
      'inspectTarget',
      'observeInstance',
      'observeLease',
      'observeSource',
    ]
    const preCreateEvents = events.slice(0, createIdx)
    expect(preCreateEvents).toContain('observeSource')
    expect(preCreateEvents).toContain('observeLease')
    expect(preCreateEvents).toContain('observeInstance')
    expect(preCreateEvents).toContain('acquireAdmin')
    expect(preCreateEvents).toContain('inspectAdmin')
    expect(preCreateEvents).toContain('generateDatabaseName')
    expect(preCreateEvents).toContain('checkDatabaseAbsent')
    expect(events.indexOf('acquireAdmin')).toBeLessThan(events.indexOf('inspectAdmin'))
    expect(events.indexOf('inspectAdmin')).toBeLessThan(createIdx)
    expect(events.indexOf('generateDatabaseName')).toBeLessThan(events.indexOf('checkDatabaseAbsent'))
    expect(events.indexOf('checkDatabaseAbsent')).toBeLessThan(createIdx)
    expect(createIdx).toBeGreaterThan(-1)
    expect(captureIdx).toBe(createIdx + 1)
    expect(workerIdx).toBeGreaterThan(captureIdx)
    expect(drainIdx).toBeGreaterThan(workerIdx)
    expect(grantIdx).toBeGreaterThan(drainIdx)
    expect(dropIdx).toBeGreaterThan(grantIdx)
    expect(releaseIdx).toBeGreaterThan(dropIdx)
    expect(events.slice(captureIdx + 1, workerIdx).sort()).toEqual(expectedRecheckEvents)
    expect(events.slice(drainIdx + 1, grantIdx).sort()).toEqual(expectedRecheckEvents)
    expect(events.slice(grantIdx + 1, dropIdx).sort()).toEqual(expectedRecheckEvents)

    expect(handedLease).toEqual({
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
    })
    expect(Object.keys(handedLease as LeaseManifest).sort()).toEqual(LEASE_MANIFEST_KEYS)
    expect(Object.isFrozen(handedLease)).toBe(true)

    expect(base.acquireAdmin).toHaveBeenCalledTimes(1)
    expect(base.createDatabase).toHaveBeenCalledWith(admin, GENERATED_DB, OWNER_ROLE)
    expect(base.requestCleanupGrant).toHaveBeenCalledWith({
      runId: RUN_ID,
      leaseId: LEASE_ID,
      clusterId: CLUSTER_ID,
      databaseName: GENERATED_DB,
      databaseOid: CREATED_DB_OID,
      ownerRole: OWNER_ROLE,
    })
    expect(base.dropDatabase).toHaveBeenCalledWith(
      admin,
      { databaseName: GENERATED_DB, databaseOid: CREATED_DB_OID, ownerRole: OWNER_ROLE },
      GRANT_ID,
    )
    expect(base.observeInstance).toHaveBeenCalledTimes(4)
    expect(base.observeSource).toHaveBeenCalledTimes(4)
    expect(base.observeLease).toHaveBeenCalledTimes(4)
    expect(base.inspectAdmin).toHaveBeenCalledTimes(4)
    expect(base.inspectTarget).toHaveBeenCalledTimes(3)
    expectSinglePinnedAdmin(admin, adminRefs, releases)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it.each(INVALID_PLAN_CASES)('refuses invalid run plan before acquiring admin: %s', async (_label, mutate) => {
    const { base, hooks, unexpectedAccess } = makeHarness()
    const result = await superviseRestaurant019({ plan: mutate(makePlan()), hooks })
    expect(result.ok).toBe(false)
    expect(result.phase).toBe('admission')
    expect(result.disposition).toBe('none')
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(false)
    expect(base.acquireAdmin).not.toHaveBeenCalled()
    expect(base.createDatabase).not.toHaveBeenCalled()
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expect(base.releaseAdmin).not.toHaveBeenCalled()
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it.each<[string, SourceObservation]>([
    ['wrong revision', { ...validSource(), revision: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef' }],
    ['wrong testDigest', { ...validSource(), testDigest: 'sha256:ffffffff' }],
  ])('refuses before create on source mismatch: %s', async (_label, source) => {
    const { base, hooks, unexpectedAccess } = makeHarness({
      observeSource: jest.fn(async () => source),
    })
    const result = await superviseRestaurant019({ plan: makePlan(), hooks })
    expect(result.ok).toBe(false)
    expect(result.disposition).toBe('none')
    expect(result.cleanupExecuted).toBe(false)
    expect(base.createDatabase).not.toHaveBeenCalled()
    expect(base.runWorker).not.toHaveBeenCalled()
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it.each<[string, LeaseObservation]>([
    ['inactive lease', { ...validLease(), active: false }],
    ['non-exclusive lease', { ...validLease(), exclusive: false }],
    ['wrong runId', { ...validLease(), runId: 'run-other' }],
    ['wrong leaseId', { ...validLease(), leaseId: 'lease-other' }],
    ['wrong slotId', { ...validLease(), slotId: 'slot-other' }],
  ])('refuses before create on lease mismatch: %s', async (_label, lease) => {
    const { base, hooks, unexpectedAccess } = makeHarness({
      observeLease: jest.fn(async () => lease),
    })
    const result = await superviseRestaurant019({ plan: makePlan(), hooks })
    expect(result.ok).toBe(false)
    expect(result.disposition).toBe('none')
    expect(result.cleanupExecuted).toBe(false)
    expect(base.createDatabase).not.toHaveBeenCalled()
    expect(base.runWorker).not.toHaveBeenCalled()
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it.each(PRE_CREATE_INSTANCE_REFUSALS)('refuses before create on instance check failure: %s', async (_label, mutate) => {
    const { base, hooks, unexpectedAccess } = makeHarness({
      observeInstance: jest.fn(async () => mutate(validInstance())),
    })
    const result = await superviseRestaurant019({ plan: makePlan(), hooks })
    expect(result.ok).toBe(false)
    expect(result.disposition).toBe('none')
    expect(result.cleanupExecuted).toBe(false)
    expect(base.createDatabase).not.toHaveBeenCalled()
    expect(base.runWorker).not.toHaveBeenCalled()
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it.each(ADMIN_OBSERVATION_REFUSALS)('refuses before create on admin observation failure: %s', async (_label, mutate) => {
    const { admin, base, hooks, adminRefs, releases, unexpectedAccess } = makeHarness({
      inspectAdmin: jest.fn(async (conn: AdminConnection) => {
        adminRefs.push(conn)
        return mutate(validAdminObservation())
      }),
    })
    const result = await superviseRestaurant019({ plan: makePlan(), hooks })
    expect(result.ok).toBe(false)
    expect(result.disposition).toBe('none')
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(true)
    expect(base.acquireAdmin).toHaveBeenCalledTimes(1)
    expect(base.createDatabase).not.toHaveBeenCalled()
    expect(base.runWorker).not.toHaveBeenCalled()
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expectSinglePinnedAdmin(admin, adminRefs, releases)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it.each([
    '',
    'existing_database',
    'qa_service_charge_not-a-uuid',
    'qa_service_charge_0123456789abcdef0123456789abcde',
    'qa_service_charge_0123456789abcdef0123456789abcdef0',
    'other_prefix_0123456789abcdef0123456789abcdef',
  ])('refuses invalid generated database name before absence check: %s', async (badName) => {
    const { admin, base, hooks, adminRefs, releases, unexpectedAccess } = makeHarness({
      generateDatabaseName: jest.fn(() => badName),
    })
    const result = await superviseRestaurant019({ plan: makePlan(), hooks })
    expect(result.ok).toBe(false)
    expect(result.disposition).toBe('none')
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(true)
    expect(base.checkDatabaseAbsent).not.toHaveBeenCalled()
    expect(base.createDatabase).not.toHaveBeenCalled()
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expectSinglePinnedAdmin(admin, adminRefs, releases)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('refuses before create when generated UUID database name already exists', async () => {
    const { admin, base, hooks, adminRefs, releases, unexpectedAccess } = makeHarness({
      checkDatabaseAbsent: jest.fn(async (conn: AdminConnection) => {
        adminRefs.push(conn)
        return false
      }),
    })
    const result = await superviseRestaurant019({ plan: makePlan(), hooks })
    expect(result.ok).toBe(false)
    expect(result.disposition).toBe('none')
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(true)
    expect(base.createDatabase).not.toHaveBeenCalled()
    expect(base.runWorker).not.toHaveBeenCalled()
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expectSinglePinnedAdmin(admin, adminRefs, releases)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('refuses before create when acquireAdmin fails without retrying', async () => {
    const { base, hooks, unexpectedAccess } = makeHarness({
      acquireAdmin: jest.fn(async () => {
        throw new Error('admin unavailable')
      }),
    })
    const result = await superviseRestaurant019({ plan: makePlan(), hooks })
    expect(result.ok).toBe(false)
    expect(result.phase).toBe('acquire_admin')
    expect(result.disposition).toBe('none')
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(false)
    expect(base.acquireAdmin).toHaveBeenCalledTimes(1)
    expect(base.inspectAdmin).not.toHaveBeenCalled()
    expect(base.createDatabase).not.toHaveBeenCalled()
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expect(base.releaseAdmin).not.toHaveBeenCalled()
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('refuses before create when admin disconnects before creation without retrying acquire', async () => {
    const { admin, base, hooks, adminRefs, releases, unexpectedAccess } = makeHarness({
      checkDatabaseAbsent: jest.fn(async (conn: AdminConnection) => {
        adminRefs.push(conn)
        admin.lose()
        return true
      }),
    })
    const result = await superviseRestaurant019({ plan: makePlan(), hooks })
    expect(result.ok).toBe(false)
    expect(result.disposition).toBe('none')
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(true)
    expect(base.acquireAdmin).toHaveBeenCalledTimes(1)
    expect(base.createDatabase).not.toHaveBeenCalled()
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expectSinglePinnedAdmin(admin, adminRefs, releases)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('refuses before create when admin connected flag turns false without invoking onLost', async () => {
    let connected = true
    const silentAdmin: AdminConnection = {
      id: 'admin-silent-drop',
      get connected() {
        return connected
      },
      onLost: () => () => undefined,
    }
    const { base, hooks, adminRefs, releases, unexpectedAccess } = makeHarness({
      acquireAdmin: jest.fn(async () => silentAdmin),
      checkDatabaseAbsent: jest.fn(async (conn: AdminConnection) => {
        adminRefs.push(conn)
        connected = false
        return true
      }),
    })
    const result = await superviseRestaurant019({ plan: makePlan(), hooks })
    expect(result.ok).toBe(false)
    expect(result.disposition).toBe('none')
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(true)
    expect(base.acquireAdmin).toHaveBeenCalledTimes(1)
    expect(base.createDatabase).not.toHaveBeenCalled()
    expect(base.runWorker).not.toHaveBeenCalled()
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expectSinglePinnedAdmin(silentAdmin, adminRefs, releases)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('marks disposition ambiguous and does not capture, run worker, or drop when createDatabase throws', async () => {
    const { admin, base, hooks, adminRefs, releases, unexpectedAccess } = makeHarness({
      createDatabase: jest.fn(async (conn: AdminConnection) => {
        adminRefs.push(conn)
        throw new Error('create failed')
      }),
    })
    const result = await superviseRestaurant019({ plan: makePlan(), hooks })
    expect(result.ok).toBe(false)
    expect(result.phase).toBe('create')
    expect(result.disposition).toBe('ambiguous')
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(true)
    expect(base.createDatabase).toHaveBeenCalledTimes(1)
    expect(base.captureDatabase).not.toHaveBeenCalled()
    expect(base.runWorker).not.toHaveBeenCalled()
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expectSinglePinnedAdmin(admin, adminRefs, releases)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it.each(CAPTURE_REFUSALS)('retains database and refuses worker handoff on invalid capture: %s', async (_label, mutate) => {
    const { admin, base, hooks, adminRefs, releases, unexpectedAccess } = makeHarness({
      captureDatabase: jest.fn(async (conn: AdminConnection) => {
        adminRefs.push(conn)
        return mutate(validCaptured())
      }),
    })
    const result = await superviseRestaurant019({ plan: makePlan(), hooks })
    expect(result.ok).toBe(false)
    expect(result.phase).toBe('capture')
    expect(result.disposition).toBe('retained')
    expect(result.databaseName).toBe(GENERATED_DB)
    expect(result.databaseOid).toBeNull()
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(true)
    expect(base.runWorker).not.toHaveBeenCalled()
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expectSinglePinnedAdmin(admin, adminRefs, releases)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it.each(PRE_HANDOFF_REFUSALS)('retains database and refuses worker handoff on pre-handoff failure: %s', async (_label, makeOverrides) => {
    const { base, hooks, unexpectedAccess } = makeHarness(makeOverrides())
    const result = await superviseRestaurant019({ plan: makePlan(), hooks })
    expect(result.ok).toBe(false)
    expect(result.phase).toBe('pre_handoff')
    expect(result.disposition).toBe('retained')
    expect(result.databaseName).toBe(GENERATED_DB)
    expect(result.databaseOid).toBe(CREATED_DB_OID)
    expect(result.ownerRole).toBe(OWNER_ROLE)
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(true)
    expect(base.runWorker).not.toHaveBeenCalled()
    expect(base.requestCleanupGrant).not.toHaveBeenCalled()
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expect(base.acquireAdmin).toHaveBeenCalledTimes(1)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('retains database without cleanup when worker throws', async () => {
    const { admin, base, hooks, adminRefs, releases, unexpectedAccess } = makeHarness({
      runWorker: jest.fn(async () => {
        throw new Error('worker failed')
      }),
    })
    const result = await superviseRestaurant019({ plan: makePlan(), hooks })
    expect(result.ok).toBe(false)
    expect(result.phase).toBe('worker')
    expect(result.disposition).toBe('retained')
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(true)
    expect(base.runWorker).toHaveBeenCalledTimes(1)
    expect(base.requestCleanupGrant).not.toHaveBeenCalled()
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expectSinglePinnedAdmin(admin, adminRefs, releases)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it.each(DRAIN_REFUSALS)('retains database and refuses cleanup on drain failure: %s', async (_label, makeOverrides) => {
    const { base, hooks, unexpectedAccess } = makeHarness(makeOverrides())
    const result = await superviseRestaurant019({ plan: makePlan(), hooks })
    expect(result.ok).toBe(false)
    expect(result.phase).toBe('drain')
    expect(result.disposition).toBe('retained')
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(true)
    expect(base.drain).toHaveBeenCalledTimes(1)
    expect(base.requestCleanupGrant).not.toHaveBeenCalled()
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('retains database and refuses cleanup when admin disconnects during worker run', async () => {
    const { admin, base, hooks, adminRefs, releases, unexpectedAccess } = makeHarness({
      runWorker: jest.fn(async () => {
        admin.lose()
      }),
    })
    const result = await superviseRestaurant019({ plan: makePlan(), hooks })
    expect(result.ok).toBe(false)
    expect(result.disposition).toBe('retained')
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(true)
    expect(base.acquireAdmin).toHaveBeenCalledTimes(1)
    expect(base.requestCleanupGrant).not.toHaveBeenCalled()
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expectSinglePinnedAdmin(admin, adminRefs, releases)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it.each(PRE_GRANT_RECHECK_REFUSALS)('retains database and never requests grant or drops on cleanup recheck failure: %s', async (_label, makeOverrides) => {
    const { base, hooks, unexpectedAccess } = makeHarness(makeOverrides())
    const result = await superviseRestaurant019({ plan: makePlan(), hooks })
    expect(result.ok).toBe(false)
    expect(result.phase).toBe('recheck_cleanup')
    expect(result.disposition).toBe('retained')
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(true)
    expect(base.requestCleanupGrant).not.toHaveBeenCalled()
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expect(base.acquireAdmin).toHaveBeenCalledTimes(1)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it.each(CLEANUP_GRANT_REFUSALS)('retains database and refuses drop on invalid cleanup grant: %s', async (_label, grant) => {
    const { admin, base, hooks, adminRefs, releases, unexpectedAccess } = makeHarness({
      requestCleanupGrant: jest.fn(async () => grant),
    })
    const result = await superviseRestaurant019({ plan: makePlan(), hooks })
    expect(result.ok).toBe(false)
    expect(result.phase).toBe('cleanup')
    expect(result.disposition).toBe('retained')
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(true)
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expectSinglePinnedAdmin(admin, adminRefs, releases)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it.each(POST_GRANT_RECHECK_REFUSALS)('retains database and refuses drop on post-grant recheck failure: %s', async (_label, makeOverrides) => {
    let granted = false
    const extraAdminRefs: AdminConnection[] = []
    const { admin, base, hooks, adminRefs, releases, unexpectedAccess } = makeHarness({
      requestCleanupGrant: jest.fn(async () => {
        granted = true
        return validGrant()
      }),
      ...makeOverrides({
        hasGranted: () => granted,
        recordAdmin: (conn) => {
          extraAdminRefs.push(conn)
        },
      }),
    })
    const result = await superviseRestaurant019({ plan: makePlan(), hooks })
    expect(granted).toBe(true)
    expect(result.ok).toBe(false)
    expect(result.phase).toBe('recheck_cleanup')
    expect(result.disposition).toBe('retained')
    expect(result.databaseName).toBe(GENERATED_DB)
    expect(result.databaseOid).toBe(CREATED_DB_OID)
    expect(result.ownerRole).toBe(OWNER_ROLE)
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(true)
    expect(base.acquireAdmin).toHaveBeenCalledTimes(1)
    expect(base.requestCleanupGrant).toHaveBeenCalledTimes(1)
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expectSinglePinnedAdmin(admin, [...adminRefs, ...extraAdminRefs], releases)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it.each<[string, (grant: CleanupGrant) => void]>([
    ['grantId mutated during final recheck', (grant) => { grant.grantId = 'grant-mutated' }],
    ['authorized flag revoked during final recheck', (grant) => { grant.authorized = false }],
  ])('refuses cleanup when %s', async (_label, mutateGrant) => {
    const grant = validGrant()
    let granted = false
    let mutated = false
    const extraAdminRefs: AdminConnection[] = []
    const { admin, base, hooks, adminRefs, releases, unexpectedAccess } = makeHarness({
      requestCleanupGrant: jest.fn(async () => {
        granted = true
        return grant
      }),
      inspectTarget: jest.fn(async (conn: AdminConnection) => {
        extraAdminRefs.push(conn)
        if (granted && !mutated) {
          mutated = true
          mutateGrant(grant)
        }
        return validTarget()
      }),
    })
    const result = await superviseRestaurant019({ plan: makePlan(), hooks })
    expect(granted).toBe(true)
    expect(mutated).toBe(true)
    expect(result.ok).toBe(false)
    expect(result.disposition).toBe('retained')
    expect(result.databaseName).toBe(GENERATED_DB)
    expect(result.databaseOid).toBe(CREATED_DB_OID)
    expect(result.ownerRole).toBe(OWNER_ROLE)
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(true)
    expect(base.acquireAdmin).toHaveBeenCalledTimes(1)
    expect(base.requestCleanupGrant).toHaveBeenCalledTimes(1)
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expectSinglePinnedAdmin(admin, [...adminRefs, ...extraAdminRefs], releases)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('refuses drop when admin disconnects while awaiting cleanup grant', async () => {
    const { admin, base, hooks, adminRefs, releases, unexpectedAccess } = makeHarness({
      requestCleanupGrant: jest.fn(async () => {
        admin.lose()
        return validGrant()
      }),
    })
    const result = await superviseRestaurant019({ plan: makePlan(), hooks })
    expect(result.ok).toBe(false)
    expect(result.disposition).toBe('retained')
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(true)
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expectSinglePinnedAdmin(admin, adminRefs, releases)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('reports failed cleanup without retrying dropDatabase', async () => {
    const { admin, base, hooks, adminRefs, releases, unexpectedAccess } = makeHarness({
      dropDatabase: jest.fn(async (conn: AdminConnection) => {
        adminRefs.push(conn)
        throw new Error('drop rejected')
      }),
    })
    const result = await superviseRestaurant019({ plan: makePlan(), hooks })
    expect(result.ok).toBe(false)
    expect(result.phase).toBe('cleanup')
    expect(result.disposition).toBe('ambiguous')
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(true)
    expect(base.dropDatabase).toHaveBeenCalledTimes(1)
    expectSinglePinnedAdmin(admin, adminRefs, releases)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('does not report success when releasing pinned admin fails after drop', async () => {
    const { admin, base, hooks, adminRefs, releases, unexpectedAccess } = makeHarness({
      releaseAdmin: jest.fn(async (conn: AdminConnection) => {
        adminRefs.push(conn)
        throw new Error('release failed')
      }),
    })
    const result = await superviseRestaurant019({ plan: makePlan(), hooks })
    expect(result.ok).toBe(false)
    expect(result.phase).toBe('release_admin')
    expect(result.disposition).toBe('dropped')
    expect(result.cleanupExecuted).toBe(true)
    expect(result.adminReleased).toBe(false)
    expect(base.releaseAdmin).toHaveBeenCalledTimes(1)
    expect(adminRefs[adminRefs.length - 1]).toBe(admin)
    expect(releases).toEqual([])
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('snapshots plan and evidence so caller or hook mutations cannot alter bound identity', async () => {
    const plan = makePlan()
    const firstAdminObs = validAdminObservation()
    const captured = validCaptured()
    let adminInspectCount = 0
    let handedLease: LeaseManifest | undefined

    const { admin, base, hooks, adminRefs, releases, unexpectedAccess } = makeHarness({
      observeLease: jest.fn(async () => {
        plan.expectedOwnerRole = 'mutated_owner'
        plan.expectedAdminRole = 'mutated_admin'
        plan.requiredPrivileges.push('SUPERUSER')
        return validLease()
      }),
      inspectAdmin: jest.fn(async (conn: AdminConnection) => {
        adminRefs.push(conn)
        adminInspectCount += 1
        return adminInspectCount === 1 ? firstAdminObs : validAdminObservation()
      }),
      generateDatabaseName: jest.fn(() => {
        firstAdminObs.grantedPrivileges.length = 0
        return GENERATED_DB
      }),
      captureDatabase: jest.fn(async (conn: AdminConnection) => {
        adminRefs.push(conn)
        return captured
      }),
      inspectTarget: jest.fn(async (conn: AdminConnection) => {
        adminRefs.push(conn)
        captured.databaseOid = 99999
        captured.ownerRole = 'mutated_after_capture'
        return validTarget()
      }),
      runWorker: jest.fn(async (lease: LeaseManifest) => {
        handedLease = lease
        try {
          lease.databaseOid = 77777
        } catch {
          // Frozen manifest throws in strict mode, which is expected.
        }
      }),
    })

    const result = await superviseRestaurant019({ plan, hooks })

    expect(result.ok).toBe(true)
    expect(result.databaseOid).toBe(CREATED_DB_OID)
    expect(result.ownerRole).toBe(OWNER_ROLE)
    expect(Object.isFrozen(handedLease)).toBe(true)
    expect(handedLease?.databaseOid).toBe(CREATED_DB_OID)
    expect(handedLease?.ownerRole).toBe(OWNER_ROLE)
    expect(base.createDatabase).toHaveBeenCalledWith(admin, GENERATED_DB, OWNER_ROLE)
    expect(base.dropDatabase).toHaveBeenCalledWith(
      admin,
      { databaseName: GENERATED_DB, databaseOid: CREATED_DB_OID, ownerRole: OWNER_ROLE },
      GRANT_ID,
    )
    expectSinglePinnedAdmin(admin, adminRefs, releases)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('times out acquireAdmin and releases a late-arriving admin handle without using it', async () => {
    const enteredAcquire = deferred<void>()
    const lateAcquire = deferred<AdminConnection>()
    const lateAdmin = makeAdmin('admin-late')
    const { base, hooks, unexpectedAccess } = makeHarness({
      acquireAdmin: jest.fn(() => {
        enteredAcquire.resolve()
        return lateAcquire.promise
      }),
    })
    const plan = makePlan()
    const pending = superviseRestaurant019({ plan, hooks })
    await enteredAcquire.promise
    await jest.advanceTimersByTimeAsync(plan.timeouts.acquireMs)
    const result = await pending

    expect(result.ok).toBe(false)
    expect(result.phase).toBe('acquire_admin')
    expect(result.disposition).toBe('none')
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(false)

    lateAcquire.resolve(lateAdmin)
    await jest.advanceTimersByTimeAsync(0)

    expect(base.releaseAdmin).toHaveBeenCalledTimes(1)
    expect(base.releaseAdmin).toHaveBeenCalledWith(lateAdmin)
    expect(base.inspectAdmin).not.toHaveBeenCalled()
    expect(base.checkDatabaseAbsent).not.toHaveBeenCalled()
    expect(base.createDatabase).not.toHaveBeenCalled()
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('enforces overall timeout before acquireAdmin resolves when acquireMs is longer and releases the late handle unused', async () => {
    const enteredAcquire = deferred<void>()
    const lateAcquire = deferred<AdminConnection>()
    const lateAdmin = makeAdmin('admin-late-overall')
    const { base, hooks, unexpectedAccess } = makeHarness({
      acquireAdmin: jest.fn(() => {
        enteredAcquire.resolve()
        return lateAcquire.promise
      }),
    })
    const plan = makePlan({
      timeouts: {
        overallMs: 50,
        acquireMs: 200,
        verifyMs: 50,
        createMs: 50,
        workerMs: 50,
        drainMs: 50,
        cleanupMs: 50,
      },
    })
    const pending = superviseRestaurant019({ plan, hooks })
    await enteredAcquire.promise
    await jest.advanceTimersByTimeAsync(plan.timeouts.overallMs)
    const result = await pending

    expect(result.ok).toBe(false)
    expect(result.phase).toBe('acquire_admin')
    expect(result.disposition).toBe('none')
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(false)
    expect(base.releaseAdmin).not.toHaveBeenCalled()

    lateAcquire.resolve(lateAdmin)
    await jest.advanceTimersByTimeAsync(0)

    expect(base.acquireAdmin).toHaveBeenCalledTimes(1)
    expect(base.releaseAdmin).toHaveBeenCalledTimes(1)
    expect(base.releaseAdmin).toHaveBeenCalledWith(lateAdmin)
    expect(base.inspectAdmin).not.toHaveBeenCalled()
    expect(base.generateDatabaseName).not.toHaveBeenCalled()
    expect(base.checkDatabaseAbsent).not.toHaveBeenCalled()
    expect(base.createDatabase).not.toHaveBeenCalled()
    expect(base.captureDatabase).not.toHaveBeenCalled()
    expect(base.inspectTarget).not.toHaveBeenCalled()
    expect(base.runWorker).not.toHaveBeenCalled()
    expect(base.drain).not.toHaveBeenCalled()
    expect(base.requestCleanupGrant).not.toHaveBeenCalled()
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('times out inspectAdmin without creating database even on late valid resolution', async () => {
    const entered = deferred<void>()
    const lateInspect = deferred<AdminObservation>()
    const { admin, base, hooks, adminRefs, releases, unexpectedAccess } = makeHarness({
      inspectAdmin: jest.fn((conn: AdminConnection) => {
        adminRefs.push(conn)
        entered.resolve()
        return lateInspect.promise
      }),
    })
    const plan = makePlan()
    const pending = superviseRestaurant019({ plan, hooks })
    await entered.promise
    await jest.advanceTimersByTimeAsync(plan.timeouts.verifyMs)
    const result = await pending

    lateInspect.resolve(validAdminObservation())
    await jest.advanceTimersByTimeAsync(0)

    expect(result.ok).toBe(false)
    expect(result.disposition).toBe('none')
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(true)
    expect(base.checkDatabaseAbsent).not.toHaveBeenCalled()
    expect(base.createDatabase).not.toHaveBeenCalled()
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expectSinglePinnedAdmin(admin, adminRefs, releases)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('times out createDatabase as ambiguous and ignores late completion', async () => {
    const entered = deferred<void>()
    const lateCreate = deferred<void>()
    const { admin, base, hooks, adminRefs, releases, unexpectedAccess } = makeHarness({
      createDatabase: jest.fn((conn: AdminConnection) => {
        adminRefs.push(conn)
        entered.resolve()
        return lateCreate.promise
      }),
    })
    const plan = makePlan()
    const pending = superviseRestaurant019({ plan, hooks })
    await entered.promise
    await jest.advanceTimersByTimeAsync(plan.timeouts.createMs)
    const result = await pending

    lateCreate.resolve()
    await jest.advanceTimersByTimeAsync(0)

    expect(result.ok).toBe(false)
    expect(result.phase).toBe('create')
    expect(result.disposition).toBe('ambiguous')
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(true)
    expect(base.captureDatabase).not.toHaveBeenCalled()
    expect(base.runWorker).not.toHaveBeenCalled()
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expectSinglePinnedAdmin(admin, adminRefs, releases)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('times out captureDatabase and retains database even on late valid capture', async () => {
    const entered = deferred<void>()
    const lateCapture = deferred<CreatedDatabaseEvidence>()
    const { admin, base, hooks, adminRefs, releases, unexpectedAccess } = makeHarness({
      captureDatabase: jest.fn((conn: AdminConnection) => {
        adminRefs.push(conn)
        entered.resolve()
        return lateCapture.promise
      }),
    })
    const plan = makePlan()
    const pending = superviseRestaurant019({ plan, hooks })
    await entered.promise
    await jest.advanceTimersByTimeAsync(plan.timeouts.verifyMs)
    const result = await pending

    lateCapture.resolve(validCaptured())
    await jest.advanceTimersByTimeAsync(0)

    expect(result.ok).toBe(false)
    expect(result.phase).toBe('capture')
    expect(result.disposition).toBe('retained')
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(true)
    expect(base.runWorker).not.toHaveBeenCalled()
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expectSinglePinnedAdmin(admin, adminRefs, releases)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('times out runWorker and retains database without draining or dropping on late resolution', async () => {
    const entered = deferred<void>()
    const lateWorker = deferred<void>()
    const { admin, base, hooks, adminRefs, releases, unexpectedAccess } = makeHarness({
      runWorker: jest.fn(() => {
        entered.resolve()
        return lateWorker.promise
      }),
    })
    const plan = makePlan()
    const pending = superviseRestaurant019({ plan, hooks })
    await entered.promise
    await jest.advanceTimersByTimeAsync(plan.timeouts.workerMs)
    const result = await pending

    lateWorker.resolve()
    await jest.advanceTimersByTimeAsync(0)

    expect(result.ok).toBe(false)
    expect(result.phase).toBe('worker')
    expect(result.disposition).toBe('retained')
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(true)
    expect(base.drain).not.toHaveBeenCalled()
    expect(base.requestCleanupGrant).not.toHaveBeenCalled()
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expectSinglePinnedAdmin(admin, adminRefs, releases)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('times out drain and refuses cleanup even on late acknowledgment', async () => {
    const entered = deferred<void>()
    const lateDrain = deferred<DrainObservation>()
    const { admin, base, hooks, adminRefs, releases, unexpectedAccess } = makeHarness({
      drain: jest.fn(() => {
        entered.resolve()
        return lateDrain.promise
      }),
    })
    const plan = makePlan()
    const pending = superviseRestaurant019({ plan, hooks })
    await entered.promise
    await jest.advanceTimersByTimeAsync(plan.timeouts.drainMs)
    const result = await pending

    lateDrain.resolve({ acknowledged: true, activeClients: 0 })
    await jest.advanceTimersByTimeAsync(0)

    expect(result.ok).toBe(false)
    expect(result.phase).toBe('drain')
    expect(result.disposition).toBe('retained')
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(true)
    expect(base.requestCleanupGrant).not.toHaveBeenCalled()
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expectSinglePinnedAdmin(admin, adminRefs, releases)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('times out requestCleanupGrant and never drops even on late grant', async () => {
    const entered = deferred<void>()
    const lateGrant = deferred<CleanupGrant>()
    const { admin, base, hooks, adminRefs, releases, unexpectedAccess } = makeHarness({
      requestCleanupGrant: jest.fn(() => {
        entered.resolve()
        return lateGrant.promise
      }),
    })
    const plan = makePlan()
    const pending = superviseRestaurant019({ plan, hooks })
    await entered.promise
    await jest.advanceTimersByTimeAsync(plan.timeouts.cleanupMs)
    const result = await pending

    lateGrant.resolve(validGrant())
    await jest.advanceTimersByTimeAsync(0)

    expect(result.ok).toBe(false)
    expect(result.phase).toBe('cleanup')
    expect(result.disposition).toBe('retained')
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(true)
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expectSinglePinnedAdmin(admin, adminRefs, releases)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('times out dropDatabase as ambiguous without retrying', async () => {
    const entered = deferred<void>()
    const lateDrop = deferred<void>()
    const { admin, base, hooks, adminRefs, releases, unexpectedAccess } = makeHarness({
      dropDatabase: jest.fn((conn: AdminConnection) => {
        adminRefs.push(conn)
        entered.resolve()
        return lateDrop.promise
      }),
    })
    const plan = makePlan()
    const pending = superviseRestaurant019({ plan, hooks })
    await entered.promise
    await jest.advanceTimersByTimeAsync(plan.timeouts.cleanupMs)
    const result = await pending

    lateDrop.resolve()
    await jest.advanceTimersByTimeAsync(0)

    expect(result.ok).toBe(false)
    expect(result.phase).toBe('cleanup')
    expect(result.disposition).toBe('ambiguous')
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(true)
    expect(base.dropDatabase).toHaveBeenCalledTimes(1)
    expectSinglePinnedAdmin(admin, adminRefs, releases)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('enforces overall watchdog deadline and retains database without cleanup', async () => {
    const enteredCreate = deferred<void>()
    const createGate = deferred<void>()
    const enteredWorker = deferred<void>()
    const lateWorker = deferred<void>()
    const { admin, base, hooks, adminRefs, releases, unexpectedAccess } = makeHarness({
      createDatabase: jest.fn((conn: AdminConnection) => {
        adminRefs.push(conn)
        enteredCreate.resolve()
        return createGate.promise
      }),
      runWorker: jest.fn(() => {
        enteredWorker.resolve()
        return lateWorker.promise
      }),
    })
    const plan = makePlan({
      timeouts: {
        overallMs: 120,
        acquireMs: 100,
        verifyMs: 100,
        createMs: 100,
        workerMs: 100,
        drainMs: 100,
        cleanupMs: 100,
      },
    })
    const pending = superviseRestaurant019({ plan, hooks })
    await enteredCreate.promise
    await jest.advanceTimersByTimeAsync(60)
    createGate.resolve()
    await enteredWorker.promise
    await jest.advanceTimersByTimeAsync(60)
    const result = await pending

    lateWorker.resolve()
    await jest.advanceTimersByTimeAsync(0)

    expect(result.ok).toBe(false)
    expect(result.phase).toBe('worker')
    expect(result.disposition).toBe('retained')
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(true)
    expect(base.drain).not.toHaveBeenCalled()
    expect(base.requestCleanupGrant).not.toHaveBeenCalled()
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expectSinglePinnedAdmin(admin, adminRefs, releases)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('ignores a valid grant arriving while releaseAdmin is delayed after overall timeout', async () => {
    const enteredDrain = deferred<void>()
    const drainGate = deferred<DrainObservation>()
    const enteredGrant = deferred<void>()
    const lateGrant = deferred<CleanupGrant>()
    const enteredRelease = deferred<void>()
    const releaseGate = deferred<void>()
    const { admin, base, hooks, adminRefs, releases, unexpectedAccess } = makeHarness({
      drain: jest.fn(() => {
        enteredDrain.resolve()
        return drainGate.promise
      }),
      requestCleanupGrant: jest.fn(() => {
        enteredGrant.resolve()
        return lateGrant.promise
      }),
      releaseAdmin: jest.fn((conn: AdminConnection) => {
        adminRefs.push(conn)
        enteredRelease.resolve()
        return releaseGate.promise.then(() => {
          releases.push(conn)
        })
      }),
    })
    const plan = makePlan({
      timeouts: {
        overallMs: 120,
        acquireMs: 100,
        verifyMs: 100,
        createMs: 100,
        workerMs: 100,
        drainMs: 100,
        cleanupMs: 100,
      },
    })
    let settled = false
    const pending = superviseRestaurant019({ plan, hooks }).then((value) => {
      settled = true
      return value
    })
    await enteredDrain.promise
    await jest.advanceTimersByTimeAsync(60)
    drainGate.resolve({ acknowledged: true, activeClients: 0 })
    await enteredGrant.promise
    await jest.advanceTimersByTimeAsync(60)
    await enteredRelease.promise
    expect(settled).toBe(false)
    expect(base.dropDatabase).not.toHaveBeenCalled()

    lateGrant.resolve(validGrant())
    await jest.advanceTimersByTimeAsync(0)
    expect(settled).toBe(false)
    expect(base.dropDatabase).not.toHaveBeenCalled()

    releaseGate.resolve()
    await jest.advanceTimersByTimeAsync(0)
    const result = await pending

    expect(settled).toBe(true)
    expect(result.ok).toBe(false)
    expect(result.phase).toBe('cleanup')
    expect(result.disposition).toBe('retained')
    expect(result.databaseName).toBe(GENERATED_DB)
    expect(result.databaseOid).toBe(CREATED_DB_OID)
    expect(result.ownerRole).toBe(OWNER_ROLE)
    expect(result.cleanupExecuted).toBe(false)
    expect(result.adminReleased).toBe(true)
    expect(base.requestCleanupGrant).toHaveBeenCalledTimes(1)
    expect(base.dropDatabase).not.toHaveBeenCalled()
    expectSinglePinnedAdmin(admin, adminRefs, releases)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it('times out releaseAdmin cleanly and reports failure', async () => {
    const enteredRelease = deferred<void>()
    const lateRelease = deferred<void>()
    const { admin, base, hooks, adminRefs, unexpectedAccess } = makeHarness({
      releaseAdmin: jest.fn((conn: AdminConnection) => {
        adminRefs.push(conn)
        enteredRelease.resolve()
        return lateRelease.promise
      }),
    })
    const plan = makePlan()
    const pending = superviseRestaurant019({ plan, hooks })
    await enteredRelease.promise
    await jest.advanceTimersByTimeAsync(plan.timeouts.cleanupMs)
    const result = await pending

    lateRelease.resolve()
    await jest.advanceTimersByTimeAsync(0)

    expect(result.ok).toBe(false)
    expect(result.phase).toBe('release_admin')
    expect(result.disposition).toBe('dropped')
    expect(result.cleanupExecuted).toBe(true)
    expect(result.adminReleased).toBe(false)
    expect(base.releaseAdmin).toHaveBeenCalledTimes(1)
    expect(base.releaseAdmin).toHaveBeenCalledWith(admin)
    expect(unexpectedAccess).toEqual([])
  }, 2000)

  it.each(SECRET_ERROR_CASES)('sanitizes failure output when %s throws secret-bearing errors', async (_label, makeOverrides) => {
    const { hooks, unexpectedAccess } = makeHarness(makeOverrides())
    const result = await superviseRestaurant019({ plan: makePlan(), hooks })
    expect(result.ok).toBe(false)
    expect(result.failure).toBeDefined()
    expect(typeof result.failure?.code).toBe('string')
    expect(result.failure?.code.length).toBeGreaterThan(0)
    expect(typeof result.failure?.message).toBe('string')
    expect(result.failure?.message.length).toBeGreaterThan(0)
    expectNoSecrets(result)
    expect(unexpectedAccess).toEqual([])
  }, 2000)
})
