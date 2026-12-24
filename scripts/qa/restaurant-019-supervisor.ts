/**
 * Synthetic supervisor state machine for the restaurant T070 disposable-database
 * lifecycle (decision 123 — local design note only; this file carries no
 * execution, provisioning or cleanup authority).
 *
 * The module is deliberately inert: importing it has no effect, and the whole
 * lifecycle (identity admission, administration handle pinning, creation,
 * evidence capture, worker handoff, drain, cleanup grant, removal) is expressed
 * as a bounded state machine over caller-supplied hooks. It opens no connection,
 * reads no environment, touches no filesystem, process, network or database.
 * It never retries, never falls through, and never removes anything on an
 * ambiguous target: any missing, conflicting, stale or ambiguous evidence stops
 * the run and leaves the resource retained for explicit review.
 *
 * Failure reporting is sanitized by construction: hook exception text is never
 * echoed, because it may carry credentials, URLs or query payloads. Only fixed
 * failure codes and generic messages leave this module.
 *
 * Termination discipline: once any deadline expires or any refusal fires, the
 * machine marks itself `stopping` BEFORE awaiting the pinned release, so no
 * late hook resolution (grant, capture, worker completion, late acquisition)
 * can advance the lifecycle while that release is still pending. The only
 * import is a type import of `LeaseManifest`, so the compiled module has no
 * runtime dependencies at all.
 */

import type { LeaseManifest } from '../../src/lib/db/test-support/restaurant-019-verified-pool'

const GIB = 1024 ** 3
const MIN_START_FREE_BYTES = 14 * GIB
const STOP_FREE_BYTES = 8 * GIB
const MAX_TIMER_MS = 2147483647
const REQUIRED_DATABASE_NAME_PREFIX = 'qa_service_charge_'
const UUID_SUFFIX_PATTERN = /^[0-9a-f]{32}$/
const PG18_VERSION_PATTERN = /^18\.\d+(\.\d+)*$/

export interface SupervisorTimeouts {
  readonly overallMs: number
  readonly acquireMs: number
  readonly verifyMs: number
  readonly createMs: number
  readonly workerMs: number
  readonly drainMs: number
  readonly cleanupMs: number
}

export interface SupervisorMemoryLimits {
  readonly minStartFreeBytes: number
  readonly stopFreeBytes: number
}

export interface SupervisorPlan {
  readonly runId: string
  readonly leaseId: string
  readonly slotId: string
  readonly expectedRevision: string
  readonly expectedTestDigest: string
  readonly expectedClusterId: string
  readonly expectedServerVersion: string
  readonly expectedDataRoot: string
  readonly expectedProcessId: number
  readonly expectedProcessStartedAt: string
  readonly expectedLocalPort: number
  readonly expectedLocalPortOwnerPid: number
  readonly expectedAdminDatabase: string
  readonly expectedAdminDatabaseOid: number
  readonly expectedAdminRole: string
  readonly expectedOwnerRole: string
  readonly expectedWorkerRole: string
  readonly requiredPrivileges: string[]
  readonly databaseNamePrefix: string
  readonly timeouts: SupervisorTimeouts
  readonly memory: SupervisorMemoryLimits
}

export interface AdminConnection {
  readonly id: string
  readonly connected: boolean
  onLost(listener: () => void): () => void
}

export interface SourceObservation {
  revision: string
  testDigest: string
}

export interface LeaseObservation {
  runId: string
  leaseId: string
  slotId: string
  active: boolean
  exclusive: boolean
}

