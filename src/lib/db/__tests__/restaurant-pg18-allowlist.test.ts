/** @jest-environment node */
/**
 * 034 T008 synthetic tamper guard for the PG 18 supervised allow-list
 * (specs/034-restaurant-phase5-e2e-closure/supervision-verification.md §5
 * "Missing test cases to author", item 2). The runtime sources are identical
 * at candidates 3cc85e5c2c75878b06ceebdfe850fa8204f8ed47 and
 * 4dbda5b840aa7f8fd1eb4e5bb7bfc6aeb3e7ef08 (initial test commit).
 *
 * Pins ALLOWED_PG18_SUITES against an independently transcribed canonical list
 * (never derived from the runtime constant), exercises isAllowedPg18Suite
 * refusals directly, and proves that representative safe-parser refusals of
 * resolveSupervisedSuiteContext happen before any lifecycle seam: no raw pool
 * construction and no suite create/drop hook call.
 *
 * Strictly synthetic: caller-supplied environments and injected fakes only.
 * The runtime module is deliberately import-inert, so this suite opens no
 * connection, reads no live environment and touches no database. It authorizes
 * no supervised run and requests no OD-2 decision. Every it.each table uses
 * explicit object rows so titles carry only labels and codes — never env
 * content, paths or credentials — and no array row is ever spread.
 */

import type { PoolConfig } from 'pg'
import {
  ALLOWED_PG18_SUITES,
  SUPERVISED_ENV_KEYS,
  SupervisedRuntimeError,
  createSupervisedPgPool,
  isAllowedPg18Suite,
  resolveSupervisedSuiteContext,
  runSuiteLocalAdminHook,
  type PgPoolLike,
  type SuiteAdminAction,
  type SupervisedRuntimeErrorCode,
} from '../test-support/restaurant-pg18-supervised-runtime'

/**
 * Transcribed independently from the 034 T007 source of record (the five
 * supervised-wired suites plus the five forward-listed suites recorded in
 * supervision-verification.md §3) — deliberately NOT derived from
 * ALLOWED_PG18_SUITES, so the runtime constant cannot drift in content or
 * order without this file failing.
 */
const CANONICAL_PG18_SUITES: readonly string[] = [
  'src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts',
  'src/lib/pos/__tests__/restaurant-bill-split-concurrency.pg.test.ts',
  'src/lib/pos/__tests__/restaurant-service-charge-concurrency.pg.test.ts',
  'src/app/api/__tests__/restaurant-delivery-lock-order.pg.test.ts',
  'src/lib/pos/__tests__/customer-display-concurrency.pg.test.ts',
  'src/lib/pos/__tests__/kitchen-stations-submission-concurrency.pg.test.ts',
  'src/lib/pos/__tests__/delivery-platform-concurrency.pg.test.ts',
  'src/lib/restaurant-qr/__tests__/admission.pg.test.ts',
  'src/app/api/__tests__/qr-acceptance.pg.test.ts',
  'src/app/api/__tests__/qr-withdrawal.pg.test.ts',
]

// Exists at the candidate and shares the supervised helpers, but sits outside
// the ten-suite allow-list by design (supervision-verification.md §3).
const EXCLUDED_SIBLING_SUITE = 'src/lib/pos/__tests__/kitchen-stations-print-concurrency.pg.test.ts'
const UNLISTED_SUITE = 'src/lib/pos/__tests__/unlisted-suite.pg.test.ts'
const DEFAULT_SUITE = 'src/lib/pos/__tests__/restaurant-service-charge-concurrency.pg.test.ts'

const BASE_NOW_MS = Date.parse('2026-12-23T12:00:00.000Z')
const PAST_EXPIRY_ISO = '2026-12-23T11:59:59.000Z'
const FUTURE_EXPIRY_ISO = '2026-12-23T12:05:00.000Z'

const RAW_URL_SAMPLE = 'postgres://qa_admin:allowlist-secret@127.0.0.1:55678/qa_admin_034'
const RAW_URL_SECRET_TOKEN = 'allowlist-secret'

