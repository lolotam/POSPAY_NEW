/**
 * Runnable CLI adapter for the PG 18 supervised restaurant race suites
 * (034 T007, Slice 8). The adapter loads a signed JSON run plan, resolves the
 * supervised driver hooks against a local loopback PG 18 instance, runs the
 * synthetic supervisor state machine exactly once, and prints a sanitized JSON
 * summary to stdout.
 *
 * SECURITY POSTURE
 *
 * - Live execution remains gated by the signed operations review runbook
 *   (034 T008) and owner decision OD-2 authorization: the CLI refuses to run
 *   without a non-empty OD-2 authorization reference and a non-empty signed
 *   operations review reference.
 * - Raw PostgreSQL URLs and credential-bearing environment keys are rejected
 *   everywhere (arguments, environment, plan file, evidence files). Caught
 *   exception text is never echoed; every failure leaves through a fixed
 *   sanitized message.
 * - The worker environment is allow-listed and sanitized; the worker never
 *   sees admin credentials because none exist in this adapter (the local
 *   driver relies on loopback trust auth, or a caller-supplied client factory).
 * - Worker stdout/stderr are discarded on purpose so the JSON summary stays
 *   the only console output; diagnostics belong to the T008 runbook.
 *
 * EVIDENCE FILE CONVENTIONS (T008 runbook contract)
 *
 * With `--plan <path>.json`, sibling JSON files carry the lease, instance and
 * cleanup-grant evidence: `<stem>.lease.json`, `<stem>.instance.json` and
 * `<stem>.grant.json`. The source observation hashes the suite file (sha256
 * hex) and reads the working-tree revision via `git rev-parse HEAD`.
 *
 * This module has no import-time side effects other than the mandated direct
 * CLI entry guard at the bottom of the file.
 */

import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import * as path from 'node:path'
import { Client, type ClientConfig } from 'pg'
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
  type SupervisionDisposition,
  type SupervisionFailureCode,
  type SupervisorHooks,
  type SupervisorPlan,
  type SupervisorResult,
  type TargetDatabaseObservation,
} from './restaurant-019-supervisor'
import type { LeaseManifest } from '../../src/lib/db/test-support/restaurant-019-verified-pool'
import {
  assertNoRawUrlEnv,
  containsRawPostgresUrl,
  isAllowedPg18Suite,
  isForbiddenRawUrlEnvKey,
  parseLeaseExpiryMs,
  REQUIRED_PG18_DATABASE_PREFIX,
  SUPERVISED_ENV_KEYS,
  SupervisedRuntimeError,
  validateLeaseManifest,
} from '../../src/lib/db/test-support/restaurant-pg18-supervised-runtime'

const MAX_TIMER_MS = 2147483647
const WORKER_CANCEL_ESCALATE_MS = 5000

export type CliFailureCode =
  | 'CLI_ARGS_REJECTED'
  | 'RAW_URL_REJECTED'
  | 'UNLISTED_SUITE_REJECTED'
  | 'PLAN_FILE_REJECTED'
  | 'LEASE_EXPIRED'
  | 'RUN_CANCELLED'
  | 'OD2_AUTHORIZATION_REQUIRED'
  | 'OPS_REVIEW_REQUIRED'

const CLI_FAILURE_MESSAGES: Record<CliFailureCode, string> = {
  CLI_ARGS_REJECTED: 'The command line arguments were rejected before admission.',
  RAW_URL_REJECTED: 'A raw PostgreSQL connection URL or credential-bearing environment key was rejected before admission.',
  UNLISTED_SUITE_REJECTED: 'The requested suite is not on the supervised allow-list.',
  PLAN_FILE_REJECTED: 'The run plan file was rejected before admission.',
  LEASE_EXPIRED: 'The lease had already expired before admission; nothing was run.',
  RUN_CANCELLED: 'The run was cancelled before admission.',
  OD2_AUTHORIZATION_REQUIRED: 'The run was refused because the OD-2 owner authorization reference is missing.',
  OPS_REVIEW_REQUIRED: 'The run was refused because the signed operations review reference is missing.',
}

const FORBIDDEN_CLI_FLAGS: readonly string[] = Object.freeze([
  'url',
  'database-url',
  'connection-string',
  'pg-url',
  'dsn',
  'password',
])

const KNOWN_CLI_FLAGS: readonly string[] = Object.freeze([
  'plan',
  'suite',
  'tz',
  'od2-authorization-id',
  'ops-review-ref',
])

const SAFE_OS_ENV_KEYS: readonly string[] = Object.freeze([
  'PATH',
  'Path',
  'PATHEXT',
  'SystemRoot',
  'WINDIR',
  'COMSPEC',
  'TEMP',
  'TMP',
  'TMPDIR',
  'HOME',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'NODE_ENV',
  'NODE_OPTIONS',
  'FORCE_COLOR',
  'NO_COLOR',
  'LANG',
  'LC_ALL',
])

const SAFE_DATABASE_NAME_PATTERN = new RegExp(`^${REQUIRED_PG18_DATABASE_PREFIX}[0-9a-f]{32}$`)
const SAFE_GENERIC_NAME_PATTERN = /^[a-z_][a-z0-9_]{0,62}$/

const SUMMARY_CLEAN = 'Supervised run completed cleanly; no disposable database was retained.'
const SUMMARY_REFUSED = 'The supervised run was refused before any disposable database was created.'
const SUMMARY_RETAINED = 'The supervised run retained the disposable database for manual operations review.'
const SUMMARY_AMBIGUOUS = 'The supervised run ended with an ambiguous cleanup outcome; verify the disposable database manually.'
const SUMMARY_QUARANTINED = 'The disposable database was not fully cleaned and is quarantined for manual operations review.'
const SUMMARY_INIT_FAILED = 'The supervised driver could not start; runtime state is unknown and the outcome is treated as ambiguous.'

export interface ParsedCliArgs {
  readonly planPath: string
  readonly suite: string
  readonly tz: 'UTC' | 'Asia/Kuwait'
  readonly od2AuthorizationId?: string
  readonly opsReviewRef?: string
}

export type ParseCliArgsResult =
  | { readonly ok: true; readonly value: ParsedCliArgs }
  | { readonly ok: false; readonly code: CliFailureCode; readonly message: string }

/**
 * Strict argument parser. Raw URLs (any token) and credential-bearing flags
 * (both `--flag value` and `--flag=value` forms) are rejected first; then
 * unknown flags, positional tokens, missing or empty values, duplicate flags
 * and an invalid `--tz` are rejected; finally the suite must be on the exact
 * supervised allow-list. All failure messages are fixed and sanitized.
 */