export interface InstanceObservation {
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

export interface AdminObservation {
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

export interface CreatedDatabaseEvidence {
  databaseName: string
  databaseOid: number
  ownerRole: string
}

export interface TargetDatabaseObservation {
  databaseName: string
  databaseOid: number
  ownerRole: string
  unexpectedClientCount: number
}

export interface DrainObservation {
  acknowledged: boolean
  activeClients: number
}

export interface CleanupTarget {
  readonly runId: string
  readonly leaseId: string
  readonly clusterId: string
  readonly databaseName: string
  readonly databaseOid: number
  readonly ownerRole: string
}

export interface CleanupGrant {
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

export interface SupervisorHooks {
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

export interface SuperviseArgs {
  plan: SupervisorPlan
  hooks: SupervisorHooks
}

export type SupervisionPhase =
  | 'admission'
  | 'acquire_admin'
  | 'verify_admin'
  | 'create'
  | 'capture'
  | 'pre_handoff'
  | 'worker'
  | 'drain'
  | 'recheck_cleanup'
  | 'cleanup'
  | 'release_admin'
  | 'complete'

export type SupervisionDisposition = 'none' | 'retained' | 'ambiguous' | 'dropped'

export type SupervisionFailureCode =
  | 'PLAN_REJECTED'
  | 'SOURCE_EVIDENCE_REJECTED'
  | 'LEASE_EVIDENCE_REJECTED'
  | 'INSTANCE_EVIDENCE_REJECTED'
  | 'ADMIN_EVIDENCE_REJECTED'
  | 'NAME_EVIDENCE_REJECTED'
  | 'NAME_ALREADY_PRESENT'
  | 'ADMIN_UNAVAILABLE'
  | 'ADMIN_CONNECTION_LOST'
  | 'CREATE_UNRESOLVED'
  | 'CAPTURE_EVIDENCE_REJECTED'
  | 'WORKER_FAILED'
  | 'DRAIN_EVIDENCE_REJECTED'
  | 'TARGET_EVIDENCE_REJECTED'
  | 'GRANT_EVIDENCE_REJECTED'
  | 'DROP_UNRESOLVED'
  | 'RELEASE_FAILED'
  | 'DEADLINE_EXCEEDED'

export interface SupervisionFailure {
  readonly code: SupervisionFailureCode
  readonly message: string
}

export interface SupervisorResult {
  readonly ok: boolean
  readonly phase: SupervisionPhase
  readonly disposition: SupervisionDisposition
  readonly runId: string
  readonly leaseId: string
  readonly revision: string
  readonly databaseName: string | null
  readonly databaseOid: number | null
  readonly ownerRole: string | null
  readonly cleanupExecuted: boolean
  readonly adminReleased: boolean
  readonly failure?: SupervisionFailure
}

interface TargetBinding {
  readonly databaseName: string
  readonly databaseOid: number
  readonly ownerRole: string
}

interface GrantSnapshot {
  readonly grantId: string
  readonly runId: string
  readonly leaseId: string
  readonly clusterId: string
  readonly databaseName: string
  readonly databaseOid: number
  readonly ownerRole: string
  readonly scope: 'drop_created_database'
  readonly authorized: boolean
  readonly used: boolean | undefined
}

interface PlanSnapshot {
  readonly runId: string
  readonly leaseId: string
  readonly slotId: string
  readonly expectedRevision: string
  readonly expectedTestDigest: string
  readonly expectedClusterId: string
  readonly expectedServerVersion: string
  readonly expectedDataRoot: string
  readonly expectedProcessId: number
  readonly expectedProcessStartedAt: string
  readonly expectedLocalPort: number
  readonly expectedLocalPortOwnerPid: number
  readonly expectedAdminDatabase: string
  readonly expectedAdminDatabaseOid: number
  readonly expectedAdminRole: string
  readonly expectedOwnerRole: string
  readonly expectedWorkerRole: string
  readonly requiredPrivileges: readonly string[]
  readonly databaseNamePrefix: string
  readonly timeouts: SupervisorTimeouts
  readonly memory: SupervisorMemoryLimits
}

type Timer = ReturnType<typeof setTimeout>

type BoundedOutcome<T> =
  | { readonly kind: 'resolved'; readonly value: T }
  | { readonly kind: 'rejected' }
  | { readonly kind: 'timeout' }

const FAILURE_MESSAGES: Record<SupervisionFailureCode, string> = {
  PLAN_REJECTED: 'Run plan rejected before admission: required plan evidence is missing or unsafe.',
  SOURCE_EVIDENCE_REJECTED: 'Source evidence rejected: revision or test digest does not match the run plan.',
  LEASE_EVIDENCE_REJECTED: 'Lease evidence rejected: lease is absent, inactive, non-exclusive or mismatched.',
  INSTANCE_EVIDENCE_REJECTED: 'Instance evidence rejected: identity, posture, port ownership or memory budget does not match the run plan.',
  ADMIN_EVIDENCE_REJECTED: 'Administration evidence rejected: identity, privileges or pinned connection state does not match the run plan.',
  NAME_EVIDENCE_REJECTED: 'Generated database name rejected: prefix or UUID suffix is malformed.',
  NAME_ALREADY_PRESENT: 'Generated database name is already present; creation refused without fallback.',
  ADMIN_UNAVAILABLE: 'Administration handle could not be acquired and validated; no retry is attempted.',
  ADMIN_CONNECTION_LOST: 'The pinned administration connection was lost; no further lifecycle step is attempted.',
  CREATE_UNRESOLVED: 'Database creation did not complete; the outcome is ambiguous and nothing is cleaned automatically.',
  CAPTURE_EVIDENCE_REJECTED: 'Created-database evidence rejected: name, OID or owner does not bind to this run.',
  WORKER_FAILED: 'Worker run failed or lost its supervision context; the database is retained.',
  DRAIN_EVIDENCE_REJECTED: 'Drain outcome rejected: acknowledgment missing or unexpected clients remain.',
  TARGET_EVIDENCE_REJECTED: 'Target evidence rejected: name, OID, owner or unexpected-client count does not match the bound identity.',
  GRANT_EVIDENCE_REJECTED: 'Cleanup grant rejected: missing, unauthorized, out of scope, mismatched or modified after approval.',
  DROP_UNRESOLVED: 'Database removal did not complete; the outcome is ambiguous and no retry is attempted.',
  RELEASE_FAILED: 'Pinned administration handle could not be released cleanly.',
  DEADLINE_EXCEEDED: 'A supervision deadline elapsed before the step settled; the late resolution is quarantined.',
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function planString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key]
  return typeof value === 'string' && value.trim().length > 0 ? value : null
}

function planPositiveInteger(record: Record<string, unknown>, key: string): number | null {
  const value = record[key]
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null
}

function planPort(record: Record<string, unknown>, key: string): number | null {
  const value = record[key]
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 65535 ? value : null
}

function validTimeoutValue(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= MAX_TIMER_MS
}

function planTimeouts(record: Record<string, unknown>): SupervisorTimeouts | null {
  const raw = record.timeouts
  if (!isRecord(raw)) return null
  const keys: Array<keyof SupervisorTimeouts> = [
    'overallMs',
    'acquireMs',
    'verifyMs',
    'createMs',
    'workerMs',
    'drainMs',
    'cleanupMs',
  ]
  const snapshot: Record<keyof SupervisorTimeouts, number> = {
    overallMs: 0,
    acquireMs: 0,
    verifyMs: 0,
    createMs: 0,
    workerMs: 0,
    drainMs: 0,
    cleanupMs: 0,
  }
  for (const key of keys) {
    const value = raw[key]
    if (!validTimeoutValue(value)) return null
    snapshot[key] = value
  }
  return Object.freeze(snapshot)
}

function planMemory(record: Record<string, unknown>): SupervisorMemoryLimits | null {
  const raw = record.memory
  if (!isRecord(raw)) return null
  const minStartFreeBytes = raw.minStartFreeBytes
  const stopFreeBytes = raw.stopFreeBytes
  if (typeof minStartFreeBytes !== 'number' || !Number.isFinite(minStartFreeBytes)) return null
  if (typeof stopFreeBytes !== 'number' || !Number.isFinite(stopFreeBytes)) return null
  if (minStartFreeBytes < MIN_START_FREE_BYTES) return null
  if (stopFreeBytes < STOP_FREE_BYTES) return null
  if (minStartFreeBytes <= stopFreeBytes) return null
  return Object.freeze({ minStartFreeBytes, stopFreeBytes })
}

function planPrivileges(record: Record<string, unknown>): readonly string[] | null {
  const raw = record.requiredPrivileges
  if (!Array.isArray(raw) || raw.length === 0) return null
  if (!raw.every((item) => typeof item === 'string' && item.trim().length > 0)) return null
  return Object.freeze([...(raw as string[])])
}

/**
 * Snapshots the run plan once, before any hook runs, so later caller or hook
 * mutations cannot move the identity the supervisor enforces. Returns null for
 * any plan that is missing fields, malformed, non-PG18, self-contradictory
 * (worker role equal to admin role), outside the enforced memory budgets, or
 * whose database name prefix is not the single approved T070 prefix — all
 * before any resource hook can run.
 */
function snapshotPlan(plan: unknown): PlanSnapshot | null {
  if (!isRecord(plan)) return null
  const runId = planString(plan, 'runId')
  const leaseId = planString(plan, 'leaseId')
  const slotId = planString(plan, 'slotId')
  const expectedRevision = planString(plan, 'expectedRevision')
  const expectedTestDigest = planString(plan, 'expectedTestDigest')
  const expectedClusterId = planString(plan, 'expectedClusterId')
  const expectedServerVersion = planString(plan, 'expectedServerVersion')
  const expectedDataRoot = planString(plan, 'expectedDataRoot')
  const expectedProcessStartedAt = planString(plan, 'expectedProcessStartedAt')
  const expectedAdminDatabase = planString(plan, 'expectedAdminDatabase')
  const expectedAdminRole = planString(plan, 'expectedAdminRole')
  const expectedOwnerRole = planString(plan, 'expectedOwnerRole')
  const expectedWorkerRole = planString(plan, 'expectedWorkerRole')
  const databaseNamePrefix = planString(plan, 'databaseNamePrefix')
  const expectedProcessId = planPositiveInteger(plan, 'expectedProcessId')
  const expectedLocalPortOwnerPid = planPositiveInteger(plan, 'expectedLocalPortOwnerPid')
  const expectedAdminDatabaseOid = planPositiveInteger(plan, 'expectedAdminDatabaseOid')
  const expectedLocalPort = planPort(plan, 'expectedLocalPort')
  const timeouts = planTimeouts(plan)
  const memory = planMemory(plan)
  const requiredPrivileges = planPrivileges(plan)
  if (
    runId === null ||
    leaseId === null ||
    slotId === null ||
    expectedRevision === null ||
    expectedTestDigest === null ||
    expectedClusterId === null ||
    expectedServerVersion === null ||
    expectedDataRoot === null ||
    expectedProcessStartedAt === null ||
    expectedAdminDatabase === null ||
    expectedAdminRole === null ||
    expectedOwnerRole === null ||
    expectedWorkerRole === null ||
    databaseNamePrefix === null ||
    expectedProcessId === null ||
    expectedLocalPortOwnerPid === null ||
    expectedAdminDatabaseOid === null ||
    expectedLocalPort === null ||
    timeouts === null ||
    memory === null ||
    requiredPrivileges === null
  ) {
    return null
  }
  if (!PG18_VERSION_PATTERN.test(expectedServerVersion)) return null
  if (expectedAdminRole === expectedWorkerRole) return null
  // The generated database namespace is pinned by decision 123; any other
  // prefix is unsafe and fails admission before the admin handle is acquired.
  if (databaseNamePrefix !== REQUIRED_DATABASE_NAME_PREFIX) return null
  return Object.freeze({
    runId,
    leaseId,
    slotId,
    expectedRevision,
    expectedTestDigest,
    expectedClusterId,
    expectedServerVersion,
    expectedDataRoot,
    expectedProcessId,
    expectedProcessStartedAt,
    expectedLocalPort,
    expectedLocalPortOwnerPid,
    expectedAdminDatabase,
    expectedAdminDatabaseOid,
    expectedAdminRole,
    expectedOwnerRole,
    expectedWorkerRole,
    requiredPrivileges,
    databaseNamePrefix,
    timeouts,
    memory,
  })
}

function validSourceEvidence(snapshot: PlanSnapshot, value: unknown): value is SourceObservation {
  return isRecord(value)
    && value.revision === snapshot.expectedRevision
    && value.testDigest === snapshot.expectedTestDigest
}

function validLeaseEvidence(snapshot: PlanSnapshot, value: unknown): value is LeaseObservation {
  return isRecord(value)
    && value.runId === snapshot.runId
    && value.leaseId === snapshot.leaseId
    && value.slotId === snapshot.slotId
    && value.active === true
    && value.exclusive === true
}

function validInstanceEvidence(
  snapshot: PlanSnapshot,
  memoryRule: 'start' | 'stop',
  value: unknown,
): value is InstanceObservation {
  if (!isRecord(value)) return false
  const identityMatch = value.clusterId === snapshot.expectedClusterId
    && value.serverVersion === snapshot.expectedServerVersion
    && value.dataRoot === snapshot.expectedDataRoot
    && value.processId === snapshot.expectedProcessId
    && value.processStartedAt === snapshot.expectedProcessStartedAt
    && value.localPort === snapshot.expectedLocalPort
    && value.localPortOwnerPid === snapshot.expectedLocalPortOwnerPid
  const postureMatch = value.dedicated === true
    && value.disposable === true
    && value.loopbackOnly === true
    && value.sharedDataDir === false
  const freeMemoryBytes = value.freeMemoryBytes
  const memoryOk = typeof freeMemoryBytes === 'number'
    && Number.isFinite(freeMemoryBytes)
    && freeMemoryBytes >= 0
    && (memoryRule === 'start'
      ? freeMemoryBytes >= snapshot.memory.minStartFreeBytes
      : freeMemoryBytes > snapshot.memory.stopFreeBytes)
  return identityMatch && postureMatch && memoryOk
}

function privilegesCovered(required: readonly string[], granted: unknown): boolean {
  if (!Array.isArray(granted)) return false
  if (!granted.every((item) => typeof item === 'string')) return false
  const grantedNames = granted as readonly string[]
  return required.every((name) => grantedNames.includes(name))
}

function validAdminObservationEvidence(
  snapshot: PlanSnapshot,
  pinnedConnectionId: string | null,
  handleId: string,
  value: unknown,
): value is AdminObservation {
  if (!isRecord(value)) return false
  const identityMatch = value.clusterId === snapshot.expectedClusterId
    && value.serverVersion === snapshot.expectedServerVersion
    && value.databaseName === snapshot.expectedAdminDatabase
    && value.databaseOid === snapshot.expectedAdminDatabaseOid
    && value.effectiveRole === snapshot.expectedAdminRole
    && value.processId === snapshot.expectedProcessId
    && value.processStartedAt === snapshot.expectedProcessStartedAt
    && value.localPort === snapshot.expectedLocalPort
    && value.localPortOwnerPid === snapshot.expectedLocalPortOwnerPid
  // Backend connection identity must be present, distinct from the local handle
  // id, and stable across every check of the run.
  const connectionStable = typeof value.connectionId === 'string'
    && value.connectionId.length > 0
    && (pinnedConnectionId === null ? value.connectionId !== handleId : value.connectionId === pinnedConnectionId)
  return identityMatch && connectionStable && privilegesCovered(snapshot.requiredPrivileges, value.grantedPrivileges)
}

function validCapturedEvidence(
  snapshot: PlanSnapshot,
  generatedName: string,
  value: unknown,
): value is CreatedDatabaseEvidence {
  if (!isRecord(value)) return false
  const databaseOid = value.databaseOid
  return value.databaseName === generatedName
    && typeof databaseOid === 'number'
    && Number.isInteger(databaseOid)
    && databaseOid > 0
    && databaseOid !== snapshot.expectedAdminDatabaseOid
    && value.ownerRole === snapshot.expectedOwnerRole
}

function validTargetEvidence(target: TargetBinding, value: unknown): value is TargetDatabaseObservation {
  return isRecord(value)
    && value.databaseName === target.databaseName
    && value.databaseOid === target.databaseOid
    && value.ownerRole === target.ownerRole
    && value.unexpectedClientCount === 0
}

function validDrainEvidence(value: unknown): value is DrainObservation {
  return isRecord(value) && value.acknowledged === true && value.activeClients === 0
}

function validGrantEvidence(snapshot: PlanSnapshot, target: TargetBinding, value: unknown): value is CleanupGrant {
  return isRecord(value)
    && typeof value.grantId === 'string'
    && value.grantId.length > 0
    && value.scope === 'drop_created_database'
    && value.authorized === true
    && value.used !== true
    && value.runId === snapshot.runId
    && value.leaseId === snapshot.leaseId
    && value.clusterId === snapshot.expectedClusterId
    && value.databaseName === target.databaseName
    && value.databaseOid === target.databaseOid
    && value.ownerRole === target.ownerRole
}

/**
 * Compares the live grant against its immutable approved snapshot after the
 * final recheck. Every field, including grantId, authorized and used, must be
 * byte-identical: any change revokes the drop.
 */
function grantMatchesApprovedSnapshot(snapshot: GrantSnapshot, grant: CleanupGrant): boolean {
  return grant.grantId === snapshot.grantId
    && grant.runId === snapshot.runId
    && grant.leaseId === snapshot.leaseId
    && grant.clusterId === snapshot.clusterId
    && grant.databaseName === snapshot.databaseName
    && grant.databaseOid === snapshot.databaseOid
    && grant.ownerRole === snapshot.ownerRole
    && grant.scope === snapshot.scope
    && grant.authorized === snapshot.authorized
    && grant.used === snapshot.used
}

function validAdminHandle(value: unknown): value is AdminConnection {
  if (!isRecord(value)) return false
  return typeof value.id === 'string'
    && value.id.length > 0
    && value.connected === true
    && typeof value.onLost === 'function'
}

function isGeneratedNameValid(prefix: string, candidate: unknown): candidate is string {
  if (typeof candidate !== 'string') return false
  if (!candidate.startsWith(prefix)) return false
  return UUID_SUFFIX_PATTERN.test(candidate.slice(prefix.length))
}

function toPromise<T>(call: () => T | Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    try {
      resolve(call())
    } catch (error) {
      reject(error)
    }
  })
}

/**
 * Races one hook call against its phase deadline. The outcome is always one of
 * resolved/rejected/timeout, so no hook rejection or hang can break the
 * machine's single-exit discipline. When the timeout wins, the caller attaches
 * a quarantine handler to the raw attempt so a late resolution can never act.
 */
function raceOutcome<T>(attempt: Promise<T>, limitMs: number, timers: Set<Timer>): Promise<BoundedOutcome<T>> {
  return new Promise<BoundedOutcome<T>>((resolve) => {
    const timer: Timer = setTimeout(() => {
      timers.delete(timer)
      resolve({ kind: 'timeout' })
    }, limitMs)
    timers.add(timer)
    void attempt.then(
      (value: T) => {
        timers.delete(timer)
        clearTimeout(timer)
        resolve({ kind: 'resolved', value })
      },
      () => {
        timers.delete(timer)
        clearTimeout(timer)
        resolve({ kind: 'rejected' })
      },
    )
  })
}

function quarantineLate<T>(attempt: Promise<T>, onResolved: (value: T) => void): void {
  void attempt.then(onResolved, () => undefined)
}

/**
 * Runs the supervised lifecycle exactly once. There is deliberately no entry
 * point, no CLI wiring and no default execution: the caller must invoke this
 * function with its own hooks, and the machine only orchestrates them.
 */
export async function superviseRestaurant019(args: SuperviseArgs): Promise<SupervisorResult> {
  if (!isRecord(args)) return planRejectedResult()
  const snapshot = snapshotPlan(args.plan)
  if (snapshot === null) return planRejectedResult()
  const hooks = args.hooks

  let currentPhase: SupervisionPhase = 'admission'
  let generatedName: string | null = null
  let bound: TargetBinding | null = null
  let adminHandle: AdminConnection | null = null
  let pinnedConnectionId: string | null = null
  let releaseAttempted = false
  let adminLost = false
  let cleanupExecuted = false
  let dropAttempted = false
  let stopping = false
  let unsubscribeLost: (() => void) | undefined
  let finished = false
  const timers = new Set<Timer>()

  let settleOuter!: (result: SupervisorResult) => void
  const outer = new Promise<SupervisorResult>((resolve) => {
    settleOuter = resolve
  })

  const identityFields = () => ({
    runId: snapshot.runId,
    leaseId: snapshot.leaseId,
    revision: snapshot.expectedRevision,
    databaseName: bound === null ? generatedName : bound.databaseName,
    databaseOid: bound === null ? null : bound.databaseOid,
    ownerRole: bound === null ? null : bound.ownerRole,
  })

  const finish = (result: SupervisorResult): void => {
    if (finished) return
    finished = true
    for (const timer of [...timers]) {
      timers.delete(timer)
      clearTimeout(timer)
    }
    const unsubscribe = unsubscribeLost
    unsubscribeLost = undefined
    if (unsubscribe !== undefined) {
      try {
        unsubscribe()
      } catch {
        // Listener cleanup must not mask the terminal result.
      }
    }
    settleOuter(result)
  }

  // Marks the machine as stopping BEFORE any await, so the run loop cannot
  // advance — not even to a valid late grant — while the release is pending.
  const stopWith = async (
    phase: SupervisionPhase,
    disposition: SupervisionDisposition,
    code: SupervisionFailureCode,
  ): Promise<void> => {
    if (finished) return
    stopping = true
    let adminReleased = false
    const handle = adminHandle
    if (handle !== null && !releaseAttempted) {
      releaseAttempted = true
      const release = await raceOutcome(
        toPromise(() => hooks.releaseAdmin(handle)),
        snapshot.timeouts.cleanupMs,
        timers,
      )
      if (release.kind === 'resolved') adminReleased = true
    }
    finish({
      ok: false,
      phase,
      disposition,
      ...identityFields(),
      cleanupExecuted,
      adminReleased,
      failure: { code, message: FAILURE_MESSAGES[code] },
    })
  }

  const evidenceDisposition = (): SupervisionDisposition => (bound === null ? 'none' : 'retained')

  const watchdogDisposition = (): SupervisionDisposition => {
    if (cleanupExecuted) return 'dropped'
    if (currentPhase === 'admission' || currentPhase === 'acquire_admin' || currentPhase === 'verify_admin') {
      return 'none'
    }
    if (currentPhase === 'create' || dropAttempted) return 'ambiguous'
    return 'retained'
  }

  // The onLost listener may never fire (handles without a working signal), so
  // the live connected flag is part of every loss check.
  const handleLost = (): boolean => {
    const handle = adminHandle
    return adminLost || (handle !== null && handle.connected !== true)
  }

  const releaseQuietly = (handle: AdminConnection): void => {
    void toPromise(() => hooks.releaseAdmin(handle)).then(
      () => undefined,
      () => undefined,
    )
  }

  const checkEvidence = async (
    phase: SupervisionPhase,
    rejectionCode: SupervisionFailureCode,
    call: () => Promise<unknown>,
    isValid: (value: unknown) => boolean,
  ): Promise<boolean> => {
    const attempt = toPromise(call)
    const outcome = await raceOutcome(attempt, snapshot.timeouts.verifyMs, timers)
    if (stopping) return false
    if (outcome.kind === 'timeout') {
      quarantineLate(attempt, () => undefined)
      await stopWith(phase, evidenceDisposition(), 'DEADLINE_EXCEEDED')
      return false
    }
    if (handleLost()) {
      await stopWith(phase, evidenceDisposition(), 'ADMIN_CONNECTION_LOST')
      return false
    }
    if (outcome.kind === 'rejected' || !isValid(outcome.value)) {
      await stopWith(phase, evidenceDisposition(), rejectionCode)
      return false
    }
    return true
  }

  const run = async (): Promise<void> => {
    // Round 1 of 4: source, lease and instance before anything is created.
    if (!(await checkEvidence('admission', 'SOURCE_EVIDENCE_REJECTED', () => hooks.observeSource(), (value) => validSourceEvidence(snapshot, value)))) return
    if (!(await checkEvidence('admission', 'LEASE_EVIDENCE_REJECTED', () => hooks.observeLease(), (value) => validLeaseEvidence(snapshot, value)))) return
    if (!(await checkEvidence('admission', 'INSTANCE_EVIDENCE_REJECTED', () => hooks.observeInstance(), (value) => validInstanceEvidence(snapshot, 'start', value)))) return

    currentPhase = 'acquire_admin'
    const acquireAttempt = toPromise(() => hooks.acquireAdmin())
    const acquired = await raceOutcome(acquireAttempt, snapshot.timeouts.acquireMs, timers)
    if (stopping) {
      // The overall watchdog abandoned the run while acquisition was pending:
      // the late handle is still owned by this run — release it once, unused.
      quarantineLate(acquireAttempt, (lateHandle) => releaseQuietly(lateHandle))
      return
    }
    if (acquired.kind === 'timeout') {
      // The phase deadline confirms abandonment; release the late arrival once,
      // whether it settles after this point or already settled.
      quarantineLate(acquireAttempt, (lateHandle) => releaseQuietly(lateHandle))
      await stopWith('acquire_admin', 'none', 'DEADLINE_EXCEEDED')
      return
    }
    if (acquired.kind === 'rejected') {
      await stopWith('acquire_admin', 'none', 'ADMIN_UNAVAILABLE')
      return
    }
    // Normal resolution: the machine adopts the handle here and only the pinned
    // release path may ever release it — no late handler exists on this branch.
    if (!validAdminHandle(acquired.value)) {
      releaseQuietly(acquired.value)
      await stopWith('acquire_admin', 'none', 'ADMIN_UNAVAILABLE')
      return
    }
    const handle = acquired.value
    adminHandle = handle
    try {
      const unsubscribe = handle.onLost(() => {
        adminLost = true
      })
      if (typeof unsubscribe === 'function') unsubscribeLost = unsubscribe
    } catch {
      await stopWith('acquire_admin', 'none', 'ADMIN_UNAVAILABLE')
      return
    }
    if (handleLost()) {
      await stopWith('acquire_admin', 'none', 'ADMIN_CONNECTION_LOST')
      return
    }

    currentPhase = 'verify_admin'
    const inspectAttempt = toPromise(() => hooks.inspectAdmin(handle))
    const inspected = await raceOutcome(inspectAttempt, snapshot.timeouts.verifyMs, timers)
    if (stopping) return
    if (inspected.kind === 'timeout') {
      quarantineLate(inspectAttempt, () => undefined)
      await stopWith('verify_admin', 'none', 'DEADLINE_EXCEEDED')
      return
    }
    if (handleLost()) {
      await stopWith('verify_admin', 'none', 'ADMIN_CONNECTION_LOST')
      return
    }
    if (inspected.kind === 'rejected' || !validAdminObservationEvidence(snapshot, pinnedConnectionId, handle.id, inspected.value)) {
      await stopWith('verify_admin', 'none', 'ADMIN_EVIDENCE_REJECTED')
      return
    }
    pinnedConnectionId = inspected.value.connectionId

    let candidate: string
    try {
      candidate = hooks.generateDatabaseName()
    } catch {
      await stopWith('verify_admin', 'none', 'NAME_EVIDENCE_REJECTED')
      return
    }
    if (stopping) return
    if (!isGeneratedNameValid(snapshot.databaseNamePrefix, candidate)) {
      await stopWith('verify_admin', 'none', 'NAME_EVIDENCE_REJECTED')
      return
    }
    generatedName = candidate

    const absentAttempt = toPromise(() => hooks.checkDatabaseAbsent(handle, candidate))
    const absent = await raceOutcome(absentAttempt, snapshot.timeouts.verifyMs, timers)
    if (stopping) return
    if (absent.kind === 'timeout') {
      quarantineLate(absentAttempt, () => undefined)
      await stopWith('verify_admin', 'none', 'DEADLINE_EXCEEDED')
      return
    }
    if (handleLost()) {
      await stopWith('verify_admin', 'none', 'ADMIN_CONNECTION_LOST')
      return
    }
    if (absent.kind === 'rejected') {
      await stopWith('verify_admin', 'none', 'ADMIN_EVIDENCE_REJECTED')
      return
    }
    if (absent.value !== true) {
      await stopWith('verify_admin', 'none', 'NAME_ALREADY_PRESENT')
      return
    }

    currentPhase = 'create'
    const createAttempt = toPromise(() => hooks.createDatabase(handle, candidate, snapshot.expectedOwnerRole))
    const created = await raceOutcome(createAttempt, snapshot.timeouts.createMs, timers)
    if (stopping) return
    if (created.kind === 'timeout') {
      quarantineLate(createAttempt, () => undefined)
      await stopWith('create', 'ambiguous', 'DEADLINE_EXCEEDED')
      return
    }
    if (created.kind === 'rejected' || handleLost()) {
      await stopWith('create', 'ambiguous', created.kind === 'rejected' ? 'CREATE_UNRESOLVED' : 'ADMIN_CONNECTION_LOST')
      return
    }

    currentPhase = 'capture'
    const captureAttempt = toPromise(() => hooks.captureDatabase(handle, candidate))
    const captured = await raceOutcome(captureAttempt, snapshot.timeouts.verifyMs, timers)
    if (stopping) return
    const evidence: CreatedDatabaseEvidence | null = captured.kind === 'resolved' ? captured.value : null
    if (captured.kind === 'timeout') quarantineLate(captureAttempt, () => undefined)
    if (captured.kind !== 'resolved' || !validCapturedEvidence(snapshot, candidate, evidence)) {
      await stopWith('capture', 'retained', captured.kind === 'timeout' ? 'DEADLINE_EXCEEDED' : 'CAPTURE_EVIDENCE_REJECTED')
      return
    }
    // The binding is a copy of primitives taken from the validated evidence, so
    // later hook-side mutations of the evidence object cannot move the identity.
    const target: TargetBinding = {
      databaseName: evidence.databaseName,
      databaseOid: evidence.databaseOid,
      ownerRole: evidence.ownerRole,
    }
    bound = target
    if (handleLost()) {
      await stopWith('capture', 'retained', 'ADMIN_CONNECTION_LOST')
      return
    }

    const verifyRound = async (phase: SupervisionPhase, requireTarget: boolean): Promise<boolean> => {
      if (!(await checkEvidence(phase, 'SOURCE_EVIDENCE_REJECTED', () => hooks.observeSource(), (value) => validSourceEvidence(snapshot, value)))) return false
      if (!(await checkEvidence(phase, 'LEASE_EVIDENCE_REJECTED', () => hooks.observeLease(), (value) => validLeaseEvidence(snapshot, value)))) return false
      if (!(await checkEvidence(phase, 'INSTANCE_EVIDENCE_REJECTED', () => hooks.observeInstance(), (value) => validInstanceEvidence(snapshot, 'stop', value)))) return false
      if (!(await checkEvidence(phase, 'ADMIN_EVIDENCE_REJECTED', () => hooks.inspectAdmin(handle), (value) => validAdminObservationEvidence(snapshot, pinnedConnectionId, handle.id, value)))) return false
      if (requireTarget && !(await checkEvidence(phase, 'TARGET_EVIDENCE_REJECTED', () => hooks.inspectTarget(handle, target.databaseName), (value) => validTargetEvidence(target, value)))) return false
      return true
    }

    // Round 2 of 4: source, lease, instance, admin and target before handoff.
    currentPhase = 'pre_handoff'
    if (!(await verifyRound('pre_handoff', true))) return

    const manifest: LeaseManifest = {
      clusterId: snapshot.expectedClusterId,
      processId: snapshot.expectedProcessId,
      processStartedAt: snapshot.expectedProcessStartedAt,
      serverVersion: snapshot.expectedServerVersion,
      localPort: snapshot.expectedLocalPort,
      localPortOwnerPid: snapshot.expectedLocalPortOwnerPid,
      databaseName: target.databaseName,
      databaseOid: target.databaseOid,
      ownerRole: target.ownerRole,
      effectiveRole: snapshot.expectedWorkerRole,
      runId: snapshot.runId,
      leaseId: snapshot.leaseId,
    }
    // The manifest is the only object this module freezes: it carries the run
    // identity and the worker role, never an admin connection or authority.
    Object.freeze(manifest)

    currentPhase = 'worker'
    const workerAttempt = toPromise(() => hooks.runWorker(manifest))
    const worked = await raceOutcome(workerAttempt, snapshot.timeouts.workerMs, timers)
    if (stopping) return
    if (worked.kind === 'timeout') {
      quarantineLate(workerAttempt, () => undefined)
      await stopWith('worker', 'retained', 'DEADLINE_EXCEEDED')
      return
    }
    if (worked.kind === 'rejected' || handleLost()) {
      await stopWith('worker', 'retained', worked.kind === 'rejected' ? 'WORKER_FAILED' : 'ADMIN_CONNECTION_LOST')
      return
    }

    currentPhase = 'drain'
    const drainAttempt = toPromise(() => hooks.drain())
    const drained = await raceOutcome(drainAttempt, snapshot.timeouts.drainMs, timers)
    if (stopping) return
    if (drained.kind === 'timeout') {
      quarantineLate(drainAttempt, () => undefined)
      await stopWith('drain', 'retained', 'DEADLINE_EXCEEDED')
      return
    }
    if (handleLost()) {
      await stopWith('drain', 'retained', 'ADMIN_CONNECTION_LOST')
      return
    }
    if (drained.kind === 'rejected' || !validDrainEvidence(drained.value)) {
      await stopWith('drain', 'retained', 'DRAIN_EVIDENCE_REJECTED')
      return
    }

    // Round 3 of 4: full identity re-check after a clean drain, before the
    // cleanup grant is even requested.
    currentPhase = 'recheck_cleanup'
    if (!(await verifyRound('recheck_cleanup', true))) return

    currentPhase = 'cleanup'
    const grantTarget: CleanupTarget = {
      runId: snapshot.runId,
      leaseId: snapshot.leaseId,
      clusterId: snapshot.expectedClusterId,
      databaseName: target.databaseName,
      databaseOid: target.databaseOid,
      ownerRole: target.ownerRole,
    }
    const grantAttempt = toPromise(() => hooks.requestCleanupGrant(grantTarget))
    const granted = await raceOutcome(grantAttempt, snapshot.timeouts.cleanupMs, timers)
    if (stopping) return
    const grantedValue: CleanupGrant | null | undefined = granted.kind === 'resolved' ? granted.value : undefined
    if (granted.kind === 'timeout') {
      quarantineLate(grantAttempt, () => undefined)
      await stopWith('cleanup', 'retained', 'DEADLINE_EXCEEDED')
      return
    }
    if (handleLost()) {
      await stopWith('cleanup', 'retained', 'ADMIN_CONNECTION_LOST')
      return
    }
    if (granted.kind === 'rejected' || !validGrantEvidence(snapshot, target, grantedValue)) {
      await stopWith('cleanup', 'retained', 'GRANT_EVIDENCE_REJECTED')
      return
    }
    const grant: CleanupGrant = grantedValue
    // Approved grant is frozen as primitives; after the final recheck the live
    // grant must still match it field by field or the drop is refused.
    const grantSnapshot: GrantSnapshot = Object.freeze({
      grantId: grant.grantId,
      runId: grant.runId,
      leaseId: grant.leaseId,
      clusterId: grant.clusterId,
      databaseName: grant.databaseName,
      databaseOid: grant.databaseOid,
      ownerRole: grant.ownerRole,
      scope: grant.scope,
      authorized: grant.authorized,
      used: grant.used,
    })

    // Round 4 of 4: after the async grant, immediately before the simulated
    // removal. Any drift here reports recheck_cleanup and keeps the database.
    currentPhase = 'recheck_cleanup'
    if (!(await verifyRound('recheck_cleanup', true))) return
    if (!grantMatchesApprovedSnapshot(grantSnapshot, grant)) {
      await stopWith('cleanup', 'retained', 'GRANT_EVIDENCE_REJECTED')
      return
    }

    currentPhase = 'cleanup'
    dropAttempted = true
    const dropAttempt = toPromise(() =>
      hooks.dropDatabase(
        handle,
        { databaseName: target.databaseName, databaseOid: target.databaseOid, ownerRole: target.ownerRole },
        grantSnapshot.grantId,
      ))
    const dropped = await raceOutcome(dropAttempt, snapshot.timeouts.cleanupMs, timers)
    if (stopping) return
    if (dropped.kind === 'timeout') {
      quarantineLate(dropAttempt, () => undefined)
      await stopWith('cleanup', 'ambiguous', 'DEADLINE_EXCEEDED')
      return
    }
    if (dropped.kind === 'rejected' || handleLost()) {
      await stopWith('cleanup', 'ambiguous', dropped.kind === 'rejected' ? 'DROP_UNRESOLVED' : 'ADMIN_CONNECTION_LOST')
      return
    }
    cleanupExecuted = true

    currentPhase = 'release_admin'
    releaseAttempted = true
    const releaseAttempt = toPromise(() => hooks.releaseAdmin(handle))
    const released = await raceOutcome(releaseAttempt, snapshot.timeouts.cleanupMs, timers)
    if (stopping) return
    if (released.kind === 'timeout') {
      quarantineLate(releaseAttempt, () => undefined)
      await stopWith('release_admin', 'dropped', 'DEADLINE_EXCEEDED')
      return
    }
    if (released.kind === 'rejected') {
      await stopWith('release_admin', 'dropped', 'RELEASE_FAILED')
      return
    }
    finish({
      ok: true,
      phase: 'complete',
      disposition: 'dropped',
      ...identityFields(),
      cleanupExecuted: true,
      adminReleased: true,
    })
  }

  const watchdog: Timer = setTimeout(() => {
    timers.delete(watchdog)
    // Overall deadline breach reports the phase in flight; the late resolution
    // of the pending step is quarantined by the stopping guard above.
    void stopWith(currentPhase, watchdogDisposition(), 'DEADLINE_EXCEEDED')
  }, snapshot.timeouts.overallMs)
  timers.add(watchdog)

  // Every hook call is normalized through toPromise/raceOutcome, so run() has
  // no rejection path; the watchdog above settles the outer promise if the
  // machine stalls inside a step.
  void run()

  return outer
}

function planRejectedResult(): SupervisorResult {
  return {
    ok: false,
    phase: 'admission',
    disposition: 'none',
    runId: '',
    leaseId: '',
    revision: '',
    databaseName: null,
    databaseOid: null,
    ownerRole: null,
    cleanupExecuted: false,
    adminReleased: false,
    failure: { code: 'PLAN_REJECTED', message: FAILURE_MESSAGES.PLAN_REJECTED },
  }
}
