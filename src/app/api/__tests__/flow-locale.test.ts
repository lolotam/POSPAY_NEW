/** @jest-environment node */
/**
 * The language of a self-service flow is a choice of presentation, never a
 * proof of the mailbox, so a value that names no supported language is an
 * absent value and not a refusal of the request.
 *
 * The three routes that carry the language of the flow are the code of the
 * verification, the recovery of an account and the recovery of a member of
 * a company.
 */

let mockAccount: { id: string; email: string; fullName: string } | null = null
let mockTenant: { id: string; slug: string; name: string } | null = null

type AfterTask = () => Promise<void> | void

/**
 * The deferred work of the recovery routes.
 *
 * The routes write their answer before they look for the recipient, so the
 * message is only sent when the deferred work runs. `after` is captured
 * here and run by the test, never by the routes.
 */
const deferredTasks: AfterTask[] = []

jest.mock('next/server', () => {
  const actual = jest.requireActual<typeof import('next/server')>('next/server')
  return {
    ...actual,
    after: jest.fn((task: AfterTask) => {
      deferredTasks.push(task)
    }),
  }
})

jest.mock('@/lib/db', () => ({
  db: {
    query: {
      accounts: {
        findFirst: jest.fn(async () => mockAccount),
      },
      tenants: {
        findFirst: jest.fn(async () => mockTenant),
      },
    },
    insert: jest.fn(() => ({
      values: jest.fn(async () => undefined),
    })),
    select: jest.fn(() => ({
      from: jest.fn(() => {
        const chain: Record<string, unknown> = {}
        chain.where = jest.fn(() => chain)
        chain.limit = jest.fn(async () => [])
        chain.then = (
          resolve: (value: unknown[]) => unknown,
          reject: (reason: unknown) => unknown,
        ) => Promise.resolve([{ count: 0 }]).then(resolve, reject)
        return chain
      }),
    })),
  },
  withTenant: jest.fn(async (_session: unknown, cb: (tx: unknown) => Promise<unknown>) =>
    cb({
      query: {
        users: {
          findFirst: jest.fn(async () => null),
        },
      },
    })
  ),
}))

// `jose` ships an ES module the CommonJS runtime of Jest cannot load.
jest.mock('jose', () => {
  class MockSignJWT {
    constructor(_payload: Record<string, unknown>) {}
    setProtectedHeader() {
      return this
    }
    setAudience() {
      return this
    }
    setIssuedAt() {
      return this
    }
    setExpirationTime() {
      return this
    }
    async sign() {
      return 'test-token'
    }
  }

  return { SignJWT: MockSignJWT }
})

jest.mock('@/lib/auth/rate-limit', () => ({
  checkRateLimit: jest.fn(async () => ({ limited: false })),
  recordRateLimitAttempt: jest.fn(async () => undefined),
  SEND_OTP_RATE_LIMIT: 10,
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

jest.mock('@/lib/email/system-email', () => {
  const actual = jest.requireActual('@/lib/email/system-email')
  return {
    ...actual,
    sendOtpEmail: jest.fn(async () => ({ dev: true })),
    sendSystemEmail: jest.fn(async () => ({ dev: true })),
  }
})

import { NextRequest } from 'next/server'
import { sendOtpEmail } from '@/lib/email/system-email'
import { POST as sendOtpPost } from '@/app/api/register/send-otp/route'
import { POST as forgotPasswordPost } from '@/app/api/auth/forgot-password/route'
import { POST as staffForgotPasswordPost } from '@/app/api/auth/staff-forgot-password/route'

const mockSendOtpEmail = sendOtpEmail as jest.Mock

process.env.NEXTAUTH_SECRET = 'test-only-nextauth-secret-for-jest'
process.env.NEXTAUTH_URL = 'https://app.example.com'

/** Run the deferred work of the routes, the way the runtime runs it. */
async function runDeferredWork(): Promise<void> {
  const tasks = deferredTasks.splice(0, deferredTasks.length)
  for (const task of tasks) {
    await task()
  }
}

function post(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.91' },
    body: JSON.stringify(body),
  })
}

const OTP_URL = 'http://localhost/api/register/send-otp'
const RECOVERY_URL = 'http://localhost/api/auth/forgot-password'
const STAFF_RECOVERY_URL = 'http://localhost/api/auth/staff-forgot-password'

/** The routes that carry the language of the flow, and the body they need. */
const ROUTES = [
  {
    name: 'the code of the verification',
    url: OTP_URL,
    run: sendOtpPost,
    body: (locale: unknown) => ({ email: 'a@example.com', type: 'registration', locale }),
  },
  {
    name: 'the recovery of an account',
    url: RECOVERY_URL,
    run: forgotPasswordPost,
    body: (locale: unknown) => ({ email: 'owner@example.com', locale }),
  },
  {
    name: 'the recovery of a member of a company',
    url: STAFF_RECOVERY_URL,
    run: staffForgotPasswordPost,
    body: (locale: unknown) => ({ email: 'staff@example.com', tenantSlug: 'shop', locale }),
  },
]

describe('the language of a self-service flow', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    deferredTasks.length = 0
    mockAccount = { id: 'acc-1', email: 'owner@example.com', fullName: 'Owner' }
    mockTenant = { id: 'tenant-1', slug: 'shop', name: 'Shop' }
  })

  it.each(ROUTES)('is never a refusal of the request in $name', async ({ url, run, body }) => {
    for (const locale of ['en-GB', 'fr', 'ARABIC', '', 42, null]) {
      const response = await run(post(url, body(locale)))

      await runDeferredWork()

      expect(response.status).toBe(200)
      expect(await response.json()).not.toHaveProperty('details')
    }
  })

  it.each(ROUTES)('is accepted when it names a supported language in $name', async ({ url, run, body }) => {
    const response = await run(post(url, body('en')))

    await runDeferredWork()

    expect(response.status).toBe(200)
  })

  it.each(ROUTES)('is absent when the request names no language in $name', async ({ url, run, body }) => {
    const response = await run(post(url, body(undefined)))

    await runDeferredWork()

    expect(response.status).toBe(200)
  })

  it('writes the code in Arabic when the flow names an unsupported language', async () => {
    await sendOtpPost(post(OTP_URL, { email: 'a@example.com', type: 'registration', locale: 'en-GB' }))

    expect(mockSendOtpEmail).toHaveBeenLastCalledWith('a@example.com', expect.any(String), 'ar')
  })

  it('writes the code in the language the flow names', async () => {
    await sendOtpPost(post(OTP_URL, { email: 'a@example.com', type: 'registration', locale: 'en' }))

    expect(mockSendOtpEmail).toHaveBeenLastCalledWith('a@example.com', expect.any(String), 'en')
  })
})