export function parseCliArgs(argv: readonly string[]): ParseCliArgsResult {
  const reject = (code: CliFailureCode): ParseCliArgsResult => ({
    ok: false,
    code,
    message: CLI_FAILURE_MESSAGES[code],
  })
  for (const token of argv) {
    if (containsRawPostgresUrl(token)) return reject('RAW_URL_REJECTED')
  }
  const seen = new Map<string, string>()
  let index = 0
  while (index < argv.length) {
    const token: string | undefined = argv[index]
    index += 1
    if (token === undefined || !token.startsWith('--')) return reject('CLI_ARGS_REJECTED')
    const separator = token.indexOf('=')
    const name = (separator === -1 ? token.slice(2) : token.slice(2, separator)).toLowerCase()
    const inlineValue = separator === -1 ? undefined : token.slice(separator + 1)
    if (FORBIDDEN_CLI_FLAGS.includes(name)) return reject('RAW_URL_REJECTED')
    if (!KNOWN_CLI_FLAGS.includes(name)) return reject('CLI_ARGS_REJECTED')
    if (seen.has(name)) return reject('CLI_ARGS_REJECTED')
    let value: string
    if (inlineValue !== undefined) {
      value = inlineValue
    } else {
      const next: string | undefined = argv[index]
      if (next === undefined || next.startsWith('--')) return reject('CLI_ARGS_REJECTED')
      index += 1
      value = next
    }
    if (value.trim().length === 0) return reject('CLI_ARGS_REJECTED')
    seen.set(name, value)
  }
  const planPath = seen.get('plan')
  if (planPath === undefined) return reject('CLI_ARGS_REJECTED')
  const suite = seen.get('suite')
  if (suite === undefined) return reject('CLI_ARGS_REJECTED')
  const tzRaw = seen.get('tz') ?? 'UTC'
  if (tzRaw !== 'UTC' && tzRaw !== 'Asia/Kuwait') return reject('CLI_ARGS_REJECTED')
  if (!isAllowedPg18Suite(suite)) return reject('UNLISTED_SUITE_REJECTED')
  const od2AuthorizationId = seen.get('od2-authorization-id')
  const opsReviewRef = seen.get('ops-review-ref')
  return {
    ok: true,
    value: {
      planPath,
      suite,
      tz: tzRaw,
      ...(od2AuthorizationId !== undefined ? { od2AuthorizationId } : {}),
      ...(opsReviewRef !== undefined ? { opsReviewRef } : {}),
    },
  }
}

/**
 * Builds the allow-listed, sanitized worker environment. Safe OS runtime keys
 * are copied (dropping any value that embeds a raw PostgreSQL URL and any key
 * on the forbidden connection-key list), and the five supervision keys plus
 * `TZ` are set from validated inputs.
 */
export function buildSupervisedWorkerEnv(params: {
  baseEnv: Record<string, string | undefined>
  suite: string
  lease: LeaseManifest
  leaseExpiresAt: string
  tz: 'UTC' | 'Asia/Kuwait'
}): Record<string, string> {
  if (!isAllowedPg18Suite(params.suite)) {
    throw new SupervisedRuntimeError('UNLISTED_SUITE_REJECTED')
  }
  const lease = validateLeaseManifest(params.lease)
  const expiresAtMs = parseLeaseExpiryMs(params.leaseExpiresAt)
  if (expiresAtMs <= 0) {
    throw new SupervisedRuntimeError('SUPERVISED_LEASE_INVALID')
  }
  const workerEnv: Record<string, string> = {}
  for (const key of SAFE_OS_ENV_KEYS) {
    if (isForbiddenRawUrlEnvKey(key)) continue
    const value = params.baseEnv[key]
    if (typeof value !== 'string' || containsRawPostgresUrl(value)) continue
    workerEnv[key] = value
  }
  workerEnv[SUPERVISED_ENV_KEYS.SUPERVISED] = '1'
  workerEnv[SUPERVISED_ENV_KEYS.DISABLE_SUITE_DB_ADMIN] = '1'
  workerEnv[SUPERVISED_ENV_KEYS.SUITE] = params.suite
  workerEnv[SUPERVISED_ENV_KEYS.LEASE_MANIFEST] = JSON.stringify(lease)
  workerEnv[SUPERVISED_ENV_KEYS.LEASE_EXPIRES_AT] = params.leaseExpiresAt
  workerEnv.TZ = params.tz
  return workerEnv
}

/**
 * Validates a PostgreSQL identifier that will be interpolated into DDL. The
 * `database` kind only accepts the supervised disposable namespace; the `role`
 * kind accepts generic lowercase role and database names. Throws a sanitized
 * error on mismatch.
 */
export function validateSafePgIdentifier(value: string, kind: 'database' | 'role'): string {
  const matches = kind === 'database' ? SAFE_DATABASE_NAME_PATTERN.test(value) : SAFE_GENERIC_NAME_PATTERN.test(value)
  if (!matches) {
    throw new Error(`Unsafe PostgreSQL identifier rejected (kind: ${kind}).`)
  }
  return value
}

export function isLoopbackHost(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1'
}

export interface Pg18PlanDocument {
  readonly plan: SupervisorPlan
  readonly leaseExpiresAt: string
  readonly od2AuthorizationId?: string
  readonly opsReviewRef?: string
}

export interface QuarantineRecord {
  readonly quarantined: boolean
  readonly reasonCode: CliFailureCode | SupervisionFailureCode | null
  readonly disposition: SupervisionDisposition
  readonly databaseName: string | null
  readonly databaseOid: number | null
  readonly ownerRole: string | null
  readonly summary: string
}

export interface Pg18CliResult {
  readonly exitCode: number
  readonly ok: boolean
  readonly suite: string | null
  readonly result: SupervisorResult | null
  readonly quarantine: QuarantineRecord
  readonly cancelled: boolean
  readonly expired: boolean
  readonly admissionStopped: boolean
  readonly workerCancelled: boolean
  readonly drainCompleted: boolean
  readonly failure?: {
    readonly code: CliFailureCode | SupervisionFailureCode
    readonly message: string
  }
}

export interface Pg18CliDependencies {
  loadPlan(planPath: string): Promise<Pg18PlanDocument>
  createHooks(context: {
    parsed: ParsedCliArgs
    planDoc: Pg18PlanDocument
    workerEnv: (lease: LeaseManifest) => Record<string, string>
    signal: AbortSignal
    stopAdmission: () => void
    onWorkerCancel: () => void
  }): SupervisorHooks
  cancelWorker?: () => Promise<void> | void
  stopAdmission?: () => void
  requireLiveAuthorization?: boolean
}

export interface PgDriverClient {
  connect(): Promise<void>
  query<R extends Record<string, unknown>>(sql: string, values?: readonly unknown[]): Promise<{ rows: R[] }>
  end(): Promise<void>
  on(event: 'error' | 'end', listener: () => void): unknown
  removeListener(event: 'error' | 'end', listener: () => void): unknown
}

export interface LocalPg18DriverOptions {
  readonly plan: SupervisorPlan
  readonly host: string
  readonly port: number
  readonly adminDatabase: string
  readonly adminUser: string
  readonly workerUser: string
  readonly leaseExpiresAt: string
  readonly suite: string
  readonly tz: 'UTC' | 'Asia/Kuwait'
  readonly baseEnv: Record<string, string | undefined>
  readonly createClient?: (config: ClientConfig) => PgDriverClient
  readonly observeSource: () => Promise<SourceObservation>
  readonly observeLease: () => Promise<LeaseObservation>
  readonly observeInstance: () => Promise<InstanceObservation>
  readonly requestCleanupGrant: (target: CleanupTarget) => Promise<CleanupGrant | null | undefined>
  readonly runWorker: (lease: LeaseManifest, workerEnv: Record<string, string>, signal: AbortSignal) => Promise<void>
  readonly drainWorker?: () => Promise<DrainObservation>
  readonly signal?: AbortSignal
}

/**
 * Builds the supervised supervisor hooks for a local loopback PG 18 instance.
 * Validation happens when this function is invoked — never at import time —
 * and the `pg` client is only constructed inside `acquireAdmin`.
 *
 * Identity fields the supervisor pins from the plan (clusterId, processId,
 * processStartedAt, localPort, localPortOwnerPid) are carried through the
 * signed plan; the session-verifiable fields are observed live over SQL
 * (pg_backend_pid, current_database, pg_database.oid, current_user,
 * SHOW server_version, pg_stat_activity). The admin connection itself is
 * opened with no credentials: loopback trust auth, or the caller's
 * `createClient` factory.
 *
 * `grantedPrivileges` reports the six canonical labels CONNECT, CREATE, TEMP,
 * SUPERUSER, CREATEROLE and CREATEDB, observed via has_database_privilege and
 * pg_roles; the run plan's `requiredPrivileges` must use those labels.
 */
