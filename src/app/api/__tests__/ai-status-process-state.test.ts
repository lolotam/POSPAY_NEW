/** @jest-environment node */
// Regression tests for TS3: process-wide AI state must not leak across tenants (2026-12-02).

import { NextRequest } from 'next/server'

interface MockSession {
  user: {
    id: string
    tenantId: string
    role: string
    aiEnabled: boolean
    name: string
    tenantName: string
    tenantSlug: string
    businessType: string
  }
}

let mockSession: MockSession | null = null
let mockLastError: string | null = null

function makeAuthenticatedSession(): MockSession {
  return {
    user: {
      id: 'user-1',
      tenantId: 'tenant-1',
      role: 'owner',
      aiEnabled: true,
      name: 'Alice',
      tenantName: 'Acme Corp',
      tenantSlug: 'acme',
      businessType: 'retail',
    },
  }
}

function makeQueryChain(result: unknown[] = []) {
  const chain: Record<string, unknown> = {}
  chain.from = jest.fn(() => chain)
  chain.where = jest.fn(() => chain)
  chain.orderBy = jest.fn(() => chain)
  chain.limit = jest.fn(() => chain)
  chain.then = (resolve: (value: unknown[]) => unknown, reject?: (reason: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject)
  return chain
}

const mockTenantDb = {
  select: jest.fn(() => makeQueryChain([])),
  insert: jest.fn(() => ({ values: jest.fn(async () => undefined) })),
  delete: jest.fn(() => ({ where: jest.fn(async () => undefined) })),
}

jest.mock('@/lib/auth', () => ({
  authWithCompany: jest.fn(async () => mockSession),
}))

jest.mock('@/lib/db', () => ({
  db: {
    select: jest.fn(() =>
      makeQueryChain([{ name: 'Acme Corp', currency: 'USD', plan: 'pro', country: 'US' }])
    ),
  },
  withTenant: jest.fn(
    async (_tenantId: string, fn: (db: typeof mockTenantDb) => Promise<unknown>) => fn(mockTenantDb)
  ),
}))

jest.mock('@/lib/db/storage-quota', () => ({
  requireQuota: jest.fn(async () => null),
}))

jest.mock('@/lib/ai/gemini', () => {
  const actual = jest.requireActual<typeof import('@/lib/ai/gemini')>('@/lib/ai/gemini')
  return {
    ...actual,
    isAIEnabled: jest.fn(() => true),
    isAIEnabledForTenant: jest.fn((session: MockSession | null) => session?.user?.aiEnabled === true),
    getActiveProvider: jest.fn(() => 'deepseek'),
    getCurrentModel: jest.fn(() => 'deepseek-chat'),
    getTokenUsage: jest.fn(() => ({ input: 120, output: 45, date: '2026-12-02' })),
    getLastError: jest.fn(() => mockLastError),
    generateText: jest.fn(async () => null),
  }
})

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

// Station 1.9b: the AI chat route asks for the branch scope of the request
// inside the tenant callback. This test mocks `withTenant`, so no scope is ever
// loaded; the company scope is the answer of a company user.
jest.mock('@/lib/branches/scope', () => ({
  ...jest.requireActual('@/lib/branches/scope'),
  scopeOf: jest.fn(() => ({ mode: 'company' })),
}))

import { GET as statusGet } from '@/app/api/ai/status/route'
import { POST as chatPost } from '@/app/api/ai/chat/route'

function makeChatRequest(message: string): NextRequest {
  return new NextRequest('http://localhost/api/ai/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message }),
  })
}

describe('TS3: AI routes do not leak process-wide state across tenants', () => {
  beforeEach(() => {
    mockSession = makeAuthenticatedSession()
    mockLastError = null
  })

  describe('GET /api/ai/status', () => {
    it('omits provider, usage, and lastError when AI is enabled for the tenant', async () => {
      mockLastError = 'deepseek-chat: tenant-B secret prompt'

      const res = await statusGet()
      const data = (await res.json()) as Record<string, unknown>
      const serialized = JSON.stringify(data)

      expect(res.status).toBe(200)
      expect(data.enabled).toBe(true)
      expect(data).not.toHaveProperty('provider')
      expect(data).not.toHaveProperty('usage')
      expect(data).not.toHaveProperty('lastError')
      expect(serialized).not.toContain('tenant-B')
    })

    it('returns 401 when unauthenticated', async () => {
      mockSession = null

      const res = await statusGet()
      const data = (await res.json()) as Record<string, unknown>

      expect(res.status).toBe(401)
      expect(data).toEqual({ error: 'Unauthorized' })
    })
  })

  describe('POST /api/ai/chat fallback when generateText returns null', () => {
    test.each([
      {
        lastError: '[429] quota exceeded',
        expectedResponse: 'AI quota limit reached. Please try again in a few minutes.',
      },
      {
        lastError: 'Rate limit: wait',
        expectedResponse: 'Too many requests. Please wait a moment and try again.',
      },
      {
        lastError: 'deepseek-chat: tenant-B secret prompt',
        expectedResponse: "I'm unable to process your request right now. Please try again in a moment.",
      },
    ])(
      'maps process-wide lastError "$lastError" without echoing it',
      async ({ lastError, expectedResponse }) => {
        mockLastError = lastError

        const res = await chatPost(makeChatRequest('Hello, can you help me?'))
        const data = (await res.json()) as { response?: string }

        expect(res.status).toBe(200)
        expect(data.response).toBe(expectedResponse)
        expect(data.response).not.toContain('tenant-B')
      }
    )
  })
})