const DATABASE_NAME = 'qa_service_charge_0123456789abcdef0123456789abcdef'

function makeLeaseJson(overrides: Record<string, unknown> = {}): string {
  const lease = {
    clusterId: 'cluster-034-allowlist-pin',
    processId: 46001,
    processStartedAt: '2026-12-23T11:00:00.000Z',
    serverVersion: '18.2',
    localPort: 55678,
    localPortOwnerPid: 46001,
    databaseName: DATABASE_NAME,
    databaseOid: 24601,
    ownerRole: 'qa_owner_role_034',
    effectiveRole: 'qa_worker_role_034',
    runId: 'run-034-allowlist-pin',
    leaseId: 'lease-034-allowlist-pin',
    ...overrides,
  }
  return JSON.stringify(lease)
}

function makeSupervisedEnv(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    [SUPERVISED_ENV_KEYS.SUPERVISED]: '1',
    [SUPERVISED_ENV_KEYS.DISABLE_SUITE_DB_ADMIN]: '1',
    [SUPERVISED_ENV_KEYS.SUITE]: DEFAULT_SUITE,
    [SUPERVISED_ENV_KEYS.LEASE_MANIFEST]: makeLeaseJson(),
    [SUPERVISED_ENV_KEYS.LEASE_EXPIRES_AT]: FUTURE_EXPIRY_ISO,
    ...overrides,
  }
}

function catchRuntimeError(run: () => unknown): SupervisedRuntimeError {
  try {
    run()
  } catch (error) {
    if (error instanceof SupervisedRuntimeError) return error
    throw error
  }
  throw new Error('Expected the supervised runtime to refuse, but the call resolved.')
}

/**
 * Explicit object rows on every it.each table: Jest never spreads them, the
 * titles interpolate only `$label` / `$expectedCode`, and no env content,
 * path data or credential ever reaches a test title.
 */
interface SuiteRefusalCase {
  readonly label: string
  readonly value: unknown
}

interface RejectedEnvCase {
  readonly label: string
  readonly env: Record<string, string | undefined>
  readonly expectedCode: SupervisedRuntimeErrorCode
}

const REJECTED_ENV_CASES: readonly RejectedEnvCase[] = [
  {
    label: 'a raw URL under a forbidden key before the missing supervision flags',
    env: { [SUPERVISED_ENV_KEYS.SUITE]: DEFAULT_SUITE, DATABASE_URL: RAW_URL_SAMPLE },
    expectedCode: 'RAW_URL_REJECTED',
  },
  {
    label: 'an environment without any supervision flag',
    env: {},
    expectedCode: 'SUPERVISED_MODE_REQUIRED',
  },
  {
    label: 'partial supervision flags before the allow-list check',
    env: { [SUPERVISED_ENV_KEYS.SUPERVISED]: '1', [SUPERVISED_ENV_KEYS.SUITE]: UNLISTED_SUITE },
    expectedCode: 'SUPERVISED_MODE_REQUIRED',
  },
  {
    label: 'an unlisted suite before the lease manifest',
    env: makeSupervisedEnv({
      [SUPERVISED_ENV_KEYS.SUITE]: UNLISTED_SUITE,
      [SUPERVISED_ENV_KEYS.LEASE_MANIFEST]: '{not-json',
    }),
    expectedCode: 'UNLISTED_SUITE_REJECTED',
  },
  {
    label: 'an unlisted suite under valid flags',
    env: makeSupervisedEnv({ [SUPERVISED_ENV_KEYS.SUITE]: UNLISTED_SUITE }),
    expectedCode: 'UNLISTED_SUITE_REJECTED',
  },
  {
    label: 'a malformed lease manifest JSON after the allow-list check',
    env: makeSupervisedEnv({ [SUPERVISED_ENV_KEYS.LEASE_MANIFEST]: '{not-json' }),
    expectedCode: 'SUPERVISED_LEASE_INVALID',
  },
  {
    label: 'a lease manifest missing leaseId',
    env: makeSupervisedEnv({ [SUPERVISED_ENV_KEYS.LEASE_MANIFEST]: makeLeaseJson({ leaseId: undefined }) }),
    expectedCode: 'SUPERVISED_LEASE_INVALID',
  },
  {
    label: 'a missing lease expiry after the lease manifest check',
    env: makeSupervisedEnv({ [SUPERVISED_ENV_KEYS.LEASE_EXPIRES_AT]: undefined }),
    expectedCode: 'SUPERVISED_LEASE_INVALID',
  },
  {
    label: 'a lease expiry without the strict ISO-8601 instant form',
    env: makeSupervisedEnv({ [SUPERVISED_ENV_KEYS.LEASE_EXPIRES_AT]: '2026-12-23 12:05:00.000Z' }),
    expectedCode: 'SUPERVISED_LEASE_INVALID',
  },
  {
    label: 'a malformed lease manifest before the expired lease check',
    env: makeSupervisedEnv({
      [SUPERVISED_ENV_KEYS.LEASE_MANIFEST]: '{not-json',
      [SUPERVISED_ENV_KEYS.LEASE_EXPIRES_AT]: PAST_EXPIRY_ISO,
    }),
    expectedCode: 'SUPERVISED_LEASE_INVALID',
  },
  {
    label: 'an expired lease after every earlier check',
    env: makeSupervisedEnv({ [SUPERVISED_ENV_KEYS.LEASE_EXPIRES_AT]: PAST_EXPIRY_ISO }),
    expectedCode: 'SUPERVISED_LEASE_EXPIRED',
  },
]

