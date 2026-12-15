/** @jest-environment node */
// AC5 & AC6 regression tests (F8B route audit 2026-12-01)
process.env.TZ = 'UTC'
import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq } from 'drizzle-orm'
import * as schema from '@/lib/db/schema'

const { PGlite } = (
  Module as unknown as {
    _load: (request: string, parent: unknown, isMain: boolean) => typeof import('@electric-sql/pglite')
  }
)._load(require.resolve('@electric-sql/pglite'), null, false)

type PgQueryConfig = {
  text: string
  values?: unknown[]
  rowMode?: 'array'
  types?: unknown
}

let pglite: PGliteType
let testDb: ReturnType<typeof drizzle<typeof schema>>

function getTestDb() {
  if (!testDb) {
    throw new Error('PGlite testDb is not initialized yet')
  }
  return testDb
}

jest.mock('@/lib/db', () => {
  const dbProxy = new Proxy(
    {},
    {
      get(_target, prop) {
        const instance = getTestDb() as unknown as Record<string | symbol, unknown>
        const value = instance[prop]
        return typeof value === 'function' ? value.bind(instance) : value
      },
    }
  )

  return {
    db: dbProxy,
    withTenant: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      cb(getTestDb())
    ),
    withTenantTransaction: jest.fn(async (_tenantId: string, cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0])
    ),
    withoutTenant: jest.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
      getTestDb().transaction(cb as Parameters<ReturnType<typeof drizzle>['transaction']>[0])
    ),
  }
})

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

import {
  setAccountPassword,
  linkGoogleAndClearPassword,
} from '@/lib/auth/sync-account-password'
import { isAccountActive } from '@/lib/auth/account-status'

const ACCOUNT_A_ID = '11111111-1111-4111-8111-111111111111'
const ACCOUNT_B_ID = '11111111-1111-4111-8111-222222222222'
const TENANT_1_ID = '22222222-2222-4222-8222-111111111111'
const TENANT_2_ID = '22222222-2222-4222-8222-222222222222'
const USER_A_T1_ID = '33333333-3333-4333-8333-111111111111'
const USER_A_T2_ID = '33333333-3333-4333-8333-222222222222'
const USER_STAFF_T1_ID = '33333333-3333-4333-8333-333333333333'
const USER_B_T1_ID = '33333333-3333-4333-8333-444444444444'
const MISSING_ACCOUNT_ID = '99999999-9999-4999-8999-999999999999'

