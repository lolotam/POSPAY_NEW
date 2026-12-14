/** @jest-environment node */

/**
 * SEC-AILOG round 4: the client error route stores a browser info reduced to
 * its whitelisted fields (M6) and a stack whose urls are sanitized line by
 * line (M3).
 */

const inserted: Array<Record<string, unknown>> = []

const mockDb = {
  update: () => ({
    set: () => ({ where: () => ({ returning: async () => [] }) }),
  }),
  insert: () => ({
    values: (row: Record<string, unknown>) => {
      inserted.push(row)
      return Promise.resolve([])
    },
  }),
}

jest.mock('@/lib/auth', () => ({ auth: jest.fn(async () => null) }))

jest.mock('@/lib/db', () => ({
  withTenant: jest.fn(async (_ctx: unknown, cb: (db: unknown) => Promise<unknown>) => cb(mockDb)),
  withoutTenant: jest.fn(async (cb: (db: unknown) => Promise<unknown>) => cb(mockDb)),
}))

jest.mock('@/lib/db/system-tenant', () => ({ systemTenant: (id: string) => ({ user: { tenantId: id } }) }))

import { NextRequest } from 'next/server'
import { POST } from '../route'

function makeRequest(body: Record<string, unknown>): NextRequest {
  return new NextRequest('http://localhost/api/client-errors', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('POST /api/client-errors (SEC-AILOG round 4)', () => {
  beforeEach(() => {
    inserted.length = 0
  })

  it('M6 stores only the whitelisted browser fields, each capped', async () => {
    const res = await POST(
      makeRequest({
        errors: [{ message: 'boom', url: 'https://x.test/c/acme/pos' }],
        userAgent: 'jest',
        browserInfo: {
          userAgent: 'x'.repeat(500),
          language: 'en',
          platform: 'Win32',
          screen: { width: 1920, height: 1080, secret: 'no' },
          viewport: { width: 800, height: 600 },
          timezone: 'Asia/Kuwait',
          cookie: 'session=secret',
          evil: 'secret-token',
        },
      }),
    )

    expect(res.status).toBe(200)
    expect(inserted).toHaveLength(1)
    const info = inserted[0].browserInfo as Record<string, unknown>
    expect(Object.keys(info).sort()).toEqual(['language', 'platform', 'screen', 'timezone', 'userAgent', 'viewport'])
    expect(String(info.userAgent)).toHaveLength(200)
    expect(info.screen).toEqual({ width: 1920, height: 1080 })
    expect(JSON.stringify(info).length).toBeLessThanOrEqual(2000)
    expect(JSON.stringify(inserted[0])).not.toContain('session=secret')
    expect(JSON.stringify(inserted[0])).not.toContain('secret-token')
  })

  it('M6 stores no browser info when the payload holds nothing whitelisted', async () => {
    const res = await POST(
      makeRequest({
        errors: [{ message: 'boom', url: 'https://x.test/c/acme/pos' }],
        browserInfo: { cookie: 'session=secret' },
      }),
    )

    expect(res.status).toBe(200)
    expect(inserted[0].browserInfo).toBeNull()
  })

  it('M3 sanitizes the urls of the stored stack', async () => {
    const res = await POST(
      makeRequest({
        errors: [
          {
            message: 'boom',
            url: 'https://x.test/c/acme/pos',
            stack: 'Error: boom\n    at load (https://x.test/invite/abc123?token=abc:1:2)\n    at keep (/app/x.js:3:4)',
          },
        ],
      }),
    )

    expect(res.status).toBe(200)
    const stored = String(inserted[0].stack)
    expect(stored).toContain('/invite/(token)')
    expect(stored).toContain('at keep (/app/x.js:3:4)')
    expect(stored).not.toContain('abc123')
    expect(stored).not.toContain('token=abc')
  })
})