// Runtime-level codes the CLI suite's hook fail-closed table does not cover:
// the env-based unlisted-suite refusal and the strict ISO expiry parse, each
// through both suite admin actions.
interface RefusedHookCase {
  readonly label: string
  readonly env: Record<string, string | undefined>
  readonly action: SuiteAdminAction
  readonly expectedCode: SupervisedRuntimeErrorCode
}

const REFUSED_HOOK_CASES: readonly RefusedHookCase[] = [
  {
    label: 'an unlisted suite',
    env: makeSupervisedEnv({ [SUPERVISED_ENV_KEYS.SUITE]: UNLISTED_SUITE }),
    action: 'create_database',
    expectedCode: 'UNLISTED_SUITE_REJECTED',
  },
  {
    label: 'an unlisted suite',
    env: makeSupervisedEnv({ [SUPERVISED_ENV_KEYS.SUITE]: UNLISTED_SUITE }),
    action: 'drop_database',
    expectedCode: 'UNLISTED_SUITE_REJECTED',
  },
  {
    label: 'a lease expiry without the strict ISO-8601 instant form',
    env: makeSupervisedEnv({ [SUPERVISED_ENV_KEYS.LEASE_EXPIRES_AT]: '2026-12-23 12:05:00.000Z' }),
    action: 'create_database',
    expectedCode: 'SUPERVISED_LEASE_INVALID',
  },
  {
    label: 'a lease expiry without the strict ISO-8601 instant form',
    env: makeSupervisedEnv({ [SUPERVISED_ENV_KEYS.LEASE_EXPIRES_AT]: '2026-12-23 12:05:00.000Z' }),
    action: 'drop_database',
    expectedCode: 'SUPERVISED_LEASE_INVALID',
  },
]

describe('1. The supervised allow-list pins exactly the ten canonical suites', () => {
  it('matches the independently transcribed canonical list in exact content and order and stays frozen', () => {
    expect(ALLOWED_PG18_SUITES).toEqual(CANONICAL_PG18_SUITES)
    expect(Object.isFrozen(ALLOWED_PG18_SUITES)).toBe(true)
  })

  it('admits every canonical suite through the exact membership gate', () => {
    for (const suite of CANONICAL_PG18_SUITES) {
      expect(isAllowedPg18Suite(suite)).toBe(true)
    }
  })
})