describe('account password sync & account active status (PGlite)', () => {
  const previousProcessor = globalThis.__userScopeChangedProcessor
  const onScopeChange = jest.fn()

  beforeAll(async () => {
    // Handle notifications in process instead of leaving HTTP requests pending at teardown.
    globalThis.__userScopeChangedProcessor = onScopeChange
    pglite = new PGlite()

    const fakeClient = {
      async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
        const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
        const params =
          values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
        const rowMode = typeof queryOrText === 'object' ? queryOrText.rowMode : undefined

        const res = await pglite.query(text, params, {
          ...(rowMode === 'array' ? { rowMode: 'array' } : {}),
          parsers: {
            1114: (val: string) => new Date(val.replace(' ', 'T') + 'Z'),
          },
        })

        return {
          rows: res.rows,
          rowCount: res.affectedRows ?? res.rows.length,
          fields: res.fields,
          command: text.trim().split(/\s+/)[0]?.toUpperCase() ?? '',
        }
      },
      release: () => {},
    }

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journalPath = path.join(drizzleDir, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as {
      entries: Array<{ tag: string }>
    }

    for (const entry of journal.entries) {
      const sqlPath = path.join(drizzleDir, `${entry.tag}.sql`)
      const rawSql = fs.readFileSync(sqlPath, 'utf8')
      const statements = rawSql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)

      for (const piece of statements) {
        await pglite.exec(piece)
      }
    }

    testDb = drizzle(fakeClient as never, { schema })

    await testDb.insert(schema.tenants).values([
      {
        id: TENANT_1_ID,
        name: 'Company One',
        slug: 'company-one',
        email: 't1@example.com',
      },
      {
        id: TENANT_2_ID,
        name: 'Company Two',
        slug: 'company-two',
        email: 't2@example.com',
      },
    ])
  }, 240_000)

  afterAll(async () => {
    globalThis.__userScopeChangedProcessor = previousProcessor
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    jest.clearAllMocks()
    await testDb.delete(schema.users)
    await testDb.delete(schema.accountTenants)
    await testDb.delete(schema.accounts)

    await testDb.insert(schema.accounts).values([
      {
        id: ACCOUNT_A_ID,
        email: 'owner@example.com',
        passwordHash: 'account-a-hash',
        fullName: 'Owner A',
        phone: '+94771111111',
        isActive: true,
      },
      {
        id: ACCOUNT_B_ID,
        email: 'other@example.com',
        passwordHash: 'account-b-hash',
        fullName: 'Owner B',
        phone: '+94772222222',
        isActive: true,
      },
    ])

    await testDb.insert(schema.accountTenants).values([
      {
        accountId: ACCOUNT_A_ID,
        tenantId: TENANT_1_ID,
        role: 'owner',
        isOwner: true,
        isActive: true,
      },
      {
        accountId: ACCOUNT_A_ID,
        tenantId: TENANT_2_ID,
        role: 'owner',
        isOwner: true,
        isActive: false,
      },
      {
        accountId: ACCOUNT_B_ID,
        tenantId: TENANT_1_ID,
        role: 'owner',
        isOwner: true,
        isActive: true,
      },
    ])

    await testDb.insert(schema.users).values([
      {
        id: USER_A_T1_ID,
        tenantId: TENANT_1_ID,
        accountId: ACCOUNT_A_ID,
        email: 'owner@example.com',
        passwordHash: 'old-hash',
        fullName: 'Owner A T1',
        role: 'owner',
        passwordChangedAt: null,
      },
      {
        id: USER_A_T2_ID,
        tenantId: TENANT_2_ID,
        accountId: ACCOUNT_A_ID,
        email: 'owner@example.com',
        passwordHash: 'old-hash',
        fullName: 'Owner A T2',
        role: 'owner',
        passwordChangedAt: null,
      },
      {
        id: USER_STAFF_T1_ID,
        tenantId: TENANT_1_ID,
        accountId: null,
        email: 'owner@example.com',
        passwordHash: 'old-hash',
        fullName: 'Staff Only Same Email',
        role: 'cashier',
        passwordChangedAt: null,
      },
      {
        id: USER_B_T1_ID,
        tenantId: TENANT_1_ID,
        accountId: ACCOUNT_B_ID,
        email: 'other@example.com',
        passwordHash: 'old-hash',
        fullName: 'Owner B T1',
        role: 'owner',
        passwordChangedAt: null,
      },
    ])
  })

  it('setAccountPassword updates account and both linked users across active and inactive memberships and returns true', async () => {
    const changedAt = new Date('2026-12-01T10:00:00.000Z')
    const result = await setAccountPassword(ACCOUNT_A_ID, 'new-synced-hash', changedAt)
    expect(result).toBe(true)

    const [accountA] = await testDb.select().from(schema.accounts).where(eq(schema.accounts.id, ACCOUNT_A_ID))
    const [userAT1] = await testDb.select().from(schema.users).where(eq(schema.users.id, USER_A_T1_ID))
    const [userAT2] = await testDb.select().from(schema.users).where(eq(schema.users.id, USER_A_T2_ID))

    expect(accountA.passwordHash).toBe('new-synced-hash')
    expect(accountA.passwordChangedAt?.getTime()).toBe(changedAt.getTime())
    expect(userAT1.passwordHash).toBe('new-synced-hash')
    expect(userAT1.passwordChangedAt?.getTime()).toBe(changedAt.getTime())
    expect(userAT2.passwordHash).toBe('new-synced-hash')
    expect(userAT2.passwordChangedAt?.getTime()).toBe(changedAt.getTime())
    expect(onScopeChange).toHaveBeenCalledTimes(2)
    expect(onScopeChange).toHaveBeenCalledWith({ tenantId: TENANT_1_ID, userId: USER_A_T1_ID, kind: 'disconnect' })
    expect(onScopeChange).toHaveBeenCalledWith({ tenantId: TENANT_2_ID, userId: USER_A_T2_ID, kind: 'disconnect' })
  })

  it('setAccountPassword leaves staff-only user with same email and account B user untouched', async () => {
    const changedAt = new Date('2026-12-01T10:00:00.000Z')
    await setAccountPassword(ACCOUNT_A_ID, 'new-synced-hash', changedAt)

    const [staffRow] = await testDb.select().from(schema.users).where(eq(schema.users.id, USER_STAFF_T1_ID))
    const [userBRow] = await testDb.select().from(schema.users).where(eq(schema.users.id, USER_B_T1_ID))

    expect(staffRow.passwordHash).toBe('old-hash')
    expect(staffRow.passwordChangedAt).toBeNull()
    expect(userBRow.passwordHash).toBe('old-hash')
    expect(userBRow.passwordChangedAt).toBeNull()
  })

  test.each([
    {
      label: 'issuedBefore <= T returns false and leaves account and users untouched',
      issuedBefore: new Date('2026-12-01T10:00:00.000Z'),
      expectedResult: false,
      expectedAccountHash: 'account-a-hash',
      expectedUserHash: 'old-hash',
    },
    {
      label: 'issuedBefore < T returns false and leaves account and users untouched',
      issuedBefore: new Date('2026-12-01T09:59:59.000Z'),
      expectedResult: false,
      expectedAccountHash: 'account-a-hash',
      expectedUserHash: 'old-hash',
    },
    {
      label: 'issuedBefore > T returns true and updates account and linked users',
      issuedBefore: new Date('2026-12-01T10:00:01.000Z'),
      expectedResult: true,
      expectedAccountHash: 'guarded-new-hash',
      expectedUserHash: 'guarded-new-hash',
    },
  ])(
    'setAccountPassword issuedBefore guard: $label',
    async ({ issuedBefore, expectedResult, expectedAccountHash, expectedUserHash }) => {
      const t = new Date('2026-12-01T10:00:00.000Z')
      await testDb
        .update(schema.accounts)
        .set({ passwordChangedAt: t })
        .where(eq(schema.accounts.id, ACCOUNT_A_ID))

      const changedAt = new Date('2026-12-01T11:00:00.000Z')
      const result = await setAccountPassword(ACCOUNT_A_ID, 'guarded-new-hash', changedAt, {
        issuedBefore,
      })

      expect(result).toBe(expectedResult)

      const [accountA] = await testDb.select().from(schema.accounts).where(eq(schema.accounts.id, ACCOUNT_A_ID))
      const [userAT1] = await testDb.select().from(schema.users).where(eq(schema.users.id, USER_A_T1_ID))
      const [userAT2] = await testDb.select().from(schema.users).where(eq(schema.users.id, USER_A_T2_ID))
      const [staffRow] = await testDb.select().from(schema.users).where(eq(schema.users.id, USER_STAFF_T1_ID))

      expect(accountA.passwordHash).toBe(expectedAccountHash)
      expect(userAT1.passwordHash).toBe(expectedUserHash)
      expect(userAT2.passwordHash).toBe(expectedUserHash)
      expect(staffRow.passwordHash).toBe('old-hash')
    }
  )

  it('setAccountPassword rolls back accounts update when users update fails in transaction', async () => {
    await pglite.exec(`
      CREATE OR REPLACE FUNCTION fail_on_boom_hash() RETURNS trigger AS $$
      BEGIN
        IF NEW.password_hash = 'boom-hash' THEN
          RAISE EXCEPTION 'simulated users update failure';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      CREATE TRIGGER trg_fail_on_boom_hash
      BEFORE UPDATE ON users
      FOR EACH ROW EXECUTE FUNCTION fail_on_boom_hash();
    `)

    try {
      const changedAt = new Date('2026-12-01T12:00:00.000Z')
      let caughtError: unknown
      try {
        await setAccountPassword(ACCOUNT_A_ID, 'boom-hash', changedAt)
      } catch (err) {
        caughtError = err
      }

      expect(caughtError).toBeInstanceOf(Error)
      const cause = (caughtError as { cause?: Error }).cause
      expect(cause?.message ?? (caughtError as Error).message).toContain('simulated users update failure')

      const [accountA] = await testDb.select().from(schema.accounts).where(eq(schema.accounts.id, ACCOUNT_A_ID))
      const [userAT1] = await testDb.select().from(schema.users).where(eq(schema.users.id, USER_A_T1_ID))

      expect(accountA.passwordHash).toBe('account-a-hash')
      expect(accountA.passwordChangedAt).toBeNull()
      expect(userAT1.passwordHash).toBe('old-hash')
    } finally {
      await pglite.exec(`
        DROP TRIGGER IF EXISTS trg_fail_on_boom_hash ON users;
        DROP FUNCTION IF EXISTS fail_on_boom_hash();
      `)
    }
  })

  it('linkGoogleAndClearPassword sets googleId, verifies email, and clears password on account and linked users', async () => {
    const now = new Date('2026-12-01T13:00:00.000Z')
    await linkGoogleAndClearPassword(ACCOUNT_A_ID, 'google-sub-123', now)

    const [accountA] = await testDb.select().from(schema.accounts).where(eq(schema.accounts.id, ACCOUNT_A_ID))
    const [userAT1] = await testDb.select().from(schema.users).where(eq(schema.users.id, USER_A_T1_ID))
    const [userAT2] = await testDb.select().from(schema.users).where(eq(schema.users.id, USER_A_T2_ID))
    const [staffRow] = await testDb.select().from(schema.users).where(eq(schema.users.id, USER_STAFF_T1_ID))
    const [userBRow] = await testDb.select().from(schema.users).where(eq(schema.users.id, USER_B_T1_ID))

    expect(accountA.googleId).toBe('google-sub-123')
    expect(accountA.emailVerified).toBe(true)
    expect(accountA.passwordHash).toBe('')
    // Seeded value (null) must survive: stamping it would invalidate the account JWT being minted
    // by the same Google sign-in.
    expect(accountA.passwordChangedAt).toBeNull()

    expect(userAT1.passwordHash).toBe('')
    expect(userAT1.passwordChangedAt?.getTime()).toBe(now.getTime())
    expect(userAT2.passwordHash).toBe('')
    expect(userAT2.passwordChangedAt?.getTime()).toBe(now.getTime())

    expect(staffRow.passwordHash).toBe('old-hash')
    expect(staffRow.passwordChangedAt).toBeNull()
    expect(userBRow.passwordHash).toBe('old-hash')
    expect(userBRow.passwordChangedAt).toBeNull()
  })

  it('linkGoogleAndClearPassword rolls back accounts update when users update fails in transaction', async () => {
    await pglite.exec(`
      CREATE OR REPLACE FUNCTION fail_on_empty_hash() RETURNS trigger AS $$
      BEGIN
        IF NEW.password_hash = '' THEN
          RAISE EXCEPTION 'simulated users clear failure';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      CREATE TRIGGER trg_fail_on_empty_hash
      BEFORE UPDATE ON users
      FOR EACH ROW EXECUTE FUNCTION fail_on_empty_hash();
    `)

    try {
      const now = new Date('2026-12-01T14:00:00.000Z')
      let caughtError: unknown
      try {
        await linkGoogleAndClearPassword(ACCOUNT_A_ID, 'google-sub-999', now)
      } catch (err) {
        caughtError = err
      }

      expect(caughtError).toBeInstanceOf(Error)
      const cause = (caughtError as { cause?: Error }).cause
      expect(cause?.message ?? (caughtError as Error).message).toContain('simulated users clear failure')

      const [accountA] = await testDb.select().from(schema.accounts).where(eq(schema.accounts.id, ACCOUNT_A_ID))
      const [userAT1] = await testDb.select().from(schema.users).where(eq(schema.users.id, USER_A_T1_ID))

      expect(accountA.passwordHash).toBe('account-a-hash')
      expect(accountA.googleId).toBeNull()
      expect(accountA.emailVerified).toBe(false)
      expect(userAT1.passwordHash).toBe('old-hash')
    } finally {
      await pglite.exec(`
        DROP TRIGGER IF EXISTS trg_fail_on_empty_hash ON users;
        DROP FUNCTION IF EXISTS fail_on_empty_hash();
      `)
    }
  })

  test.each([
    { label: 'active account', deactivate: false, accountId: ACCOUNT_A_ID, expected: true },
    { label: 'deactivated account', deactivate: true, accountId: ACCOUNT_A_ID, expected: false },
    { label: 'missing account uuid', deactivate: false, accountId: MISSING_ACCOUNT_ID, expected: false },
  ])('isAccountActive returns $expected for $label', async ({ deactivate, accountId, expected }) => {
    if (deactivate) {
      await testDb
        .update(schema.accounts)
        .set({ isActive: false })
        .where(eq(schema.accounts.id, ACCOUNT_A_ID))
    }

    await expect(isAccountActive(accountId)).resolves.toBe(expected)
  })
})
