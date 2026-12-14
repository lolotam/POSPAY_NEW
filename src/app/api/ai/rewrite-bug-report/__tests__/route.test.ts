/** @jest-environment node */

/**
 * SEC-AILOG round 4: the rewrite route sanitizes what it sends to the model
 * (M5) and re-reads the AI opt-in of the company from the database right
 * before the call (M7).
 */

const TENANT = '11111111-1111-4111-8111-111111111111'

let tenantRows: Array<{ aiEnabled: boolean }> = [{ aiEnabled: true }]
let readFails = false

const mockGenerateText = jest.fn(async (..._args: unknown[]) => ({
  text: JSON.stringify({ improvedTitle: 'Better', improvedDescription: 'Steps', analysis: 'Cause' }),
}))

const mockDb = {
  select: () => ({
    from: () => ({
      where: () => ({
        limit: async () => {
          if (readFails) throw new Error('connection reset')
          return tenantRows
        },
      }),
    }),
  }),
}

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(async () => ({
    user: { id: 'user-1', tenantId: TENANT, role: 'owner', aiEnabled: true },
  })),
}))

jest.mock('@/lib/auth/roles', () => ({ requirePermission: jest.fn(() => null) }))

jest.mock('@/lib/db', () => ({
  withTenant: jest.fn(async (_session: unknown, cb: (db: unknown) => Promise<unknown>) => cb(mockDb)),
}))

jest.mock('@/lib/branches/scope', () => ({
  ...jest.requireActual('@/lib/branches/scope'),
  scopeOf: jest.fn(() => ({ mode: 'company' })),
}))

jest.mock('@/lib/ai/gemini', () => ({
  isAIEnabledForTenant: jest.fn(() => true),
  generateText: (...args: unknown[]) => mockGenerateText(...args),
}))

import { POST } from '../route'

function makeRequest(body: Record<string, unknown>): Request {
  return new Request('http://localhost/api/ai/rewrite-bug-report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

describe('POST /api/ai/rewrite-bug-report (SEC-AILOG round 4)', () => {
  beforeEach(() => {
    tenantRows = [{ aiEnabled: true }]
    readFails = false
    mockGenerateText.mockClear()
  })

  it('M7 refuses when the database re-read says AI is off for the company', async () => {
    tenantRows = [{ aiEnabled: false }]

    const res = await POST(makeRequest({ title: 'Button does not submit' }))
    const data = await res.json()

    expect(res.status).toBe(403)
    expect(data).toEqual({ error: 'AI features are not enabled for this company.' })
    expect(mockGenerateText).not.toHaveBeenCalled()
  })

  it('M7 refuses when the re-read of the opt-in fails', async () => {
    readFails = true

    const res = await POST(makeRequest({ title: 'Button does not submit' }))

    expect(res.status).toBe(403)
    expect(mockGenerateText).not.toHaveBeenCalled()
  })

  it('M7 calls the model when the re-read confirms the opt-in', async () => {
    const res = await POST(makeRequest({ title: 'Button does not submit' }))

    expect(res.status).toBe(200)
    expect(mockGenerateText).toHaveBeenCalledTimes(1)
  })

  it('M5 sends a sanitized title, description and url to the model', async () => {
    await POST(
      makeRequest({
        title: 'Broken at https://x.test/reset-password?token=abc',
        description: 'Key(email)=(secret@customer.test) already exists',
        url: 'https://x.test/c/acme/pos?token=abc',
      }),
    )

    expect(mockGenerateText).toHaveBeenCalledTimes(1)
    const prompt = String(mockGenerateText.mock.calls[0][0])
    expect(prompt).not.toContain('token=abc')
    expect(prompt).not.toContain('secret@customer.test')
    expect(prompt).toContain('https://x.test/reset-password')
    expect(prompt).toContain('Key(email)=(withheld)')
    expect(prompt).toContain('https://x.test/c/acme/pos')
  })
})
