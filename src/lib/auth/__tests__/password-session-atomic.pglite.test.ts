/** @jest-environment node */

import type { PGlite } from '@electric-sql/pglite'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { NextRequest } from 'next/server'
import { PUT as changePassword } from '@/app/api/account/password/route'
import { POST as resetPassword } from '@/app/api/auth/reset-password/route'
import { PASSWORD_RESET_AUDIENCE } from '@/lib/auth/token-audience'
import { createMigratedPglite, pgliteAsPool } from '@/lib/db/test-support/replay-migrations'

const ACCOUNT_ID = '37010000-0000-4000-8000-000000000001'
const CONTROL_ACCOUNT_ID = '37010000-0000-4000-8000-000000000002'
const FIRST_TENANT_ID = '37010000-0000-4000-8000-000000000011'
const SECOND_TENANT_ID = '37010000-0000-4000-8000-000000000012'
const ACCOUNT_EMAIL = 'owner@password-atomic.test'
const CURRENT_PASSWORD = 'FixtureCurrent42!'
const NEW_PASSWORD = 'FixtureUpdated81!'
const RESET_SIGNING_KEY = 'password-session-atomic-fixture-key'
const CURRENT_WEB = 'fixture-current-web'
const OTHER_WEB = 'fixture-other-web'
const MOBILE = 'fixture-mobile-verifier'

let database: PGlite
type TestPool = ReturnType<typeof pgliteAsPool>
let mockPool: TestPool & { query: Awaited<ReturnType<TestPool['connect']>>['query'] }
let originalHash: string
let controlHash: string

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => mockPool,
  getTenantPool: () => mockPool,
}))

jest.mock('@/lib/auth/account-auth', () => ({
  accountAuth: async () => ({ user: { id: ACCOUNT_ID, accountId: ACCOUNT_ID, sessionToken: CURRENT_WEB } }),
}))

jest.mock('next-auth', () => ({
  __esModule: true,
  default: () => ({ handlers: {}, auth: jest.fn() }),
}))

jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))
jest.mock('@/lib/websocket/broadcast', () => ({ notifyUserScopeChanged: jest.fn() }))

// Bridge the ESM verifier in Jest while still checking the signature and audience.
jest.mock('jose', () => ({
  jwtVerify: async (token: string, key: Uint8Array, options: jwt.VerifyOptions) => ({
    payload: jwt.verify(token, Buffer.from(key), options),
  }),
}))

const scenarios = [
  {
    route: 'PUT /api/account/password',
    reason: 'password_changed',
    preservedSession: CURRENT_WEB,
    request: () => changePassword(new Request('http://localhost/api/account/password', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ currentPassword: CURRENT_PASSWORD, newPassword: NEW_PASSWORD }),
    })),
  },
  {
    route: 'POST /api/auth/reset-password',
    reason: 'password_reset',
    preservedSession: undefined,
    request: () => resetPassword(new NextRequest('http://localhost/api/auth/reset-password', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost',
        'x-forwarded-for': '203.0.113.37',
      },
      body: JSON.stringify({
        newPassword: NEW_PASSWORD,
        token: jwt.sign(
          { accountId: ACCOUNT_ID, email: ACCOUNT_EMAIL, purpose: 'password-reset' },
          RESET_SIGNING_KEY,
          { audience: PASSWORD_RESET_AUDIENCE, expiresIn: '1h' },
        ),
      }),
    })),
  },
]

type Credentials = { password_hash: string; password_changed_at: string | null }
type CompanyCredentials = Credentials & { tenant_id: string; session_version: number }
type Revocation = {
  session_token: string
  is_revoked: boolean
  revoked_at: string | null
  revoked_reason: string | null
}

async function readState(accountId: string) {
  const { rows: [account] } = await database.query<Credentials>(
    'SELECT password_hash, password_changed_at::text FROM accounts WHERE id = $1',
    [accountId],
  )
  const { rows: users } = await database.query<CompanyCredentials>(
    `SELECT tenant_id, password_hash, password_changed_at::text, session_version
     FROM users WHERE account_id = $1 ORDER BY tenant_id`,
    [accountId],
  )
  const { rows: sessions } = await database.query<Revocation>(
    `SELECT session_token, is_revoked, revoked_at::text, revoked_reason
     FROM account_sessions WHERE account_id = $1 ORDER BY session_token`,
    [accountId],
  )
  return { account, users, sessions }
}