export function createLocalPg18DriverHooks(options: LocalPg18DriverOptions): SupervisorHooks {
  if (!isLoopbackHost(options.host)) {
    throw new Error('The supervised driver refuses non-loopback administration hosts.')
  }
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) {
    throw new Error('The supervised driver refuses an invalid administration port.')
  }
  // The admin database is a plain database name (e.g. `postgres`), so it uses
  // the generic identifier pattern rather than the disposable-namespace one.
  validateSafePgIdentifier(options.adminDatabase, 'role')
  validateSafePgIdentifier(options.adminUser, 'role')
  validateSafePgIdentifier(options.workerUser, 'role')
  validateSafePgIdentifier(options.plan.expectedOwnerRole, 'role')
  if (!isAllowedPg18Suite(options.suite)) {
    throw new Error('The supervised driver refuses a suite that is not on the allow-list.')
  }

  const defaultCreateClient = (config: ClientConfig): PgDriverClient => {
    const client = new Client(config)
    return {
      connect: () => client.connect(),
      query: async <R extends Record<string, unknown>>(sql: string, values?: readonly unknown[]) => {
        const result = await client.query<R>(sql, values === undefined ? undefined : [...values])
        return { rows: result.rows }
      },
      end: () => client.end(),
      on: (event, listener) => {
        if (event === 'error') return client.on('error', listener)
        return client.on('end', listener)
      },
      removeListener: (event, listener) => {
        if (event === 'error') return client.removeListener('error', listener)
        return client.removeListener('end', listener)
      },
    }
  }

  let adminClient: PgDriverClient | null = null
  let adminHandleId: string | null = null
  let adminObservationConnectionId: string | null = null
  let adminBackendPid: number | null = null
  let adminConnectionLive = false
  let boundDatabase: Readonly<CreatedDatabaseEvidence> | null = null
  const issuedGrants = new Map<string, CleanupGrant>()
  const usedGrantIds = new Set<string>()

  const assertPinnedAdmin = (admin: AdminConnection): void => {
    if (adminClient === null || adminHandleId === null || admin.id !== adminHandleId) {
      throw new Error('The pinned administration handle is unavailable or not the one acquired for this run.')
    }
  }

  const adminQuery = async <R extends Record<string, unknown>>(sql: string, values?: readonly unknown[]): Promise<R[]> => {
    const client = adminClient
    if (client === null) {
      throw new Error('The pinned administration connection is not available for this supervised run.')
    }
    const result = await client.query<R>(sql, values)
    return result.rows
  }

  type CleanupGrantTargetShape = Pick<CleanupTarget, 'databaseName' | 'databaseOid' | 'ownerRole'>

  /**
   * Full binding check for a cleanup grant: the grant must carry a non-empty
   * id, be authorized and unused, be scoped to the drop action, bind to this
   * run/lease/cluster, and bind field-by-field to the requested target — which
   * itself must be the disposable database this driver captured at creation
   * time. Used both when a grant is stored and again immediately before the
   * drop, so a stale, replayed or re-targeted grant is always refused.
   */
  const isValidDriverCleanupGrant = (grant: CleanupGrant, target: CleanupGrantTargetShape): boolean =>
    typeof grant.grantId === 'string' &&
    grant.grantId.trim().length > 0 &&
    grant.scope === 'drop_created_database' &&
    grant.authorized === true &&
    grant.used !== true &&
    grant.runId === options.plan.runId &&
    grant.leaseId === options.plan.leaseId &&
    grant.clusterId === options.plan.expectedClusterId &&
    grant.databaseName === target.databaseName &&
    grant.databaseOid === target.databaseOid &&
    grant.ownerRole === target.ownerRole &&
    boundDatabase !== null &&
    target.databaseName === boundDatabase.databaseName &&
    target.databaseOid === boundDatabase.databaseOid &&
    target.ownerRole === boundDatabase.ownerRole

  const hooks: SupervisorHooks = {
    observeSource: () => options.observeSource(),
    observeLease: () => options.observeLease(),
    observeInstance: () => options.observeInstance(),

    acquireAdmin: async (): Promise<AdminConnection> => {
      const config: ClientConfig = {
        host: options.host,
        port: options.port,
        database: options.adminDatabase,
        user: options.adminUser,
      }
      const client = (options.createClient ?? defaultCreateClient)(config)
      await client.connect()
      adminConnectionLive = true
      const markDriverLost = (): void => {
        adminConnectionLive = false
      }
      client.on('error', markDriverLost)
      client.on('end', markDriverLost)
      adminClient = client
      adminHandleId = randomUUID()
      adminObservationConnectionId = randomUUID()
      const handleId = adminHandleId
      const connection: AdminConnection = {
        id: handleId,
        get connected(): boolean {
          return adminConnectionLive
        },
        onLost(listener: () => void): () => void {
          // The supervisor's own loss flag is driven by the live driver events;
          // the unsubscribe detaches only the caller's listeners.
          client.on('error', listener)
          client.on('end', listener)
          return () => {
            client.removeListener('error', listener)
            client.removeListener('end', listener)
          }
        },
      }
      return connection
    },

    inspectAdmin: async (admin: AdminConnection): Promise<AdminObservation> => {
      assertPinnedAdmin(admin)
      const pidRows = await adminQuery<{ pid: number }>('SELECT pg_backend_pid() AS pid')
      const backendPid: number | undefined = pidRows[0]?.pid
      if (typeof backendPid !== 'number' || !Number.isInteger(backendPid) || backendPid <= 0) {
        throw new Error('The administration backend identity could not be observed.')
      }
      if (adminBackendPid !== null && adminBackendPid !== backendPid) {
        // A silent backend reconnect would invalidate every identity pinned
        // earlier in the run; refuse instead of continuing on a new session.
        throw new Error('The pinned administration backend identity changed during the supervised run.')
      }
      adminBackendPid = backendPid
      const presence = await adminQuery<{ present: number }>(
        'SELECT count(*)::int AS present FROM pg_stat_activity WHERE pid = $1',
        [backendPid],
      )
      const presentCount: number | undefined = presence[0]?.present
      if (!Number.isInteger(presentCount) || presentCount !== 1) {
        throw new Error('The pinned administration backend is not present in the live session registry.')
      }
      const identity = await adminQuery<{ name: string; oid: number }>(
        'SELECT current_database() AS name, (SELECT oid FROM pg_database WHERE datname = current_database()) AS oid',
      )
      const identityRow: { name: string; oid: number } | undefined = identity[0]
      if (
        identityRow === undefined ||
        typeof identityRow.name !== 'string' ||
        identityRow.name.length === 0 ||
        typeof identityRow.oid !== 'number' ||
        !Number.isInteger(identityRow.oid) ||
        identityRow.oid <= 0
      ) {
        throw new Error('The administration database identity could not be observed.')
      }
      const roleRows = await adminQuery<{ role: string }>('SELECT current_user AS role')
      const effectiveRole: string | undefined = roleRows[0]?.role
      if (typeof effectiveRole !== 'string' || effectiveRole.length === 0) {
        throw new Error('The administration effective role could not be observed.')
      }
      const versionRows = await adminQuery<{ server_version: string }>('SHOW server_version')
      const serverVersion: string | undefined = versionRows[0]?.server_version
      if (typeof serverVersion !== 'string' || serverVersion.length === 0) {
        throw new Error('The server version could not be observed.')
      }
      const privilegeRows = await adminQuery<{
        p_connect: boolean
        p_create: boolean
        p_temp: boolean
        rolsuper: boolean
        rolcreaterole: boolean
        rolcreatedb: boolean
      }>(
        "SELECT has_database_privilege(current_user, current_database(), 'CONNECT') AS p_connect, "
          + "has_database_privilege(current_user, current_database(), 'CREATE') AS p_create, "
          + "has_database_privilege(current_user, current_database(), 'TEMP') AS p_temp, "
          + 'rolsuper, rolcreaterole, rolcreatedb '
          + 'FROM pg_roles WHERE rolname = current_user',
      )
      const privileges: {
        p_connect: boolean
        p_create: boolean
        p_temp: boolean
        rolsuper: boolean
        rolcreaterole: boolean
        rolcreatedb: boolean
      } | undefined = privilegeRows[0]
      if (privileges === undefined) {
        throw new Error('The administration privileges could not be observed.')
      }
      const grantedPrivileges: string[] = []
      if (privileges.p_connect === true) grantedPrivileges.push('CONNECT')
      if (privileges.p_create === true) grantedPrivileges.push('CREATE')
      if (privileges.p_temp === true) grantedPrivileges.push('TEMP')
      if (privileges.rolsuper === true) grantedPrivileges.push('SUPERUSER')
      if (privileges.rolcreaterole === true) grantedPrivileges.push('CREATEROLE')
      if (privileges.rolcreatedb === true) grantedPrivileges.push('CREATEDB')
      return {
        connectionId: `${adminObservationConnectionId ?? ''}:${backendPid}`,
        clusterId: options.plan.expectedClusterId,
        serverVersion,
        databaseName: identityRow.name,
        databaseOid: identityRow.oid,
        effectiveRole,
        grantedPrivileges,
        processId: options.plan.expectedProcessId,
        processStartedAt: options.plan.expectedProcessStartedAt,
        localPort: options.plan.expectedLocalPort,
        localPortOwnerPid: options.plan.expectedLocalPortOwnerPid,
      }
    },

    generateDatabaseName: (): string => `${REQUIRED_PG18_DATABASE_PREFIX}${randomUUID().replace(/-/g, '')}`,

    checkDatabaseAbsent: async (admin: AdminConnection, databaseName: string): Promise<boolean> => {
      assertPinnedAdmin(admin)
      const safeName = validateSafePgIdentifier(databaseName, 'database')
      const rows = await adminQuery<{ present: number }>(
        'SELECT count(*)::int AS present FROM pg_database WHERE datname = $1',
        [safeName],
      )
      const present: number | undefined = rows[0]?.present
      if (typeof present !== 'number' || !Number.isInteger(present) || present < 0) {
        throw new Error('The database-absence count could not be observed for this supervised run.')
      }
      return present === 0
    },

    createDatabase: async (admin: AdminConnection, databaseName: string, ownerRole: string): Promise<void> => {
      assertPinnedAdmin(admin)
      const safeName = validateSafePgIdentifier(databaseName, 'database')
      const safeOwner = validateSafePgIdentifier(ownerRole, 'role')
      await adminQuery(`CREATE DATABASE "${safeName}" OWNER "${safeOwner}" TEMPLATE template0`)
    },

    captureDatabase: async (admin: AdminConnection, databaseName: string): Promise<CreatedDatabaseEvidence> => {
      assertPinnedAdmin(admin)
      const safeName = validateSafePgIdentifier(databaseName, 'database')
      const rows = await adminQuery<{ oid: number; owner: string }>(
        'SELECT oid, pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname = $1',
        [safeName],
      )
      const row: { oid: number; owner: string } | undefined = rows[0]
      if (
        row === undefined ||
        typeof row.oid !== 'number' ||
        !Number.isInteger(row.oid) ||
        row.oid <= 0 ||
        typeof row.owner !== 'string' ||
        row.owner.length === 0
      ) {
        throw new Error('The created disposable database evidence could not be captured.')
      }
      const evidence: Readonly<CreatedDatabaseEvidence> = Object.freeze({
        databaseName: safeName,
        databaseOid: row.oid,
        ownerRole: row.owner,
      })
      boundDatabase = evidence
      return evidence
    },

    inspectTarget: async (admin: AdminConnection, databaseName: string): Promise<TargetDatabaseObservation> => {
      assertPinnedAdmin(admin)
      const safeName = validateSafePgIdentifier(databaseName, 'database')
      const metaRows = await adminQuery<{ oid: number; owner: string }>(
        'SELECT oid, pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname = $1',
        [safeName],
      )
      const meta: { oid: number; owner: string } | undefined = metaRows[0]
      if (
        meta === undefined ||
        typeof meta.oid !== 'number' ||
        !Number.isInteger(meta.oid) ||
        meta.oid <= 0 ||
        typeof meta.owner !== 'string' ||
        meta.owner.length === 0
      ) {
        throw new Error('The disposable database target could not be observed.')
      }
      const backendPid = adminBackendPid
      if (backendPid === null || backendPid <= 0) {
        throw new Error('The pinned administration backend identity is not available for the client count.')
      }
      const clientRows = await adminQuery<{ active: number }>(
        'SELECT count(*)::int AS active FROM pg_stat_activity WHERE datname = $1 AND pid <> $2',
        [safeName, backendPid],
      )
      const active: number | undefined = clientRows[0]?.active
      if (typeof active !== 'number' || !Number.isInteger(active) || active < 0) {
        throw new Error('The unexpected-client count could not be observed.')
      }
      return {
        databaseName: safeName,
        databaseOid: meta.oid,
        ownerRole: meta.owner,
        unexpectedClientCount: active,
      }
    },

    runWorker: async (lease: LeaseManifest): Promise<void> => {
      if (lease.effectiveRole !== options.workerUser) {
        throw new Error('The lease worker role does not match the configured supervised worker role.')
      }
      const workerEnv = buildSupervisedWorkerEnv({
        baseEnv: options.baseEnv,
        suite: options.suite,
        lease,
        leaseExpiresAt: options.leaseExpiresAt,
        tz: options.tz,
      })
      const signal = options.signal ?? new AbortController().signal
      await options.runWorker(lease, workerEnv, signal)
    },

    drain: async (): Promise<DrainObservation> => {
      if (options.drainWorker !== undefined) {
        return await options.drainWorker()
      }
      const boundDatabaseName = boundDatabase?.databaseName ?? null
      if (boundDatabaseName === null) {
        return { acknowledged: false, activeClients: 1 }
      }
      const safeName = validateSafePgIdentifier(boundDatabaseName, 'database')
      const backendPid = adminBackendPid
      if (backendPid === null || backendPid <= 0) {
        return { acknowledged: false, activeClients: 1 }
      }
      const rows = await adminQuery<{ active: number }>(
        'SELECT count(*)::int AS active FROM pg_stat_activity WHERE datname = $1 AND pid <> $2',
        [safeName, backendPid],
      )
      const active: number | undefined = rows[0]?.active
      if (typeof active !== 'number' || !Number.isInteger(active) || active < 0) {
        return { acknowledged: false, activeClients: 1 }
      }
      return { acknowledged: active === 0, activeClients: active }
    },

    requestCleanupGrant: async (target: CleanupTarget): Promise<CleanupGrant | null | undefined> => {
      validateSafePgIdentifier(target.databaseName, 'database')
      const grant = await options.requestCleanupGrant(target)
      if (grant !== null && grant !== undefined && isValidDriverCleanupGrant(grant, target)) {
        issuedGrants.set(grant.grantId, Object.freeze({ ...grant }))
      }
      return grant
    },

    dropDatabase: async (admin: AdminConnection, target: CreatedDatabaseEvidence, grantId: string): Promise<void> => {
      assertPinnedAdmin(admin)
      const grant = issuedGrants.get(grantId)
      if (grant === undefined) {
        throw new Error('Cleanup grant rejected: the grant was never issued by this driver.')
      }
      if (usedGrantIds.has(grantId)) {
        throw new Error('Cleanup grant rejected: grant replay is refused.')
      }
      const safeName = validateSafePgIdentifier(target.databaseName, 'database')
      if (!isValidDriverCleanupGrant(grant, target)) {
        throw new Error('Cleanup grant rejected: the grant does not bind to the created database evidence.')
      }
      usedGrantIds.add(grantId)
      await adminQuery(`DROP DATABASE "${safeName}"`)
    },

    releaseAdmin: async (admin: AdminConnection): Promise<void> => {
      assertPinnedAdmin(admin)
      const client = adminClient
      adminClient = null
      if (client === null) {
        throw new Error('The pinned administration connection is not available for release.')
      }
      await client.end()
    },
  }

  return hooks
}

