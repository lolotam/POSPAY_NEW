/** @jest-environment node */

/**
 * SEC-AILOG round 4 (M5): a bug report is stored with its title and
 * description passed through the sanitizer, and its url through sanitizeUrl.
 */

const TENANT = '11111111-1111-4111-8111-111111111111'
const inserted: Array<Record<string, unknown>> = []

const mockDb = {
  insert: () => ({
    values: (row: Record<string, unknown>) => {
      inserted.push(row)
      return { returning: async () => [{ id: 'report-1', ...row }] }
    },
  }),
}

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(async () => ({
    user: { id: 'user-1', tenantId: TENANT, role: 'owner' },
  })),
}))

jest.mock('@/lib/db', () => ({
  withTenant: jest.fn(async (_session: unknown, cb: (db: unknown) => Promise<unknown>) => cb(mockDb)),
}))

jest.mock('@/lib/branches/scope', () => ({
  ...jest.requireActual('@/lib/branches/scope'),
  scopeOf: jest.fn(() => ({ mode: 'company' })),
}))

jest.mock('@/lib/ai/error-logger', () => ({ logError: jest.fn() }))

import { NextRequest } from 'next/server'
import { POST } from '../route'

function makeRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest('http://localhost/api/bug-reports', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('POST /api/bug-reports (SEC-AILOG round 4)', () => {
  beforeEach(() => {
    inserted.length = 0
  })

  it('M5 stores a sanitized title, description and url', async () => {
    const res = await POST(
      makeRequest({
        title: 'Broken at https://x.test/reset-password?token=abc',
        description: "it ran: SELECT 'x'",
        severity: 'error',
        url: 'https://x.test/c/acme/pos?token=abc',
        userAgent: 'jest',
      }),
    )

    expect(res.status).toBe(200)
    expect(inserted).toHaveLength(1)
    const row = inserted[0]
    expect(String(row.message)).not.toContain('token=abc')
    expect(String(row.message)).toContain('https://x.test/reset-password')
    expect(String(row.userDescription)).toBe('(message withheld: it quotes SQL)')
    expect(String(row.reportedUrl)).toBe('https://x.test/c/acme/pos')
  })

  it('M5 stores a description without its key value and its url token', async () => {
    const res = await POST(
      makeRequest({
        title: 'Signup fails',
        description: 'Key(email)=(secret@customer.test) already exists',
        url: 'https://x.test/invite/abc123?x=1',
      }),
    )

    expect(res.status).toBe(200)
    const row = inserted[0]
    expect(String(row.userDescription)).toBe('Key(email)=(withheld)')
    expect(String(row.reportedUrl)).toBe('https://x.test/invite/(token)')
  })
})