describe('2. isAllowedPg18Suite refuses every non-canonical suite form', () => {
  it.each<SuiteRefusalCase>([
    { label: 'an undefined value', value: undefined },
    { label: 'a null value', value: null },
    { label: 'a number', value: 42 },
    { label: 'a boolean', value: true },
    { label: 'an empty object', value: {} },
    // The row value stays a real array object: object rows are never spread,
    // so the membership gate receives the array intact and must refuse it whole.
    { label: 'an array wrapping a listed suite path', value: [DEFAULT_SUITE] },
  ])('refuses $label as a supervised suite path', ({ value }) => {
    expect(isAllowedPg18Suite(value)).toBe(false)
  })

  it.each<SuiteRefusalCase>([
    { label: 'an empty string', value: '' },
    { label: 'a whitespace-only string', value: '   ' },
    { label: 'Windows backslash separators', value: 'src\\lib\\pos\\__tests__\\order-to-kitchen-concurrency.pg.test.ts' },
    { label: 'a parent traversal segment', value: '../order-to-kitchen-concurrency.pg.test.ts' },
    { label: 'an embedded traversal segment', value: 'src/lib/pos/__tests__/../__tests__/order-to-kitchen-concurrency.pg.test.ts' },
    { label: 'a leading ./ segment', value: './src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts' },
    { label: 'an absolute POSIX path', value: '/src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts' },
    { label: 'an uppercase Windows drive path', value: 'C:/src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts' },
    { label: 'a lowercase Windows drive path', value: 'c:/src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts' },
    { label: 'a Windows drive path with backslashes', value: 'C:\\src\\lib\\pos\\__tests__\\order-to-kitchen-concurrency.pg.test.ts' },
    { label: 'an uppercase rewrite of a listed path', value: 'SRC/LIB/POS/__TESTS__/order-to-kitchen-concurrency.pg.test.ts' },
    { label: 'a listed suite name with a different extension', value: 'src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.tsx' },
    { label: 'a deeper directory than any listed path', value: 'src/lib/pos/__tests__/nested/order-to-kitchen-concurrency.pg.test.ts' },
    { label: 'a trailing slash', value: 'src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts/' },
    { label: 'trailing whitespace', value: 'src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts ' },
    { label: 'an unlisted suite under a listed directory', value: UNLISTED_SUITE },
    { label: 'a real sibling suite excluded from the allow-list by design', value: EXCLUDED_SIBLING_SUITE },
  ])('refuses $label as a supervised suite path', ({ value }) => {
    expect(isAllowedPg18Suite(value)).toBe(false)
  })
})

describe('3. resolveSupervisedSuiteContext refuses in its fixed order before any lifecycle', () => {
  it.each<RejectedEnvCase>(REJECTED_ENV_CASES)('refuses $label with $expectedCode', ({ env, expectedCode }) => {
    expect(catchRuntimeError(() => resolveSupervisedSuiteContext(env, { now: () => BASE_NOW_MS })).code).toBe(
      expectedCode,
    )
  })

  it('refuses a lease that expires exactly at the observed instant', () => {
    const error = catchRuntimeError(() =>
      resolveSupervisedSuiteContext(makeSupervisedEnv(), { now: () => Date.parse(FUTURE_EXPIRY_ISO) }),
    )
    expect(error.code).toBe('SUPERVISED_LEASE_EXPIRED')
  })

  it('resolves a frozen supervised context for a fully valid environment one tick before expiry', () => {
    const context = resolveSupervisedSuiteContext(makeSupervisedEnv(), {
      now: () => Date.parse(FUTURE_EXPIRY_ISO) - 1000,
    })
    expect(context.supervised).toBe(true)
    expect(context.disableSuiteDbAdmin).toBe(true)
    expect(context.suite).toBe(DEFAULT_SUITE)
    expect(context.lease.databaseName).toBe(DATABASE_NAME)
    expect(context.expiresAtIso).toBe(FUTURE_EXPIRY_ISO)
    expect(context.expiresAtMs).toBe(Date.parse(FUTURE_EXPIRY_ISO))
    expect(Object.isFrozen(context)).toBe(true)
  })

  it('reports fixed sanitized refusal messages that never echo the rejected input', () => {
    const rawUrlError = catchRuntimeError(() =>
      resolveSupervisedSuiteContext({ DATABASE_URL: RAW_URL_SAMPLE }, { now: () => BASE_NOW_MS }),
    )
    expect(rawUrlError.message).not.toContain('postgres://')
    expect(rawUrlError.message).not.toContain(RAW_URL_SECRET_TOKEN)

    const unlistedError = catchRuntimeError(() =>
      resolveSupervisedSuiteContext(
        makeSupervisedEnv({ [SUPERVISED_ENV_KEYS.SUITE]: UNLISTED_SUITE }),
        { now: () => BASE_NOW_MS },
      ),
    )
    expect(unlistedError.message).not.toContain(UNLISTED_SUITE)
  })
})

