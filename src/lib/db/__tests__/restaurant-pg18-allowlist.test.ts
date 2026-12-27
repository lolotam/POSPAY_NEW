/** @jest-environment node */
/**
 * 034 T008 synthetic tamper guard for the PG 18 supervised allow-list
 * (specs/034-restaurant-phase5-e2e-closure/supervision-verification.md §5
 * "Missing test cases to author", item 2), authored against candidate
 * 3cc85e5c2c75878b06ceebdfe850fa8204f8ed47.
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
 * no supervised run and requests no OD-2 decision.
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

type RejectedEnvCase = readonly [label: string, env: Record<string, string | undefined>, expectedCode: SupervisedRuntimeErrorCode]

const REJECTED_ENV_CASES: readonly RejectedEnvCase[] = [
  [
    'a raw URL under a forbidden key before the missing supervision flags',
    { [SUPERVISED_ENV_KEYS.SUITE]: DEFAULT_SUITE, DATABASE_URL: RAW_URL_SAMPLE },
    'RAW_URL_REJECTED',
  ],
  ['an environment without any supervision flag', {}, 'SUPERVISED_MODE_REQUIRED'],
  [
    'partial supervision flags before the allow-list check',
    { [SUPERVISED_ENV_KEYS.SUPERVISED]: '1', [SUPERVISED_ENV_KEYS.SUITE]: UNLISTED_SUITE },
    'SUPERVISED_MODE_REQUIRED',
  ],
  [
    'an unlisted suite before the lease manifest',
    makeSupervisedEnv({
      [SUPERVISED_ENV_KEYS.SUITE]: UNLISTED_SUITE,
      [SUPERVISED_ENV_KEYS.LEASE_MANIFEST]: '{not-json',
    }),
    'UNLISTED_SUITE_REJECTED',
  ],
  [
    'an unlisted suite under valid flags',
    makeSupervisedEnv({ [SUPERVISED_ENV_KEYS.SUITE]: UNLISTED_SUITE }),
    'UNLISTED_SUITE_REJECTED',
  ],
  [
    'a malformed lease manifest JSON',
    makeSupervisedEnv({ [SUPERVISED_ENV_KEYS.LEASE_MANIFEST]: '{not-json' }),
    'SUPERVISED_LEASE_INVALID',
  ],
  [
    'a lease manifest missing leaseId',
    makeSupervisedEnv({ [SUPERVISED_ENV_KEYS.LEASE_MANIFEST]: makeLeaseJson({ leaseId: undefined }) }),
    'SUPERVISED_LEASE_INVALID',
  ],
  [
    'a missing lease expiry',
    makeSupervisedEnv({ [SUPERVISED_ENV_KEYS.LEASE_EXPIRES_AT]: undefined }),
    'SUPERVISED_LEASE_INVALID',
  ],
  [
    'a lease expiry without the strict ISO-8601 instant form',
    makeSupervisedEnv({ [SUPERVISED_ENV_KEYS.LEASE_EXPIRES_AT]: '2026-12-23 12:05:00.000Z' }),
    'SUPERVISED_LEASE_INVALID',
  ],
]

// Runtime-level codes the CLI suite's hook fail-closed table does not cover:
// the env-based unlisted-suite refusal and the strict ISO expiry parse.
const REFUSED_HOOK_ENV_CASES: readonly RejectedEnvCase[] = [
  [
    'an unlisted suite',
    makeSupervisedEnv({ [SUPERVISED_ENV_KEYS.SUITE]: UNLISTED_SUITE }),
    'UNLISTED_SUITE_REJECTED',
  ],
  [
    'a lease expiry without the strict ISO-8601 instant form',
    makeSupervisedEnv({ [SUPERVISED_ENV_KEYS.LEASE_EXPIRES_AT]: '2026-12-23 12:05:00.000Z' }),
    'SUPERVISED_LEASE_INVALID',
  ],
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
  it.each([undefined, null, 42, true, {}, [DEFAULT_SUITE]])(
    'refuses non-string suite input %j',
    (suiteValue) => {
      expect(isAllowedPg18Suite(suiteValue)).toBe(false)
    },
  )

  it.each([
    ['an empty string', ''],
    ['a whitespace-only string', '   '],
    ['Windows backslash separators', 'src\\lib\\pos\\__tests__\\order-to-kitchen-concurrency.pg.test.ts'],
    ['a parent traversal segment', '../order-to-kitchen-concurrency.pg.test.ts'],
    ['an embedded traversal segment', 'src/lib/pos/__tests__/../__tests__/order-to-kitchen-concurrency.pg.test.ts'],
    ['a leading ./ segment', './src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts'],
    ['an absolute POSIX path', '/src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts'],
    ['an uppercase Windows drive path', 'C:/src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts'],
    ['a lowercase Windows drive path', 'c:/src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts'],
    ['a Windows drive path with backslashes', 'C:\\src\\lib\\pos\\__tests__\\order-to-kitchen-concurrency.pg.test.ts'],
    ['an uppercase rewrite of a listed path', 'SRC/LIB/POS/__TESTS__/order-to-kitchen-concurrency.pg.test.ts'],
    ['a listed suite name with a different extension', 'src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.tsx'],
    ['a deeper directory than any listed path', 'src/lib/pos/__tests__/nested/order-to-kitchen-concurrency.pg.test.ts'],
    ['a trailing slash', 'src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts/'],
    ['trailing whitespace', 'src/lib/pos/__tests__/order-to-kitchen-concurrency.pg.test.ts '],
    ['an unlisted suite under a listed directory', UNLISTED_SUITE],
    ['a real sibling suite excluded from the allow-list by design', EXCLUDED_SIBLING_SUITE],
  ])('refuses %s as a supervised suite path', (_label, suiteValue) => {
    expect(isAllowedPg18Suite(suiteValue)).toBe(false)
  })
})

describe('3. resolveSupervisedSuiteContext refuses in its fixed order before any lifecycle', () => {
  it.each(REJECTED_ENV_CASES)('refuses %s with %s', (_label, env, expectedCode) => {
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

  it.each(REJECTED_ENV_CASES)('constructs no raw pool when the parser refuses %s', (_label, env, expectedCode) => {
    const createPool = makeNeverConstructingPoolFactory()
    const error = catchRuntimeError(() =>
      createSupervisedPgPool({ env, expectedSuite: DEFAULT_SUITE, now: () => BASE_NOW_MS, createPool }),
    )
    expect(error.code).toBe(expectedCode)
    expect(createPool).not.toHaveBeenCalled()
  })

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

  it.each(REFUSED_HOOK_ENV_CASES)(
    'runs no suite create_database hook when the parser refuses %s',
    async (_label, env, expectedCode) => {
      const hook = jest.fn(async () => 'must-never-run')
      await expect(
        runSuiteLocalAdminHook(env, 'create_database', hook, { now: () => BASE_NOW_MS }),
      ).rejects.toMatchObject({ name: 'SupervisedRuntimeError', code: expectedCode })
      expect(hook).not.toHaveBeenCalled()
    },
  )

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
