/** @jest-environment node */

const mockGetSharedPool = jest.fn()

const mockGetTenantPool = jest.fn((): unknown => mockGetSharedPool())

jest.mock('../pool', () => ({
  getSharedPool: () => mockGetSharedPool(),
  getTenantPool: () => mockGetTenantPool(),
  closeSharedPool: jest.fn(),
}))

import { sql } from 'drizzle-orm'
import { systemTenant } from '@/lib/db/system-tenant'
import {
  __resetAppRoleCheckForTests,
  withoutTenant,
  withTenant,
  withTenantTransaction,
} from '../tenant-context'

interface RecordedQuery {
  sql: string
  params?: unknown[]
}

// BEGIN/COMMIT/ROLLBACK are sent by drizzle's transaction wrapper (lowercase, params []).
function createFakePool() {
  const queries: RecordedQuery[] = []
  const release = jest.fn()
  const client = {
    query: jest.fn(async (sql: string | { text: string }, params?: unknown[]) => {
      queries.push({ sql: typeof sql === 'string' ? sql : sql.text, params })
      return { rows: [] }
    }),
    release,
  }
  const pool = {
    connect: jest.fn(async () => client),
  }
  return { pool, client, queries, release }
}

describe('withTenant role-name validation and transaction lifecycle', () => {
  const ORIGINAL_ENV = process.env

  beforeEach(() => {
    jest.clearAllMocks()
    process.env = { ...ORIGINAL_ENV }
    delete process.env.DATABASE_APP_ROLE
  })

  afterAll(() => {
    process.env = ORIGINAL_ENV
  })

  it('throws Invalid DATABASE_APP_ROLE and rolls back when DATABASE_APP_ROLE is unsafe', async () => {
    process.env.DATABASE_APP_ROLE = 'bad;drop'
    const { pool, queries, release } = createFakePool()
    mockGetSharedPool.mockReturnValue(pool)

    const callback = jest.fn()

    await expect(withTenant(systemTenant('tenant-123', 'the test fixture'), callback)).rejects.toThrow(
      'Invalid DATABASE_APP_ROLE'
    )

    expect(callback).not.toHaveBeenCalled()
    expect(queries.map((q) => q.sql)).toEqual([
      'begin',
      "SET LOCAL TIME ZONE 'UTC'",
      "SELECT set_config('app.tenant_id', $1, true)",
      "SELECT set_config('app.branch_ids', $1, true)",

      'rollback',
    ])
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('sets LOCAL ROLE, sets app.tenant_id, runs callback, and commits for a valid role', async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    const { pool, queries, release } = createFakePool()
    mockGetSharedPool.mockReturnValue(pool)

    const result = await withTenant(systemTenant('tenant-abc', 'the test fixture'), async () => 'ok')

    expect(result).toBe('ok')
    expect(queries).toEqual([
      { sql: 'begin', params: [] },
      { sql: "SET LOCAL TIME ZONE 'UTC'", params: undefined },
      { sql: "SELECT set_config('app.tenant_id', $1, true)", params: ['tenant-abc'] },
      { sql: "SELECT set_config('app.branch_ids', $1, true)", params: ['*'] },
      { sql: 'SET LOCAL ROLE app_user', params: undefined },
      { sql: 'commit', params: [] },
    ])
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('issues ROLLBACK and releases the client when the callback throws', async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    const { pool, queries, release } = createFakePool()
    mockGetSharedPool.mockReturnValue(pool)

    await expect(
      withTenant(systemTenant('tenant-err', 'the test fixture'), async () => {
        throw new Error('callback boom')
      })
    ).rejects.toThrow('callback boom')

    expect(queries.map((q) => q.sql)).toEqual([
      'begin',
      "SET LOCAL TIME ZONE 'UTC'",
      "SELECT set_config('app.tenant_id', $1, true)",
      "SELECT set_config('app.branch_ids', $1, true)",

      'SET LOCAL ROLE app_user',
      'rollback',
    ])
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('does not switch role when DATABASE_APP_ROLE is unset (RLS depends on the login role; see F6)', async () => {
    const { pool, queries, release } = createFakePool()
    mockGetSharedPool.mockReturnValue(pool)

    const result = await withTenant(systemTenant('tenant-no-role', 'the test fixture'), async () => 'ok')

    expect(result).toBe('ok')
    expect(queries).toEqual([
      { sql: 'begin', params: [] },
      { sql: "SET LOCAL TIME ZONE 'UTC'", params: undefined },
      { sql: "SELECT set_config('app.tenant_id', $1, true)", params: ['tenant-no-role'] },
      { sql: "SELECT set_config('app.branch_ids', $1, true)", params: ['*'] },
      { sql: 'commit', params: [] },
    ])
    expect(queries.some((q) => q.sql.includes('SET LOCAL ROLE'))).toBe(false)
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('withTenantTransaction sets LOCAL ROLE, sets app.tenant_id, passes raw client, and commits', async () => {
    process.env.DATABASE_APP_ROLE = 'app_user'
    const { pool, client, queries, release } = createFakePool()
    mockGetSharedPool.mockReturnValue(pool)

    let receivedClient: unknown
    const result = await withTenantTransaction(systemTenant('tenant-tx', 'the test fixture'), async (_db, rawClient) => {
      receivedClient = rawClient
      return 'tx-ok'
    })

    expect(result).toBe('tx-ok')
    expect(receivedClient).toBe(client)
    expect(queries).toEqual([
      { sql: 'begin', params: [] },
      { sql: "SET LOCAL TIME ZONE 'UTC'", params: undefined },
      { sql: "SELECT set_config('app.tenant_id', $1, true)", params: ['tenant-tx'] },
      { sql: "SELECT set_config('app.branch_ids', $1, true)", params: ['*'] },
      { sql: 'SET LOCAL ROLE app_user', params: undefined },
      { sql: 'commit', params: [] },
    ])
    expect(release).toHaveBeenCalledTimes(1)
  })
})

describe('withTenant and withTenantTransaction production guard', () => {
  const ORIGINAL_ENV = process.env

  beforeEach(() => {
    jest.clearAllMocks()
  })

  afterEach(() => {
    process.env = ORIGINAL_ENV
  })

  test.each([
    {
      label: 'withTenant when DATABASE_APP_ROLE is unset',
      appRole: undefined,
      invoke: (cb: jest.Mock) => withTenant(systemTenant('tenant-prod', 'the test fixture'), cb),
    },
    {
      label: 'withTenantTransaction when DATABASE_APP_ROLE is unset',
      appRole: undefined,
      invoke: (cb: jest.Mock) => withTenantTransaction(systemTenant('tenant-prod', 'the test fixture'), cb),
    },
    {
      label: 'withTenant when DATABASE_APP_ROLE is empty string',
      appRole: '',
      invoke: (cb: jest.Mock) => withTenant(systemTenant('tenant-prod', 'the test fixture'), cb),
    },
    {
      label: 'withTenantTransaction when DATABASE_APP_ROLE is empty string',
      appRole: '',
      invoke: (cb: jest.Mock) => withTenantTransaction(systemTenant('tenant-prod', 'the test fixture'), cb),
    },
  ])(
    'rejects $label in production before acquiring a pool client',
    async ({ appRole, invoke }) => {
      const envCopy: NodeJS.ProcessEnv = { ...ORIGINAL_ENV, NODE_ENV: 'production' }
      if (appRole === undefined) {
        delete envCopy.DATABASE_APP_ROLE
      } else {
        envCopy.DATABASE_APP_ROLE = appRole
      }
      process.env = envCopy

      const { pool, queries } = createFakePool()
      mockGetSharedPool.mockReturnValue(pool)
      const callback = jest.fn()

      await expect(invoke(callback)).rejects.toThrow(
        /DATABASE_APP_ROLE must be set in production/
      )

      expect(callback).not.toHaveBeenCalled()
      expect(pool.connect).not.toHaveBeenCalled()
      expect(queries).toEqual([])
    }
  )

  it('resolves withTenant in production when DATABASE_APP_ROLE is set and switches role', async () => {
    process.env = {
      ...ORIGINAL_ENV,
      NODE_ENV: 'production',
      DATABASE_APP_ROLE: 'app_user',
    }

    const { pool, client, queries, release } = createFakePool()
    ;(client.query as jest.Mock).mockImplementation(
      async (query: string | { text: string }, params?: unknown[]) => {
        const sql = typeof query === 'string' ? query : query.text
        queries.push({ sql, params })
        if (sql.includes('FROM pg_roles')) return { rows: [{ rolsuper: false, rolbypassrls: false }] }
        if (sql.includes('reaches_owner')) return { rows: [{ escalates: false, reaches_owner: false }] }
        return { rows: [] }
      }
    )
    mockGetSharedPool.mockReturnValue(pool)

    const result = await withTenant(systemTenant('tenant-prod', 'the test fixture'), async () => 'ok')

    expect(result).toBe('ok')
    expect(pool.connect).toHaveBeenCalledTimes(1)
    expect(queries.map((q) => q.sql)).toEqual([
      'begin',
      "SET LOCAL TIME ZONE 'UTC'",
      "SELECT set_config('app.tenant_id', $1, true)",
      "SELECT set_config('app.branch_ids', $1, true)",

      'SET LOCAL ROLE app_user',
      'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user',
      expect.stringContaining('pg_has_role(session_user'),
      'commit',
    ])
    expect(release).toHaveBeenCalledTimes(1)
  })
})

describe('production DATABASE_APP_ROLE privilege check', () => {
  const ORIGINAL_ENV = process.env

  function setupMockedPool(
    pgRolesRows: Array<{ rolsuper: boolean; rolbypassrls: boolean }>,
    loginRows: Array<{ escalates: boolean; reaches_owner: boolean }> = [{ escalates: false, reaches_owner: false }]
  ) {
    const { pool, client, queries, release } = createFakePool()
    ;(client.query as jest.Mock).mockImplementation(
      async (query: string | { text: string }, params?: unknown[]) => {
        const sql = typeof query === 'string' ? query : query.text
        queries.push({ sql, params })
        if (sql.includes('FROM pg_roles')) return { rows: pgRolesRows }
        if (sql.includes('reaches_owner')) return { rows: loginRows }
        return { rows: [] }
      }
    )
    mockGetSharedPool.mockReturnValue(pool)
    return { pool, queries, release }
  }

  beforeEach(() => {
    jest.clearAllMocks()
    __resetAppRoleCheckForTests()
    process.env = {
      ...ORIGINAL_ENV,
      NODE_ENV: 'production',
      DATABASE_APP_ROLE: 'app_user',
    }
  })

  afterEach(() => {
    process.env = ORIGINAL_ENV
    __resetAppRoleCheckForTests()
  })

  test.each([
    {
      fnName: 'withTenant',
      invoke: (cb: jest.Mock) => withTenant(systemTenant('tenant-prod', 'the test fixture'), cb),
      scenario: 'has BYPASSRLS',
      pgRolesRows: [{ rolsuper: false, rolbypassrls: true }],
      errorPattern: /superuser or has BYPASSRLS/,
    },
    {
      fnName: 'withTenant',
      invoke: (cb: jest.Mock) => withTenant(systemTenant('tenant-prod', 'the test fixture'), cb),
      scenario: 'is a superuser',
      pgRolesRows: [{ rolsuper: true, rolbypassrls: false }],
      errorPattern: /superuser or has BYPASSRLS/,
    },
    {
      fnName: 'withTenant',
      invoke: (cb: jest.Mock) => withTenant(systemTenant('tenant-prod', 'the test fixture'), cb),
      scenario: 'is missing from pg_roles',
      pgRolesRows: [],
      errorPattern: /was not found in pg_roles/,
    },
    {
      fnName: 'withTenantTransaction',
      invoke: (cb: jest.Mock) => withTenantTransaction(systemTenant('tenant-prod', 'the test fixture'), cb),
      scenario: 'has BYPASSRLS',
      pgRolesRows: [{ rolsuper: false, rolbypassrls: true }],
      errorPattern: /superuser or has BYPASSRLS/,
    },
    {
      fnName: 'withTenantTransaction',
      invoke: (cb: jest.Mock) => withTenantTransaction(systemTenant('tenant-prod', 'the test fixture'), cb),
      scenario: 'is a superuser',
      pgRolesRows: [{ rolsuper: true, rolbypassrls: false }],
      errorPattern: /superuser or has BYPASSRLS/,
    },
    {
      fnName: 'withTenantTransaction',
      invoke: (cb: jest.Mock) => withTenantTransaction(systemTenant('tenant-prod', 'the test fixture'), cb),
      scenario: 'is missing from pg_roles',
      pgRolesRows: [],
      errorPattern: /was not found in pg_roles/,
    },
  ])(
    '$fnName rejects when DATABASE_APP_ROLE $scenario',
    async ({ invoke, pgRolesRows, errorPattern }) => {
      const { queries, release } = setupMockedPool(pgRolesRows)
      const callback = jest.fn()

      await expect(invoke(callback)).rejects.toThrow(errorPattern)

      expect(callback).not.toHaveBeenCalled()
      expect(queries.map((q) => q.sql)).toEqual([
        'begin',
        "SET LOCAL TIME ZONE 'UTC'",
        "SELECT set_config('app.tenant_id', $1, true)",
        "SELECT set_config('app.branch_ids', $1, true)",

        'SET LOCAL ROLE app_user',
        'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user',
        'rollback',
      ])
      expect(release).toHaveBeenCalledTimes(1)
    }
  )

  test.each([
    { scenario: 'can become a superuser or BYPASSRLS role', loginRows: [{ escalates: true, reaches_owner: false }] },
    { scenario: 'can become a table owner', loginRows: [{ escalates: false, reaches_owner: true }] },
    { scenario: 'returns no row', loginRows: [] },
  ])('withTenant rejects when the DATABASE_URL login $scenario (WSR-004)', async ({ loginRows }) => {
    const { queries, release } = setupMockedPool([{ rolsuper: false, rolbypassrls: false }], loginRows)
    const callback = jest.fn()

    await expect(withTenant(systemTenant('tenant-prod', 'the test fixture'), callback)).rejects.toThrow(/DATABASE_URL login can become/)

    expect(callback).not.toHaveBeenCalled()
    expect(queries[queries.length - 1].sql).toBe('rollback')
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('does not cache a failed pg_roles check across consecutive withTenant calls', async () => {
    const { queries } = setupMockedPool([{ rolsuper: false, rolbypassrls: true }])
    const callback = jest.fn()

    await expect(withTenant(systemTenant('tenant-prod', 'the test fixture'), callback)).rejects.toThrow(
      /superuser or has BYPASSRLS/
    )
    await expect(withTenant(systemTenant('tenant-prod', 'the test fixture'), callback)).rejects.toThrow(
      /superuser or has BYPASSRLS/
    )

    expect(callback).not.toHaveBeenCalled()
    expect(queries.filter((q) => q.sql.includes('FROM pg_roles'))).toHaveLength(2)
  })

  it('checks again once the cached result is five minutes old', async () => {
    const { queries } = setupMockedPool([{ rolsuper: false, rolbypassrls: false }])
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000)

    await withTenant(systemTenant('tenant-prod', 'the test fixture'), async () => 'first')
    now.mockReturnValue(1_000_000 + 5 * 60 * 1000)
    await withTenant(systemTenant('tenant-prod', 'the test fixture'), async () => 'second')

    now.mockRestore()
    expect(queries.filter((q) => q.sql.includes('reaches_owner'))).toHaveLength(2)
  })

  it('caches a successful pg_roles check across consecutive withTenant calls', async () => {
    const { queries } = setupMockedPool([{ rolsuper: false, rolbypassrls: false }])

    await expect(withTenant(systemTenant('tenant-prod', 'the test fixture'), async () => 'first')).resolves.toBe('first')
    await expect(withTenant(systemTenant('tenant-prod', 'the test fixture'), async () => 'second')).resolves.toBe('second')

    expect(queries.filter((q) => q.sql.includes('FROM pg_roles'))).toHaveLength(1)
  })
})

describe('pool per helper (WSR-004)', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('withTenant and withTenantTransaction use the tenant pool, withoutTenant the privileged pool', async () => {
    const tenant = createFakePool()
    const privileged = createFakePool()
    mockGetTenantPool.mockReturnValueOnce(tenant.pool).mockReturnValueOnce(tenant.pool)
    mockGetSharedPool.mockReturnValue(privileged.pool)

    await withTenant(systemTenant('tenant-a', 'the test fixture'), async () => 'ok')
    await withTenantTransaction(systemTenant('tenant-a', 'the test fixture'), async () => 'ok')
    await withoutTenant(async () => 'ok')

    expect(tenant.pool.connect).toHaveBeenCalledTimes(2)
    expect(privileged.pool.connect).toHaveBeenCalledTimes(1)
  })
})

describe('nested db.transaction inside the tenant transaction', () => {
  const ORIGINAL_ENV = process.env

  beforeEach(() => {
    jest.clearAllMocks()
    process.env = { ...ORIGINAL_ENV, DATABASE_APP_ROLE: 'app_user' }
  })

  afterEach(() => {
    process.env = ORIGINAL_ENV
  })

  const isBareCommitOrRollback = (statement: string) =>
    /^(commit|rollback)$/i.test(statement.trim())

  const statements = (queries: RecordedQuery[]) => queries.map((q) => q.sql.trim().toLowerCase())

  const runners = [
    {
      label: 'withTenant',
      run: (cb: Parameters<typeof withTenant>[1]) => withTenant(systemTenant('tenant-nested', 'the test fixture'), cb),
    },
    {
      label: 'withTenantTransaction',
      run: (cb: Parameters<typeof withTenant>[1]) =>
        withTenantTransaction(systemTenant('tenant-nested', 'the test fixture'), (db) => cb(db)),
    },
    {
      label: 'withoutTenant',
      run: (cb: Parameters<typeof withTenant>[1]) => withoutTenant(cb),
    },
  ]

  test.each(runners)(
    '$label uses a SAVEPOINT for a nested transaction and commits only once at the end',
    async ({ run }) => {
      const { pool, queries, release } = createFakePool()
      mockGetSharedPool.mockReturnValue(pool)

      await run(async (db) => {
        await db.transaction(async (tx) => {
          await tx.execute(sql`select 1`)
        })
        await db.execute(sql`select 2`)
      })

      const sent = statements(queries)
      const finalCommit = sent.lastIndexOf('commit')
      expect(finalCommit).toBe(sent.length - 1)
      expect(sent.slice(0, finalCommit).filter(isBareCommitOrRollback)).toEqual([])
      expect(sent.filter((s) => s === 'commit')).toHaveLength(1)
      expect(sent.some((s) => s.startsWith('savepoint '))).toBe(true)
      expect(sent.some((s) => s.startsWith('release savepoint '))).toBe(true)
      expect(sent.indexOf('select 2')).toBeGreaterThan(sent.findIndex((s) => s.startsWith('release savepoint ')))
      expect(release).toHaveBeenCalledTimes(1)
    }
  )

  test.each(runners)(
    '$label keeps the outer transaction when a nested transaction throws and the caller recovers',
    async ({ run }) => {
      const { pool, queries, release } = createFakePool()
      mockGetSharedPool.mockReturnValue(pool)

      await run(async (db) => {
        await expect(
          db.transaction(async () => {
            throw new Error('inner boom')
          })
        ).rejects.toThrow('inner boom')
        await db.execute(sql`select after_inner_failure`)
      })

      const sent = statements(queries)
      const finalCommit = sent.lastIndexOf('commit')
      expect(finalCommit).toBe(sent.length - 1)
      expect(sent.slice(0, finalCommit).filter(isBareCommitOrRollback)).toEqual([])
      expect(sent.some((s) => s.startsWith('rollback to savepoint '))).toBe(true)
      expect(sent.indexOf('select after_inner_failure')).toBeGreaterThan(
        sent.findIndex((s) => s.startsWith('rollback to savepoint '))
      )
      expect(release).toHaveBeenCalledTimes(1)
    }
  )

  it('keeps the tenant GUC and app role set before the callback and still rolls back on an outer error', async () => {
    const { pool, queries, release } = createFakePool()
    mockGetSharedPool.mockReturnValue(pool)

    await expect(
      withTenant(systemTenant('tenant-outer-err', 'the test fixture'), async (db) => {
        await db.transaction(async (tx) => {
          await tx.execute(sql`select 1`)
        })
        throw new Error('outer boom')
      })
    ).rejects.toThrow('outer boom')

    const sent = statements(queries)
    expect(sent.slice(0, 5)).toEqual([
      'begin',
      "set local time zone 'utc'",
      "select set_config('app.tenant_id', $1, true)",
      "select set_config('app.branch_ids', $1, true)",

      'set local role app_user',
    ])
    expect(sent[sent.length - 1]).toBe('rollback')
    expect(sent.slice(0, -1).filter(isBareCommitOrRollback)).toEqual([])
    expect(sent).not.toContain('commit')
    expect(release).toHaveBeenCalledTimes(1)
  })
})