/**
 * Structural shape check for a loaded plan document. Beyond the document
 * envelope, the pinned plan fields the driver actually relies on are verified:
 * the admin/owner/worker role and admin database identifiers must be non-empty
 * strings, the local port must be an integer in 1..65535, and the timeouts
 * must be a plain object carrying a finite positive `drainMs` — so a document
 * like `{ plan: {}, leaseExpiresAt }` fails here instead of failing later with
 * an ambiguous driver initialization.
 */
function isPlanDocumentShape(value: unknown): value is Pg18PlanDocument {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  const plan = record.plan
  if (plan === null || typeof plan !== 'object' || Array.isArray(plan)) return false
  const planRecord = plan as Record<string, unknown>
  if (
    typeof planRecord.expectedAdminDatabase !== 'string' ||
    planRecord.expectedAdminDatabase.trim().length === 0 ||
    typeof planRecord.expectedAdminRole !== 'string' ||
    planRecord.expectedAdminRole.trim().length === 0 ||
    typeof planRecord.expectedOwnerRole !== 'string' ||
    planRecord.expectedOwnerRole.trim().length === 0 ||
    typeof planRecord.expectedWorkerRole !== 'string' ||
    planRecord.expectedWorkerRole.trim().length === 0
  ) {
    return false
  }
  const expectedLocalPort = planRecord.expectedLocalPort
  if (
    typeof expectedLocalPort !== 'number' ||
    !Number.isInteger(expectedLocalPort) ||
    expectedLocalPort < 1 ||
    expectedLocalPort > 65535
  ) {
    return false
  }
  const timeouts = planRecord.timeouts
  if (timeouts === null || typeof timeouts !== 'object' || Array.isArray(timeouts)) return false
  const drainMs = (timeouts as Record<string, unknown>).drainMs
  if (typeof drainMs !== 'number' || !Number.isFinite(drainMs) || drainMs <= 0) {
    return false
  }
  if (typeof record.leaseExpiresAt !== 'string') return false
  if (record.od2AuthorizationId !== undefined && typeof record.od2AuthorizationId !== 'string') return false
  if (record.opsReviewRef !== undefined && typeof record.opsReviewRef !== 'string') return false
  return true
}

