/** @jest-environment node */
process.env.TZ = 'UTC'

import fs from 'node:fs'
import Module from 'node:module'
import path from 'node:path'
import type { PGlite as PGliteType } from '@electric-sql/pglite'
import { NextRequest } from 'next/server'

// Load PGlite via Node's native Module._load outside Jest's VM sandbox,
// because PGlite's CJS bundle uses dynamic import() which Jest's VM rejects
// without --experimental-vm-modules.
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

const fakeClient = {
  async query(queryOrText: string | PgQueryConfig, values?: unknown[]) {
    const text = typeof queryOrText === 'string' ? queryOrText : queryOrText.text
    const rawParams =
      values ?? (typeof queryOrText === 'object' ? queryOrText.values : undefined) ?? []
    const params = rawParams.map((p) =>
      Object.prototype.toString.call(p) === '[object Date]' ? (p as Date).toISOString() : p
    )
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

const fakePool = {
  connect: async () => fakeClient,
  query: (queryOrText: string | PgQueryConfig, values?: unknown[]) =>
    fakeClient.query(queryOrText, values),
}

jest.mock('@/lib/db/pool', () => ({
  getSharedPool: () => fakePool,
  getTenantPool: () => fakePool,
  closeSharedPool: jest.fn(),
}))

jest.mock('@/lib/auth', () => ({
  auth: jest.fn(),
  authWithCompany: jest.fn(),
}))

// Both the admin rate limiter and logAdminAction read the client IP from next/headers, so the
// mocked headers() returns the IP the current test selected. The leftmost entry is forged; the
// trusted proxy appended the real client IP on the right (TRUSTED_PROXY_HOPS defaults to 1).
let mockClientIp = '203.0.113.1'
jest.mock('next/headers', () => ({
  headers: async () =>
    new Headers({
      'x-forwarded-for': `192.0.2.1, ${mockClientIp}`,
      'user-agent': 'jest-admin-send-email',
    }),
  cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }),
}))

// System boundary: admin session validation.
jest.mock('@/lib/admin/session', () => ({
  ...jest.requireActual('@/lib/admin/session'),
  validateAdminSessionWithRefresh: jest.fn(),
}))

// System boundary: the outbound mail sender. Calls are counted so a test can assert
// how many emails actually left the system.
jest.mock('@/lib/email/system-email', () => ({
  sendOtpEmail: jest.fn().mockResolvedValue({ dev: true }),
  sendSystemEmail: jest.fn().mockResolvedValue({ dev: true }),
}))

import { validateAdminSessionWithRefresh } from '@/lib/admin/session'
import { sendSystemEmail } from '@/lib/email/system-email'
import { POST as sendEmailPost } from '@/app/api/sys-control/send-email/route'

const mockValidateSession = validateAdminSessionWithRefresh as jest.Mock
const mockSendSystemEmail = sendSystemEmail as jest.Mock

const SUPER_ADMIN_ID = '44444444-4444-4444-8444-444444444444'
const ENDPOINT = '/api/sys-control/send-email'

type AuditRow = {
  super_admin_id: string
  action: string
  resource: string
  details: Record<string, unknown>
}

async function readSystemEmailAuditRows(): Promise<AuditRow[]> {
  const res = await pglite.query<AuditRow>(
    `SELECT super_admin_id, action, resource, details
     FROM admin_audit_logs
     WHERE resource = 'system_email'
     ORDER BY created_at ASC, id ASC`
  )
  return res.rows
}

async function waitForSendEmailErrorLog(timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const res = await pglite.query(
      `SELECT 1 FROM ai_error_logs WHERE source = 'api/sys-control/send-email'`
    )
    if (res.rows.length > 0) return
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error('send-email failure was never written to ai_error_logs')
}

