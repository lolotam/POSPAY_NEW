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

// System boundary: the outbound mail sender. Calls are counted so a test can assert
// how many emails actually left the system.
jest.mock('@/lib/email/system-email', () => ({
  sendOtpEmail: jest.fn().mockResolvedValue({ dev: true }),
  sendSystemEmail: jest.fn().mockResolvedValue({ dev: true }),
}))

import { sendOtpEmail } from '@/lib/email/system-email'
import { POST as sendOtpPost } from '@/app/api/register/send-otp/route'

const mockSendOtpEmail = sendOtpEmail as jest.Mock

// Each test uses its own IP block (TEST-NET-3 / TEST-NET-2) so scenarios never share a counter,
// and the leftmost x-forwarded-for entry is a forged value that must be ignored.
const FORGED_LEFTMOST = '192.0.2.1'

function makeRequest(clientIp: string, body: unknown) {
  return new NextRequest('http://localhost/api/register/send-otp', {
    method: 'POST',
    headers: {
      'x-forwarded-for': `${FORGED_LEFTMOST}, ${clientIp}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  })
}

function validBody(email: string) {
  return { email, type: 'registration' }
}

describe('POST /api/register/send-otp per-IP DB rate limiting (PGlite)', () => {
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
  }, 240_000)

  afterAll(async () => {
    if (pglite) {
      await pglite.close()
    }
  })

  beforeEach(async () => {
    delete process.env.TRUSTED_PROXY_HOPS
    jest.clearAllMocks()
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    await pglite.query('DELETE FROM rate_limit_attempts')
    await pglite.query('DELETE FROM email_verification_otps')
  })

  afterEach(() => {
    consoleErrorSpy.mockRestore()
    if (originalHops === undefined) {
      delete process.env.TRUSTED_PROXY_HOPS
    } else {
      process.env.TRUSTED_PROXY_HOPS = originalHops
    }
  })

  it('PB7_eleventh_otp_request_from_one_ip_is_rejected_and_sends_no_email', async () => {
    // PB7: before the fix this public route mailed any address with no per-IP limit.
    // Distinct emails keep the per-email limit out of the picture.
    for (let i = 1; i <= 10; i++) {
      const res = await sendOtpPost(makeRequest('203.0.113.10', validBody(`pb7-user-${i}@example.com`)))
      expect(res.status).toBe(200)
    }
    expect(mockSendOtpEmail).toHaveBeenCalledTimes(10)

    const eleventh = await sendOtpPost(makeRequest('203.0.113.10', validBody('pb7-user-11@example.com')))
    expect(eleventh.status).toBe(429)
    expect(mockSendOtpEmail).toHaveBeenCalledTimes(10)

    const stored = await pglite.query<{ email: string }>(
      `SELECT email FROM email_verification_otps WHERE email = 'pb7-user-11@example.com'`
    )
    expect(stored.rows).toHaveLength(0)
  }, 120_000)

  it('exhausting_one_ip_does_not_block_a_different_ip', async () => {
    for (let i = 1; i <= 10; i++) {
      const res = await sendOtpPost(makeRequest('203.0.113.20', validBody(`ipa-user-${i}@example.com`)))
      expect(res.status).toBe(200)
    }
    const blocked = await sendOtpPost(makeRequest('203.0.113.20', validBody('ipa-extra@example.com')))
    expect(blocked.status).toBe(429)
    mockSendOtpEmail.mockClear()

    const otherIp = await sendOtpPost(makeRequest('203.0.113.21', validBody('ipb-fresh@example.com')))
    expect(otherIp.status).toBe(200)
    expect(mockSendOtpEmail).toHaveBeenCalledTimes(1)
    // The message is written in the language of the flow, and Arabic when
    // the flow names no supported language.
    expect(mockSendOtpEmail).toHaveBeenCalledWith('ipb-fresh@example.com', expect.any(String), 'ar')
  }, 120_000)

  it('invalid_bodies_count_toward_the_ip_limit_so_the_eleventh_valid_request_is_rejected', async () => {
    // Attempts are recorded before body validation, so malformed requests burn quota too.
    for (let i = 1; i <= 10; i++) {
      const res = await sendOtpPost(makeRequest('203.0.113.30', {}))
      expect(res.status).toBe(400)
    }

    const valid = await sendOtpPost(makeRequest('203.0.113.30', validBody('after-invalid@example.com')))
    expect(valid.status).toBe(429)
    expect(mockSendOtpEmail).not.toHaveBeenCalled()
  })

  it('per_email_limit_still_rejects_the_sixth_otp_for_one_email_across_different_ips', async () => {
    // Five different IPs, same email: the per-IP limit is never reached, only the per-email one.
    for (let i = 1; i <= 5; i++) {
      const res = await sendOtpPost(makeRequest(`198.51.100.${i}`, validBody('same-target@example.com')))
      expect(res.status).toBe(200)
    }
    expect(mockSendOtpEmail).toHaveBeenCalledTimes(5)

    const sixth = await sendOtpPost(makeRequest('198.51.100.6', validBody('same-target@example.com')))
    expect(sixth.status).toBe(429)
    expect(mockSendOtpEmail).toHaveBeenCalledTimes(5)
  }, 120_000)
})