function parsePlanDocument(raw: string): Pg18PlanDocument {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('The plan file is not valid JSON.')
  }
  if (!isPlanDocumentShape(parsed)) {
    throw new Error('The plan document is missing required fields.')
  }
  return parsed
}

const readJsonObjectFile = async (filePath: string, label: string): Promise<Record<string, unknown>> => {
  let raw: string
  try {
    raw = await fsp.readFile(filePath, 'utf8')
  } catch {
    throw new Error(`The ${label} evidence file could not be read for this supervised run.`)
  }
  if (containsRawPostgresUrl(raw)) {
    throw new Error(`The ${label} evidence file contains a raw PostgreSQL connection URL and was rejected.`)
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error(`The ${label} evidence file is not valid JSON.`)
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`The ${label} evidence file is malformed.`)
  }
  return parsed as Record<string, unknown>
}

const gitHeadRevision = async (cwd: string): Promise<string> =>
  await new Promise<string>((resolve, reject) => {
    execFile('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }, (error, stdout) => {
      const trimmed = typeof stdout === 'string' ? stdout.trim() : ''
      if (error !== null || trimmed.length === 0) {
        reject(new Error('The source revision could not be observed for this supervised run.'))
        return
      }
      resolve(trimmed)
    })
  })

const observeSourceEvidence = async (suiteAbsPath: string, cwd: string): Promise<SourceObservation> => {
  let suiteSource: string
  try {
    suiteSource = await fsp.readFile(suiteAbsPath, 'utf8')
  } catch {
    throw new Error('The supervised suite source could not be read for the source observation.')
  }
  const testDigest = createHash('sha256').update(suiteSource).digest('hex')
  const revision = await gitHeadRevision(cwd)
  return { revision, testDigest }
}

const observeLeaseEvidence = async (leaseFilePath: string): Promise<LeaseObservation> => {
  const record = await readJsonObjectFile(leaseFilePath, 'lease')
  const runId = record.runId
  const leaseId = record.leaseId
  const slotId = record.slotId
  const active = record.active
  const exclusive = record.exclusive
  if (
    typeof runId !== 'string' ||
    runId.trim().length === 0 ||
    typeof leaseId !== 'string' ||
    leaseId.trim().length === 0 ||
    typeof slotId !== 'string' ||
    slotId.trim().length === 0 ||
    active !== true ||
    exclusive !== true
  ) {
    throw new Error('The lease evidence does not describe an active exclusive lease for this run.')
  }
  return { runId, leaseId, slotId, active: true, exclusive: true }
}

const observeInstanceEvidence = async (instanceFilePath: string): Promise<InstanceObservation> => {
  const record = await readJsonObjectFile(instanceFilePath, 'instance')
  const clusterId = record.clusterId
  const serverVersion = record.serverVersion
  const dataRoot = record.dataRoot
  const processId = record.processId
  const processStartedAt = record.processStartedAt
  const localPort = record.localPort
  const localPortOwnerPid = record.localPortOwnerPid
  const freeMemoryBytes = record.freeMemoryBytes
  if (
    typeof clusterId !== 'string' ||
    clusterId.trim().length === 0 ||
    typeof serverVersion !== 'string' ||
    serverVersion.trim().length === 0 ||
    record.dedicated !== true ||
    record.disposable !== true ||
    record.loopbackOnly !== true ||
    record.sharedDataDir !== false ||
    typeof dataRoot !== 'string' ||
    dataRoot.trim().length === 0 ||
    typeof processId !== 'number' ||
    !Number.isInteger(processId) ||
    processId <= 0 ||
    typeof processStartedAt !== 'string' ||
    processStartedAt.trim().length === 0 ||
    typeof localPort !== 'number' ||
    !Number.isInteger(localPort) ||
    localPort < 1 ||
    localPort > 65535 ||
    typeof localPortOwnerPid !== 'number' ||
    !Number.isInteger(localPortOwnerPid) ||
    localPortOwnerPid <= 0 ||
    typeof freeMemoryBytes !== 'number' ||
    !Number.isFinite(freeMemoryBytes) ||
    freeMemoryBytes < 0
  ) {
    throw new Error('The instance evidence does not describe a dedicated disposable loopback instance for this run.')
  }
  return {
    clusterId,
    serverVersion,
    dedicated: true,
    disposable: true,
    loopbackOnly: true,
    sharedDataDir: false,
    dataRoot,
    processId,
    processStartedAt,
    localPort,
    localPortOwnerPid,
    freeMemoryBytes,
  }
}

const readCleanupGrant = async (grantFilePath: string, target: CleanupTarget): Promise<CleanupGrant | null> => {
  let record: Record<string, unknown>
  try {
    record = await readJsonObjectFile(grantFilePath, 'cleanup grant')
  } catch {
    return null
  }
  const grantId = record.grantId
  const databaseOid = record.databaseOid
  if (
    typeof grantId !== 'string' ||
    grantId.trim().length === 0 ||
    record.scope !== 'drop_created_database' ||
    record.authorized !== true ||
    record.used === true ||
    record.runId !== target.runId ||
    record.leaseId !== target.leaseId ||
    record.clusterId !== target.clusterId ||
    record.databaseName !== target.databaseName ||
    typeof databaseOid !== 'number' ||
    databaseOid !== target.databaseOid ||
    record.ownerRole !== target.ownerRole
  ) {
    return null
  }
  return {
    grantId,
    runId: target.runId,
    leaseId: target.leaseId,
    clusterId: target.clusterId,
    databaseName: target.databaseName,
    databaseOid,
    ownerRole: target.ownerRole,
    scope: 'drop_created_database',
    authorized: true,
    used: false,
  }
}

