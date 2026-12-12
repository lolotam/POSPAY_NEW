/** @jest-environment node */
/**
 * The answer of a public recovery or registration route never says whether
 * the address owns an account, and the language of the message is the one of
 * the flow, never the one of the screen of the sender.
 */

let mockAccount: { id: string; email: string; fullName: string; language?: string } | null = null

type AfterTask = () => Promise<void> | void

/**
 * The deferred work of the recovery route.
 *
 * The route writes its answer before it looks for the account, so the
 * message is only sent when the deferred work runs. `after` is captured
 * here and run by the test, never by the route.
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
}))

// `jose` ships an ES module the CommonJS runtime of Jest cannot load, and
// the recovery route only signs a token it never reads back.
jest.mock('jose', () => {
  class MockSignJWT {
    private payload: Record<string, unknown>

    constructor(payload: Record<string, unknown>) {
      this.payload = { ...payload }
    }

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
import { sendOtpEmail, sendSystemEmail } from '@/lib/email/system-email'
import { POST as sendOtpPost } from '@/app/api/register/send-otp/route'
import { POST as forgotPasswordPost } from '@/app/api/auth/forgot-password/route'

const mockSendOtpEmail = sendOtpEmail as jest.Mock
const mockSendSystemEmail = sendSystemEmail as jest.Mock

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
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.90' },
    body: JSON.stringify(body),
  })
}

const OTP_URL = 'http://localhost/api/register/send-otp'
const RECOVERY_URL = 'http://localhost/api/auth/forgot-password'

const UNIFORM_RECOVERY_BODY = {
  success: true,
  message: "If an account exists with that email, we've sent password reset instructions.",
}

describe('the public routes of the registration and the recovery', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    deferredTasks.length = 0
    mockAccount = null
  })

  describe('the verification code', () => {
    test('the answer is the same for an address that owns an account and one that does not', async () => {
      const first = await sendOtpPost(post(OTP_URL, { email: 'a@example.com', type: 'registration' }))
      const second = await sendOtpPost(post(OTP_URL, { email: 'b@example.com', type: 'registration' }))

      expect(first.status).toBe(200)
      expect(second.status).toBe(200)
      expect(await first.json()).toEqual(await second.json())
    })

    test('the code is written in the language of the flow', async () => {
      await sendOtpPost(post(OTP_URL, { email: 'a@example.com', type: 'registration', locale: 'en' }))
      expect(mockSendOtpEmail).toHaveBeenLastCalledWith('a@example.com', expect.any(String), 'en')
    })

    test('a flow that names no language ends at Arabic', async () => {
      await sendOtpPost(post(OTP_URL, { email: 'a@example.com', type: 'registration' }))
      expect(mockSendOtpEmail).toHaveBeenLastCalledWith('a@example.com', expect.any(String), 'ar')
    })
  })

  describe('the recovery of a password', () => {
    test('the answer is the same for an existing account and a missing one', async () => {
      // Each case runs with its own state: the account of the first case is
      // still there when its deferred work runs.
      mockAccount = { id: 'acc-1', email: 'owner@example.com', fullName: 'Owner' }
      const existing = await forgotPasswordPost(post(RECOVERY_URL, { email: 'owner@example.com' }))

      await runDeferredWork()

      expect(existing.status).toBe(200)
      expect(await existing.json()).toEqual(UNIFORM_RECOVERY_BODY)
      // The account that owns the address receives the instructions.
      expect(mockSendSystemEmail).toHaveBeenCalledTimes(1)
      const [message] = mockSendSystemEmail.mock.calls[0] as [{ to: string }]
      expect(message.to).toBe('owner@example.com')

      mockSendSystemEmail.mockClear()

      mockAccount = null
      const missing = await forgotPasswordPost(post(RECOVERY_URL, { email: 'nobody@example.com' }))

      await runDeferredWork()

      expect(missing.status).toBe(200)
      expect(await missing.json()).toEqual(UNIFORM_RECOVERY_BODY)
      // The address that owns nothing receives the same answer and no message.
      expect(mockSendSystemEmail).not.toHaveBeenCalled()
    })

    test('a missing account gets no mail', async () => {
      mockAccount = null

      await forgotPasswordPost(post(RECOVERY_URL, { email: 'nobody@example.com' }))

      await runDeferredWork()

      expect(mockSendSystemEmail).not.toHaveBeenCalled()
    })

    test('the saved language of the account writes the message', async () => {
      mockAccount = { id: 'acc-1', email: 'saved@example.com', fullName: 'Owner', language: 'en' }

      await forgotPasswordPost(post(RECOVERY_URL, { email: 'saved@example.com', locale: 'ar' }))

      await runDeferredWork()

      const [message] = mockSendSystemEmail.mock.calls[0] as [
        { to: string; html: string },
      ]
      expect(message.to).toBe('saved@example.com')
      expect(message.html).toContain('lang="en"')
      expect(message.html).toContain('dir="ltr"')
    })

    test('the language of the flow writes the message when the account has no preference', async () => {
      mockAccount = { id: 'acc-1', email: 'flow@example.com', fullName: 'Owner' }

      await forgotPasswordPost(post(RECOVERY_URL, { email: 'flow@example.com', locale: 'ar' }))

      await runDeferredWork()

      const [message] = mockSendSystemEmail.mock.calls[0] as [
        { to: string; html: string },
      ]
      expect(message.html).toContain('lang="ar"')
      expect(message.html).toContain('dir="rtl"')
    })

    test('a flow that names no language ends at Arabic', async () => {
      mockAccount = { id: 'acc-1', email: 'default@example.com', fullName: 'Owner' }

      await forgotPasswordPost(post(RECOVERY_URL, { email: 'default@example.com' }))

      await runDeferredWork()

      const [message] = mockSendSystemEmail.mock.calls[0] as [
        { to: string; html: string },
      ]
      expect(message.html).toContain('lang="ar"')
    })
  })
})