function makeRequest(body: unknown) {
  return new NextRequest(`http://localhost${ENDPOINT}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function validBody(overrides: Record<string, unknown> = {}) {
  return {
    to: 'recipient@example.com',
    subject: 'Planned maintenance',
    html: '<p>HTML-BODY-MARKER-7f3a</p>',
    text: 'TEXT-BODY-MARKER-9c1d',
    ...overrides,
  }
}

describe('POST /api/sys-control/send-email rate limit and audit (PGlite)', () => {
  const originalHops = process.env.TRUSTED_PROXY_HOPS
  let consoleErrorSpy: jest.SpyInstance

  beforeAll(async () => {
    pglite = new PGlite()

    const drizzleDir = path.join(process.cwd(), 'drizzle')
    const journalPath = path.join(drizzleDir, 'meta', '_journal.json')
    const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8')) as {
      entries: Array<{ tag: string }>
    }

    await pglite.exec('BEGIN')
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
    await pglite.exec('COMMIT')

    await pglite.query(
      `INSERT INTO super_admins (id, email, password_hash, full_name)
       VALUES ($1, 'root@platform.test', '$2b$10$placeholderhashforseedonly0000000000000000000000', 'Platform Root')`,
      [SUPER_ADMIN_ID]
    )
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    delete process.env.TRUSTED_PROXY_HOPS
    jest.clearAllMocks()
    mockSendSystemEmail.mockResolvedValue({ dev: true })
    mockValidateSession.mockResolvedValue({
      id: 'session-1',
      superAdminId: SUPER_ADMIN_ID,
      sessionToken: 'token',
      lastActivityAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    })
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    await pglite.query('DELETE FROM admin_rate_limits')
    await pglite.query('DELETE FROM admin_audit_logs')
  })

  afterEach(() => {
    consoleErrorSpy.mockRestore()
    if (originalHops === undefined) {
      delete process.env.TRUSTED_PROXY_HOPS
    } else {
      process.env.TRUSTED_PROXY_HOPS = originalHops
    }
  })

  it('SC6_authenticated_send_writes_one_audit_row_with_recipient_and_subject_but_no_body', async () => {
    mockClientIp = '203.0.113.10'
    const body = validBody()

    const res = await sendEmailPost(makeRequest(body))

    expect(res.status).toBe(200)
    expect(mockSendSystemEmail).toHaveBeenCalledTimes(1)

    const rows = await readSystemEmailAuditRows()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      super_admin_id: SUPER_ADMIN_ID,
      action: 'create',
      resource: 'system_email',
      details: { event: 'system_email_sent', to: body.to, subject: body.subject },
    })

    const serializedDetails = JSON.stringify(rows[0].details)
    expect(serializedDetails).not.toContain('HTML-BODY-MARKER-7f3a')
    expect(serializedDetails).not.toContain('TEXT-BODY-MARKER-9c1d')
  })

  it('SC6_thirty_first_request_from_one_ip_in_an_hour_is_rejected_and_sends_no_email', async () => {
    mockClientIp = '203.0.113.20'

    for (let i = 1; i <= 30; i++) {
      const res = await sendEmailPost(makeRequest(validBody({ subject: `Notice ${i}` })))
      expect(res.status).toBe(200)
    }
    expect(mockSendSystemEmail).toHaveBeenCalledTimes(30)

    const thirtyFirst = await sendEmailPost(makeRequest(validBody({ subject: 'Notice 31' })))
    expect(thirtyFirst.status).toBe(429)
    expect(mockSendSystemEmail).toHaveBeenCalledTimes(30)
    expect(await readSystemEmailAuditRows()).toHaveLength(30)
  })

  it('unauthenticated_requests_get_401_send_nothing_write_no_audit_and_do_not_consume_quota', async () => {
    mockClientIp = '203.0.113.30'
    mockValidateSession.mockResolvedValue(null)

    for (let i = 0; i < 5; i++) {
      const res = await sendEmailPost(makeRequest(validBody()))
      expect(res.status).toBe(401)
    }
    expect(mockSendSystemEmail).not.toHaveBeenCalled()
    expect(await readSystemEmailAuditRows()).toHaveLength(0)

    const quotaRows = await pglite.query(
      `SELECT 1 FROM admin_rate_limits WHERE endpoint = $1`,
      [ENDPOINT]
    )
    expect(quotaRows.rows).toHaveLength(0)

    // The unauthenticated calls must not have eaten into the admin's own allowance from the same IP.
    mockValidateSession.mockResolvedValue({
      id: 'session-1',
      superAdminId: SUPER_ADMIN_ID,
      sessionToken: 'token',
      lastActivityAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    })
    for (let i = 1; i <= 30; i++) {
      const res = await sendEmailPost(makeRequest(validBody({ subject: `Notice ${i}` })))
      expect(res.status).toBe(200)
    }
    expect(mockSendSystemEmail).toHaveBeenCalledTimes(30)
  })

  it('send_failure_returns_500_and_writes_no_audit_row', async () => {
    mockClientIp = '203.0.113.40'
    mockSendSystemEmail.mockRejectedValueOnce(new Error('SMTP down'))

    const res = await sendEmailPost(makeRequest(validBody()))

    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'Failed to send email' })
    expect(mockSendSystemEmail).toHaveBeenCalledTimes(1)
    expect(await readSystemEmailAuditRows()).toHaveLength(0)

    // The route logs the failure fire-and-forget; wait for that write so it cannot race the
    // PGlite shutdown in afterAll and leak a console error.
    await waitForSendEmailErrorLog()
  })
})