function earlyQuarantine(summary: string): QuarantineRecord {
  return {
    quarantined: false,
    reasonCode: null,
    disposition: 'none',
    databaseName: null,
    databaseOid: null,
    ownerRole: null,
    summary,
  }
}

function quarantineSummary(result: SupervisorResult, quarantined: boolean): string {
  if (result.disposition === 'ambiguous') return SUMMARY_AMBIGUOUS
  if (result.disposition === 'retained') return SUMMARY_RETAINED
  if (quarantined) return SUMMARY_QUARANTINED
  if (!result.ok) return SUMMARY_REFUSED
  return SUMMARY_CLEAN
}

/**
 * Runs the PG 18 supervised CLI end to end against injected dependencies.
 * Nothing touches process.env, argv, the network or the filesystem directly —
 * the caller supplies the environment, the plan loader, the hooks and the
 * cancellation surfaces, so the whole flow is testable in isolation.
 */
export async function runPg18Cli(options: {
  argv: readonly string[]
  env: Record<string, string | undefined>
  deps: Pg18CliDependencies
  signal?: AbortSignal
  now?: () => number
}): Promise<Pg18CliResult> {
  const now = options.now ?? Date.now

  const refusedResult = (
    code: CliFailureCode,
    suite: string | null,
    flags?: { readonly cancelled?: boolean; readonly expired?: boolean },
  ): Pg18CliResult => ({
    exitCode: flags?.cancelled === true || flags?.expired === true ? 1 : 2,
    ok: false,
    suite,
    result: null,
    quarantine: earlyQuarantine(CLI_FAILURE_MESSAGES[code]),
    cancelled: flags?.cancelled === true,
    expired: flags?.expired === true,
    admissionStopped: false,
    workerCancelled: false,
    drainCompleted: false,
    failure: { code, message: CLI_FAILURE_MESSAGES[code] },
  })

  // Step 1: environment screening before anything else runs.
  try {
    assertNoRawUrlEnv(options.env)
  } catch {
    return refusedResult('RAW_URL_REJECTED', null)
  }

  // Step 2: strict argument parsing (raw URLs and unlisted suites included).
  const parsedResult = parseCliArgs(options.argv)
  if (!parsedResult.ok) {
    return refusedResult(parsedResult.code, null)
  }
  const parsed = parsedResult.value

  // Step 3: plan document loading and shape validation.
  let planDoc: Pg18PlanDocument
  try {
    const loaded = await options.deps.loadPlan(parsed.planPath)
    if (containsRawPostgresUrl(JSON.stringify(loaded))) {
      return refusedResult('RAW_URL_REJECTED', parsed.suite)
    }
    if (!isPlanDocumentShape(loaded)) {
      return refusedResult('PLAN_FILE_REJECTED', parsed.suite)
    }
    planDoc = loaded
  } catch (error: unknown) {
    if (error instanceof SupervisedRuntimeError && error.code === 'RAW_URL_REJECTED') {
      return refusedResult('RAW_URL_REJECTED', parsed.suite)
    }
    return refusedResult('PLAN_FILE_REJECTED', parsed.suite)
  }

  // Step 4: lease expiry timestamp validation.
  let expiresAtMs: number
  try {
    expiresAtMs = parseLeaseExpiryMs(planDoc.leaseExpiresAt)
  } catch {
    return refusedResult('PLAN_FILE_REJECTED', parsed.suite)
  }

  // Step 5: live authorization gates (OD-2 owner decision and Ops review).
  if (options.deps.requireLiveAuthorization !== false) {
    const od2AuthorizationId = parsed.od2AuthorizationId ?? planDoc.od2AuthorizationId
    if (typeof od2AuthorizationId !== 'string' || od2AuthorizationId.trim().length === 0) {
      return refusedResult('OD2_AUTHORIZATION_REQUIRED', parsed.suite)
    }
    const opsReviewRef = parsed.opsReviewRef ?? planDoc.opsReviewRef
    if (typeof opsReviewRef !== 'string' || opsReviewRef.trim().length === 0) {
      return refusedResult('OPS_REVIEW_REQUIRED', parsed.suite)
    }
  }

  // Step 6: pre-admission lease expiry.
  if (now() >= expiresAtMs) {
    return refusedResult('LEASE_EXPIRED', parsed.suite, { expired: true })
  }

  // Step 7: pre-admission cancellation.
  if (options.signal?.aborted) {
    return refusedResult('RUN_CANCELLED', parsed.suite, { cancelled: true })
  }

  // Step 8: cancellation and expiry wiring.
  let cancelled = false
  let expired = false
  let admissionStopped = false
  let workerActive = false
  let workerCancelled = false
  let drainCompleted = false
  let expiryTimer: ReturnType<typeof setTimeout> | undefined

  const stopAdmission = (): void => {
    // Called from several lifecycle paths (triggerAbort, the worker abort
    // handler, the post-run guard); the dep must run at most once.
    if (admissionStopped) return
    admissionStopped = true
    options.deps.stopAdmission?.()
  }

  const onWorkerCancel = (): void => {
    workerCancelled = true
  }

  const controller = new AbortController()

  // Idempotent: the first cancel/expire wins, disarms the expiry timer and
  // closes admission; later callers observe the recorded flags only.
  const triggerAbort = (reason: 'cancel' | 'expire'): void => {
    if (cancelled || expired) return
    if (reason === 'cancel') cancelled = true
    else expired = true
    if (expiryTimer !== undefined) {
      clearTimeout(expiryTimer)
      expiryTimer = undefined
    }
    stopAdmission()
    controller.abort()
    if (workerActive) {
      workerCancelled = true
      // The worker's own abort handler also drains; both paths share the
      // deduplicated cancel promise so the dep is invoked at most once.
      void cancelWorkerOnce()
    }
  }

  const onExternalAbort = (): void => {
    triggerAbort('cancel')
  }
  const externalSignal = options.signal
  if (externalSignal !== undefined) {
    if (externalSignal.aborted) {
      triggerAbort('cancel')
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true })
    }
  }
  const expiryDelayMs = Math.max(0, Math.min(expiresAtMs - now(), MAX_TIMER_MS))
  expiryTimer = setTimeout(() => {
    triggerAbort('expire')
  }, expiryDelayMs)

  /**
   * Races one await against a hard limit. The timer is cleared on every exit
   * path in `finally`, and the timeout resolves with the fallback value, so
   * this helper never throws unhandled and never leaves a dangling timer.
   * Every live timer is registered in `activeTimers` so `runPg18Cli` can sweep
   * any survivor in its own `finally` after the supervisor returns.
   */
  const activeTimers = new Set<ReturnType<typeof setTimeout>>()

  const boundedAwait = async <T>(attempt: Promise<T>, limitMs: number, timeoutValue: T): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<T>((resolve) => {
      timer = setTimeout(() => {
        if (timer !== undefined) activeTimers.delete(timer)
        resolve(timeoutValue)
      }, limitMs)
      if (timer !== undefined) activeTimers.add(timer)
    })
    try {
      return await Promise.race([attempt, timeout])
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer)
        activeTimers.delete(timer)
      }
    }
  }

  // Deduplicated worker cancellation: triggerAbort and the worker's abort
  // handler both funnel through this promise, so the dep is invoked once.
  let cancelWorkerPromise: Promise<void> | null = null
  const cancelWorkerOnce = (): Promise<void> => {
    if (cancelWorkerPromise === null) {
      cancelWorkerPromise = boundedAwait(
        Promise.resolve().then(() => options.deps.cancelWorker?.()),
        planDoc.plan.timeouts.drainMs,
        undefined,
      ).then(
        () => undefined,
        () => undefined,
      )
    }
    return cancelWorkerPromise
  }

  // Deduplicated drain: the supervisor's drain phase and the abort-path drain
  // share one bounded attempt, and drainCompleted always records the real
  // observed outcome (false on rejection or timeout).
  let drainPromise: Promise<DrainObservation> | null = null
  const runDrainOnce = (baseHooks: SupervisorHooks): Promise<DrainObservation> => {
    if (drainPromise !== null) return drainPromise
    const attempt = (async (): Promise<DrainObservation> => {
      try {
        return await baseHooks.drain()
      } catch {
        return { acknowledged: false, activeClients: 1 }
      }
    })()
    const bounded = boundedAwait(attempt, planDoc.plan.timeouts.drainMs, { acknowledged: false, activeClients: 1 })
    drainPromise = bounded.then((observation) => {
      drainCompleted = observation.acknowledged === true && observation.activeClients === 0
      return observation
    })
    return drainPromise
  }

  const ambiguousInitFailure = (): Pg18CliResult => ({
    exitCode: 1,
    ok: false,
    suite: parsed.suite,
    result: null,
    quarantine: {
      quarantined: true,
      reasonCode: 'ADMIN_UNAVAILABLE',
      disposition: 'ambiguous',
      databaseName: null,
      databaseOid: null,
      ownerRole: null,
      summary: SUMMARY_INIT_FAILED,
    },
    cancelled,
    expired,
    admissionStopped,
    workerCancelled: false,
    drainCompleted: false,
    failure: {
      code: 'ADMIN_UNAVAILABLE',
      message: 'The supervised driver could not start; the outcome is treated as ambiguous.',
    },
  })

  const workerEnvBuilder = (lease: LeaseManifest): Record<string, string> =>
    buildSupervisedWorkerEnv({
      baseEnv: options.env,
      suite: parsed.suite,
      lease,
      leaseExpiresAt: planDoc.leaseExpiresAt,
      tz: parsed.tz,
    })

  const guardNotStopped = (): void => {
    if (cancelled) throw new SupervisedRuntimeError('SUPERVISED_RUN_CANCELLED')
    if (expired) throw new SupervisedRuntimeError('SUPERVISED_LEASE_EXPIRED')
  }

  /**
   * Races the worker attempt against the internal abort signal. On abort, the
   * caller-supplied handler runs to completion (stop admission, cancel the
   * worker, drain connections) BEFORE the rejection leaves, so
   * superviseRestaurant019 retains and quarantines the database with zero
   * dropDatabase calls while every flag already reflects the cancel/expiry
   * drain. The `settled` guard prevents double settlement and every exit path
   * detaches the abort listener.
   */
  const raceWorker = (attempt: Promise<void>, onAbort: () => Promise<void>): Promise<void> =>
    new Promise<void>((resolve, reject) => {
      let settled = false
      const handleAbort = (): void => {
        controller.signal.removeEventListener('abort', handleAbort)
        if (settled) return
        settled = true
        void (async () => {
          try {
            await onAbort()
          } catch {
            // Abort handling must never mask the rejection below.
          }
          reject(new SupervisedRuntimeError(expired ? 'SUPERVISED_LEASE_EXPIRED' : 'SUPERVISED_RUN_CANCELLED'))
        })()
      }
      if (controller.signal.aborted) {
        // The attempt may still reject after this point; attach a no-op
        // settlement so that late rejection never surfaces as an unhandled
        // rejection while handleAbort settles the race below.
        void attempt.then(() => undefined, () => undefined)
        handleAbort()
        return
      }
      controller.signal.addEventListener('abort', handleAbort, { once: true })
      attempt.then(
        (value) => {
          controller.signal.removeEventListener('abort', handleAbort)
          if (settled) return
          settled = true
          resolve(value)
        },
        (error: unknown) => {
          controller.signal.removeEventListener('abort', handleAbort)
          if (settled) return
          settled = true
          reject(error instanceof Error ? error : new Error('The supervised worker failed without an error object.'))
        },
      )
    })

  const wrapHooks = (baseHooks: SupervisorHooks): SupervisorHooks => ({
    ...baseHooks,
    runWorker: async (lease: LeaseManifest): Promise<void> => {
      guardNotStopped()
      workerActive = true
      try {
        await raceWorker(baseHooks.runWorker(lease), async () => {
          // T008 lifecycle on cancel/expiry: stop admission, cancel the worker
          // (deduplicated; cancelWorkerOnce already bounds itself by drainMs),
          // drain connections (deduplicated, bounded) — and only then does
          // raceWorker reject, so the supervisor retains and quarantines with
          // zero dropDatabase calls.
          stopAdmission()
          workerCancelled = true
          await cancelWorkerOnce()
          await runDrainOnce(baseHooks)
        })
      } finally {
        workerActive = false
      }
    },
    drain: async (): Promise<DrainObservation> => {
      const observation = await runDrainOnce(baseHooks)
      if (cancelled || expired) {
        // The real drain outcome is already recorded in drainCompleted by
        // runDrainOnce; the supervisor still gets a refused observation so a
        // cleanup drop can never follow a cancel or expiry.
        return { acknowledged: false, activeClients: Math.max(observation.activeClients, 1) }
      }
      return observation
    },
    requestCleanupGrant: async (target: CleanupTarget): Promise<CleanupGrant | null | undefined> => {
      guardNotStopped()
      return await baseHooks.requestCleanupGrant(target)
    },
    dropDatabase: async (
      admin: AdminConnection,
      target: CreatedDatabaseEvidence,
      grantId: string,
    ): Promise<void> => {
      guardNotStopped()
      await baseHooks.dropDatabase(admin, target, grantId)
    },
  })

  // Steps 9-11: build the hooks, wrap them and run the supervisor once. Any
  // initialization or unexpected failure here leaves the runtime state unknown,
  // so the outcome is reported as ambiguous and quarantined.
  let runResult: SupervisorResult | null = null
  try {
    const baseHooks = options.deps.createHooks({
      parsed,
      planDoc,
      workerEnv: workerEnvBuilder,
      signal: controller.signal,
      stopAdmission,
      onWorkerCancel,
    })
    runResult = await superviseRestaurant019({ plan: planDoc.plan, hooks: wrapHooks(baseHooks) })
  } catch {
    runResult = null
  } finally {
    if (expiryTimer !== undefined) {
      clearTimeout(expiryTimer)
      expiryTimer = undefined
    }
    // Sweep every boundedAwait timer still open so no timer handle survives
    // the run — the process must be able to exit right after this returns.
    for (const timer of activeTimers) clearTimeout(timer)
    activeTimers.clear()
    externalSignal?.removeEventListener('abort', onExternalAbort)
  }
  if (runResult === null) {
    return ambiguousInitFailure()
  }
  const result = runResult

  // Step 12: after a cancel or expiry, make sure admission is closed. The
  // guarded hooks above guarantee the database is never dropped afterwards.
  if (cancelled || expired) {
    stopAdmission()
  }

  // Step 13: quarantine record.
  const quarantined =
    (result.databaseName !== null && !result.cleanupExecuted) ||
    result.disposition === 'retained' ||
    result.disposition === 'ambiguous'

  const quarantine: QuarantineRecord = {
    quarantined,
    reasonCode: result.failure !== undefined ? result.failure.code : null,
    disposition: result.disposition,
    databaseName: result.databaseName,
    databaseOid: result.databaseOid,
    ownerRole: result.ownerRole,
    summary: quarantineSummary(result, quarantined),
  }

  // Step 14: exit code.
  const succeeded =
    result.ok === true &&
    result.cleanupExecuted === true &&
    result.adminReleased === true &&
    !quarantined &&
    !cancelled &&
    !expired &&
    drainCompleted

  // Step 15: complete result.
  let failure: Pg18CliResult['failure']
  if (!succeeded) {
    if (result.failure !== undefined) {
      failure = { code: result.failure.code, message: result.failure.message }
    } else if (cancelled) {
      failure = { code: 'RUN_CANCELLED', message: CLI_FAILURE_MESSAGES.RUN_CANCELLED }
    } else if (expired) {
      failure = { code: 'LEASE_EXPIRED', message: CLI_FAILURE_MESSAGES.LEASE_EXPIRED }
    } else {
      failure = {
        code: 'ADMIN_UNAVAILABLE',
        message: 'The supervised run did not complete cleanly and no fixed failure evidence was reported.',
      }
    }
  }

  return {
    exitCode: succeeded ? 0 : 1,
    ok: succeeded,
    suite: parsed.suite,
    result,
    quarantine,
    cancelled,
    expired,
    admissionStopped,
    workerCancelled,
    drainCompleted,
    ...(failure !== undefined ? { failure } : {}),
  }
}