describe('4. Refused supervision environments reach no lifecycle seam', () => {
  function makeNeverConstructingPoolFactory(): (config: PoolConfig) => PgPoolLike {
    return jest.fn((_config: PoolConfig): PgPoolLike => {
      throw new Error('The raw pool must never be constructed for a refused supervision environment.')
    })
  }

  it.each<RejectedEnvCase>(REJECTED_ENV_CASES)(
    'constructs no raw pool when the parser refuses $label',
    ({ env, expectedCode }) => {
      const createPool = makeNeverConstructingPoolFactory()
      const error = catchRuntimeError(() =>
        createSupervisedPgPool({ env, expectedSuite: DEFAULT_SUITE, now: () => BASE_NOW_MS, createPool }),
      )
      expect(error.code).toBe(expectedCode)
      expect(createPool).not.toHaveBeenCalled()
    },
  )

  it('constructs no raw pool for an environment whose lease expires exactly at the observed instant', () => {
    const createPool = makeNeverConstructingPoolFactory()
    const error = catchRuntimeError(() =>
      createSupervisedPgPool({
        env: makeSupervisedEnv(),
        expectedSuite: DEFAULT_SUITE,
        now: () => Date.parse(FUTURE_EXPIRY_ISO),
        createPool,
      }),
    )
    expect(error.code).toBe('SUPERVISED_LEASE_EXPIRED')
    expect(createPool).not.toHaveBeenCalled()
  })

  it.each<RefusedHookCase>(REFUSED_HOOK_CASES)(
    'runs no $action hook when the parser refuses $label',
    async ({ env, action, expectedCode }) => {
      const hook = jest.fn(async () => 'must-never-run')
      await expect(runSuiteLocalAdminHook(env, action, hook, { now: () => BASE_NOW_MS })).rejects.toMatchObject({
        name: 'SupervisedRuntimeError',
        code: expectedCode,
      })
      expect(hook).not.toHaveBeenCalled()
    },
  )

  it('runs each suite admin hook exactly once under a local non-supervised environment, proving the refusal cases are wired', async () => {
    const createHook = jest.fn(async () => 'created-locally')
    const dropHook = jest.fn(async () => 'dropped-locally')

    const createResult = await runSuiteLocalAdminHook({ PATH: '/usr/bin' }, 'create_database', createHook, {
      now: () => BASE_NOW_MS,
    })
    const dropResult = await runSuiteLocalAdminHook({ PATH: '/usr/bin' }, 'drop_database', dropHook, {
      now: () => BASE_NOW_MS,
    })

    expect(createResult).toEqual({ skipped: false, value: 'created-locally' })
    expect(dropResult).toEqual({ skipped: false, value: 'dropped-locally' })
    expect(createHook).toHaveBeenCalledTimes(1)
    expect(dropHook).toHaveBeenCalledTimes(1)
  })

  it('constructs the raw pool exactly once for a fully valid environment, proving the zero-construction refusals are wired', async () => {
    const end = jest.fn(async () => undefined)
    const createPool = jest.fn((_config: PoolConfig): PgPoolLike => ({
      connect: () => Promise.reject(new Error('No suite connects in this contrast test.')),
      end,
    }))
    const handle = createSupervisedPgPool({
      env: makeSupervisedEnv(),
      expectedSuite: DEFAULT_SUITE,
      now: () => BASE_NOW_MS,
      createPool,
    })
    expect(createPool).toHaveBeenCalledTimes(1)
    await handle.end()
    expect(end).toHaveBeenCalledTimes(1)
  })
})