describe('password and session revocation are atomic (PGlite)', () => {
  const originalSigningKey = process.env.NEXTAUTH_SECRET

  beforeAll(async () => {
    process.env.NEXTAUTH_SECRET = RESET_SIGNING_KEY
    database = await createMigratedPglite()
    const pool = pgliteAsPool(database)
    mockPool = { ...pool, query: (await pool.connect()).query }
    originalHash = await bcrypt.hash(CURRENT_PASSWORD, 4)
    controlHash = await bcrypt.hash('FixtureControl54!', 4)

    await database.query(
      `INSERT INTO tenants (id, name, slug, email)
       VALUES ($1, 'First tenant', 'password-first', 'first@password-atomic.test'),
              ($2, 'Second tenant', 'password-second', 'second@password-atomic.test')`,
      [FIRST_TENANT_ID, SECOND_TENANT_ID],
    )
    await database.exec(`
      CREATE SEQUENCE password_revocation_attempts;

      CREATE FUNCTION fail_password_revocation() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        -- A sequence advance survives rollback and proves the UPDATE reached this row.
        PERFORM nextval('password_revocation_attempts');
        RAISE EXCEPTION 'Synthetic account_sessions revocation failure';
      END;
      $$;
    `)
  }, 240_000)

  afterAll(async () => {
    if (originalSigningKey === undefined) delete process.env.NEXTAUTH_SECRET
    else process.env.NEXTAUTH_SECRET = originalSigningKey
    await database?.close()
  })

  beforeEach(async () => {
    await database.exec(`
      DROP TRIGGER IF EXISTS fail_password_revocation ON account_sessions;
      ALTER SEQUENCE password_revocation_attempts RESTART WITH 1;
      DELETE FROM rate_limit_attempts;
      DELETE FROM users;
      DELETE FROM account_tenants;
      DELETE FROM accounts;
    `)

    await database.query(
      `INSERT INTO accounts (id, email, password_hash, password_changed_at, full_name)
       VALUES ($1, $2, $3, '2025-01-01', 'Password owner'),
              ($4, 'control@password-atomic.test', $5, '2025-02-01', 'Control owner')`,
      [ACCOUNT_ID, ACCOUNT_EMAIL, originalHash, CONTROL_ACCOUNT_ID, controlHash],
    )
    await database.query(
      `INSERT INTO account_tenants (account_id, tenant_id, role, is_owner)
       VALUES ($1, $3, 'owner', true), ($1, $4, 'cashier', false), ($2, $4, 'owner', true)`,
      [ACCOUNT_ID, CONTROL_ACCOUNT_ID, FIRST_TENANT_ID, SECOND_TENANT_ID],
    )
    await database.query(
      `INSERT INTO users (account_id, tenant_id, email, password_hash, password_changed_at, full_name, role, session_version)
       VALUES ($1, $3, $5, $6, '2025-01-01', 'Password owner', 'owner', 4),
              ($1, $4, $5, $6, '2025-01-01', 'Password owner', 'cashier', 9),
              ($2, $4, 'control@password-atomic.test', $7, '2025-02-01', 'Control owner', 'owner', 13)`,
      [ACCOUNT_ID, CONTROL_ACCOUNT_ID, FIRST_TENANT_ID, SECOND_TENANT_ID, ACCOUNT_EMAIL, originalHash, controlHash],
    )
    await database.query(
      `INSERT INTO account_sessions (account_id, tenant_id, scope, session_token, expires_at)
       VALUES ($1, NULL, 'account', $5, now() + interval '1 hour'),
              ($1, $3, 'company', $6, now() + interval '1 hour'),
              ($1, NULL, 'mobile', $7, now() + interval '1 hour'),
              ($2, $4, 'company', 'fixture-control-web', now() + interval '1 hour'),
              ($2, NULL, 'mobile', 'fixture-control-mobile-verifier', now() + interval '1 hour')`,
      [ACCOUNT_ID, CONTROL_ACCOUNT_ID, FIRST_TENANT_ID, SECOND_TENANT_ID, CURRENT_WEB, OTHER_WEB, MOBILE],
    )
  })

  it.each(scenarios)('$route rolls back credentials and session state when revocation fails', async ({ request }) => {
    const before = await readState(ACCOUNT_ID)
    const control = await readState(CONTROL_ACCOUNT_ID)

    await database.exec(`
      CREATE TRIGGER fail_password_revocation
      BEFORE UPDATE OF is_revoked ON account_sessions
      FOR EACH ROW WHEN (OLD.session_token = '${MOBILE}' AND NOT OLD.is_revoked AND NEW.is_revoked)
      EXECUTE FUNCTION fail_password_revocation();
    `)

    const response = await request()
    expect(response.status).toBe(500)
    const { rows } = await database.query('SELECT is_called FROM password_revocation_attempts')
    expect(rows).toEqual([{ is_called: true }])

    const after = await readState(ACCOUNT_ID)
    expect(await readState(CONTROL_ACCOUNT_ID)).toEqual(control)
    expect(after.sessions).toEqual(before.sessions)
    expect({ account: after.account, users: after.users }).toEqual({ account: before.account, users: before.users })
  })

  it.each(scenarios)('$route commits new credentials and revokes the intended sessions', async ({
    request, reason, preservedSession,
  }) => {
    const before = await readState(ACCOUNT_ID)
    const control = await readState(CONTROL_ACCOUNT_ID)

    const response = await request()
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ success: true })

    const after = await readState(ACCOUNT_ID)
    expect(await readState(CONTROL_ACCOUNT_ID)).toEqual(control)
    expect(await bcrypt.compare(NEW_PASSWORD, after.account.password_hash)).toBe(true)
    expect(after.account.password_changed_at).not.toBe(before.account.password_changed_at)
    expect(after.account.password_changed_at).not.toBeNull()
    expect(after.users).toEqual(before.users.map((user) => ({
      ...user,
      password_hash: after.account.password_hash,
      password_changed_at: after.account.password_changed_at,
      session_version: user.session_version + 1,
    })))
    expect(after.sessions).toEqual(before.sessions.map((session) =>
      session.session_token === preservedSession ? session : {
        ...session,
        is_revoked: true,
        revoked_at: expect.any(String),
        revoked_reason: reason,
      },
    ))
  })
})