/**
 * True when this module is the executed entry script. It normalizes the script
 * path to forward slashes and checks the suffix — no `import.meta`, no
 * `require.main`.
 */
export function isDirectCliRun(argv: readonly string[]): boolean {
  const scriptPath: string | undefined = argv[1]
  if (typeof scriptPath !== 'string') return false
  const normalized = scriptPath.replace(/\\/g, '/')
  return normalized === 'scripts/qa/restaurant-pg18-cli.ts' || normalized.endsWith('/scripts/qa/restaurant-pg18-cli.ts')
}

const main = async (): Promise<void> => {
  const controller = new AbortController()
  const onSignal = (): void => {
    controller.abort()
  }
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)

  const repoRoot = path.resolve(process.cwd())
  const env: Record<string, string | undefined> = process.env

  let jestChild: ChildProcess | null = null
  let admissionClosed = false

  const loadPlan = async (planPath: string): Promise<Pg18PlanDocument> => {
    const resolved = path.resolve(repoRoot, planPath)
    const raw = await fsp.readFile(resolved, 'utf8')
    if (containsRawPostgresUrl(raw)) {
      throw new SupervisedRuntimeError('RAW_URL_REJECTED')
    }
    return parsePlanDocument(raw)
  }

  const spawnJestWorker = async (
    suite: string,
    workerEnv: Record<string, string>,
    leaseDatabaseName: string,
  ): Promise<void> => {
    if (admissionClosed) {
      throw new Error('Supervised admission is closed; the worker cannot be started.')
    }
    if (!isAllowedPg18Suite(suite)) {
      throw new Error('The supervised worker refuses a suite that is not on the allow-list.')
    }
    // The worker may only ever connect to the disposable namespace.
    validateSafePgIdentifier(leaseDatabaseName, 'database')
    const jestEntry = path.resolve(repoRoot, 'node_modules', 'jest', 'bin', 'jest.js')
    // `spawn` requires the full `ProcessEnv` shape (NODE_ENV included); the
    // supervised builder intentionally produces a minimal key set, so the
    // test-mode marker is added here without widening the builder itself.
    const spawnEnv: NodeJS.ProcessEnv = {
      ...workerEnv,
      NODE_ENV: 'test',
    }
    // No `signal` on the spawn options: `cancelWorker` solely owns child
    // termination, so the child never receives a double SIGTERM and the
    // parent never sees a spawn-induced AbortError race.
    const child = spawn(process.execPath, [jestEntry, '--ci', '--no-cache', '--runInBand', '--runTestsByPath', suite], {
      cwd: repoRoot,
      env: spawnEnv,
      shell: false,
      stdio: ['ignore', 'ignore', 'ignore'],
    })
    jestChild = child
    try {
      const exitCode = await new Promise<number>((resolve, reject) => {
        child.once('error', () => {
          reject(new Error('The supervised Jest worker could not be started or lost its supervision channel.'))
        })
        child.once('exit', (code: number | null) => {
          resolve(typeof code === 'number' ? code : 1)
        })
      })
      if (exitCode !== 0) {
        throw new Error('The supervised Jest worker reported a failure status; the disposable database is retained for review.')
      }
    } finally {
      jestChild = null
    }
  }

  const cancelWorker = async (): Promise<void> => {
    const child = jestChild
    if (child === null || child.exitCode !== null || child.signalCode !== null) return
    await new Promise<void>((resolve) => {
      let settled = false
      let escalate: ReturnType<typeof setTimeout> | undefined
      const done = (): void => {
        if (settled) return
        settled = true
        if (escalate !== undefined) clearTimeout(escalate)
        child.removeListener('exit', done)
        child.removeListener('error', done)
        resolve()
      }
      child.once('exit', done)
      child.once('error', done)
      try {
        child.kill('SIGTERM')
      } catch {
        // An already-exited child cannot be signalled; exit/error settles below.
      }
      try {
        escalate = setTimeout(() => {
          try {
            child.kill('SIGKILL')
          } catch {
            // Ignore: the worker already exited.
          }
        }, WORKER_CANCEL_ESCALATE_MS)
      } catch {
        // Timer creation failed; the exit/error listeners still settle the wait.
      }
    })
  }

  const deps: Pg18CliDependencies = {
    loadPlan,
    createHooks: (context): SupervisorHooks => {
      const planDoc = context.planDoc
      const plan = planDoc.plan
      const suiteAbsPath = path.resolve(repoRoot, context.parsed.suite)
      const evidenceStem = path.resolve(repoRoot, context.parsed.planPath).replace(/\.json$/i, '')
      return createLocalPg18DriverHooks({
        plan,
        host: '127.0.0.1',
        port: plan.expectedLocalPort,
        adminDatabase: plan.expectedAdminDatabase,
        adminUser: plan.expectedAdminRole,
        workerUser: plan.expectedWorkerRole,
        leaseExpiresAt: planDoc.leaseExpiresAt,
        suite: context.parsed.suite,
        tz: context.parsed.tz,
        baseEnv: env,
        signal: context.signal,
        observeSource: () => observeSourceEvidence(suiteAbsPath, repoRoot),
        observeLease: () => observeLeaseEvidence(`${evidenceStem}.lease.json`),
        observeInstance: () => observeInstanceEvidence(`${evidenceStem}.instance.json`),
        requestCleanupGrant: (target) => readCleanupGrant(`${evidenceStem}.grant.json`, target),
        runWorker: (lease, workerEnv) => spawnJestWorker(context.parsed.suite, workerEnv, lease.databaseName),
      })
    },
    cancelWorker,
    stopAdmission: () => {
      admissionClosed = true
    },
  }

  let outcome: Pg18CliResult
  try {
    outcome = await runPg18Cli({
      argv: process.argv.slice(2),
      env,
      deps,
      signal: controller.signal,
    })
  } finally {
    process.removeListener('SIGINT', onSignal)
    process.removeListener('SIGTERM', onSignal)
  }

  // The result carries only fixed sanitized messages and supervised-run
  // identifiers, so the JSON summary is safe to print as the sole output.
  process.stdout.write(`${JSON.stringify(outcome)}\n`)
  process.exitCode = outcome.exitCode
}

if (isDirectCliRun(process.argv)) {
  void main().catch(() => {
    process.stderr.write('The supervised PG 18 CLI failed with an unexpected internal error.\n')
    process.exitCode = 1
  })
}
