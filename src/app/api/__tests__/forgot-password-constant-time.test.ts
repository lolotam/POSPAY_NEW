/** @jest-environment node */
/**
 * The public recovery routes answer every valid request in the same way.
 *
 * The answer of a recovery request never says whether the address owns an
 * account, and it never waits for the work it allows: the account, the
 * company, the member, the signing and the provider are all reached after
 * the answer is written. These tests hold the answer and the work apart and
 * watch what happens in between.
 */

type AfterTask = () => Promise<void> | void

interface AfterState {
  tasks: AfterTask[]
  failOnRegister: boolean
}

interface AccountRow {
  id: string
  email: string
  fullName: string
  language?: string | null
}

interface TenantRow {
  id: string
  slug: string
  name: string
  status: string
}

interface UserRow {
  id: string
  email: string
  fullName: string
  accountId: string | null
  tenantId: string
  isActive: boolean
}

// `after` is captured, never run: every test decides when the deferred work
// of the routes happens, and whether it happens at all.
jest.mock('next/server', () => {
  const actual = jest.requireActual<typeof import('next/server')>('next/server')
  const state: AfterState = { tasks: [], failOnRegister: false }

  const after = jest.fn((task: AfterTask) => {
    if (state.failOnRegister) {
      throw new Error('`after` was called outside a request scope.')
    }
    state.tasks.push(task)
  })

  return { ...actual, after, __afterState: state }
})

/**
 * The trace of the work that depends on the recipient.
 *
 * Every double of the test pushes its name here, so a test can tell a
 * request that did nothing from a request that looked something up.
 */
const events: string[] = []

/** The request the doubles answer for. */
let lastRequest: { email: string; tenantSlug?: string } = { email: '' }

/** The rows of the doubles, and the failures they raise. */
let mockAccount: AccountRow | null = null
let mockAccountError: Error | null = null
let mockTenant: TenantRow | null = null
let mockTenantError: Error | null = null
let mockUser: UserRow | null = null
let mockUserError: Error | null = null
let mockLinkedAccount: AccountRow | null = null

/** The failure of the signing, when the test asks for one. */
let signError: Error | null = null

/**
 * The failure of a query, with the arguments of the query.
 *
 * The real failure of the driver carries the arguments of the query in its
 * message, and those arguments are the address of the recipient and the slug
 * of the company.
 */
class DrizzleQueryError extends Error {
  cause: { code: string }

  constructor(query: string, params: unknown[]) {
    super(`Failed query: ${query}\nparams: ${params}`)
    this.cause = { code: '42P01' }
  }
}

/**
 * The reservations of the allowance, counted while the route answers.
 *
 * The count proves that the allowance is reserved by the handler, before the
 * answer is written, and not inside the deferred work.
 */
const mockReserveCalls: string[] = []

jest.mock('@/lib/db', () => {
  // The queries of the routes filter in SQL, so the doubles apply the same
  // filters to the rows of the test: the company by its slug and its state,
  // the member by its address, its company and its state.
  const accountsFindFirst = jest.fn(async () => {
    events.push('accounts.lookup')
    if (mockAccountError) throw mockAccountError
    const row = mockAccount
    if (!row) return null
    if (row.email !== lastRequest.email) return null
    return row
  })

  const tenantsFindFirst = jest.fn(async () => {
    events.push('tenants.lookup')
    if (mockTenantError) throw mockTenantError
    const row = mockTenant
    if (!row) return null
    if (row.slug !== lastRequest.tenantSlug) return null
    if (row.status !== 'active') return null
    return row
  })

  let currentTenantId: string | null = null

  const usersFindFirst = jest.fn(async () => {
    events.push('users.lookup')
    if (mockUserError) throw mockUserError
    const row = mockUser
    if (!row) return null
    if (row.email !== lastRequest.email) return null
    if (row.tenantId !== currentTenantId) return null
    if (row.isActive !== true) return null
    return row
  })

  const withTenant = jest.fn(
    async (ctx: { tenantId: string }, cb: (tx: unknown) => Promise<unknown>) => {
      events.push('withTenant')
      currentTenantId = ctx.tenantId
      return cb({ query: { users: { findFirst: usersFindFirst } } })
    },
  )

  const select = jest.fn(() => {
    events.push('accounts.select')
    const chain: Record<string, unknown> = {}
    chain.from = jest.fn(() => chain)
    chain.where = jest.fn(() => chain)
    chain.limit = jest.fn(async () => (mockLinkedAccount ? [mockLinkedAccount] : []))
    chain.then = (
      resolve: (value: unknown[]) => unknown,
      reject: (reason: unknown) => unknown,
    ) => Promise.resolve(mockLinkedAccount ? [mockLinkedAccount] : []).then(resolve, reject)
    return chain
  })

  return {
    db: {
      query: {
        accounts: { findFirst: accountsFindFirst },
        tenants: { findFirst: tenantsFindFirst },
      },
      select,
    },
    withTenant,
  }
})

// `jose` ships an ES module the CommonJS runtime of Jest cannot load, and
// the recovery routes only sign a token they never read back.
jest.mock('jose', () => {
  class MockSignJWT {
    private payload: Record<string, unknown>

    constructor(payload: Record<string, unknown>) {
      this.payload = { ...payload }
    }

    setProtectedHeader() {
      return this
    }

    setAudience(audience: string) {
      this.payload.aud = audience
      return this
    }

    setIssuedAt() {
      return this
    }

    setExpirationTime() {
      return this
    }

    async sign() {
      events.push('sign')
      if (signError) throw signError
      return 'test-token'
    }
  }

  return { SignJWT: MockSignJWT }
})

jest.mock('@/lib/ai/error-logger', () => ({
  logError: jest.fn(),
}))

// The allowance is real, and every reservation is counted, so a test can see
// when the route reserves it: inside the handler, or inside the deferred
// work that runs after the answer.
jest.mock('@/lib/auth/forgot-password-attempts', () => {
  const actual = jest.requireActual<
    typeof import('@/lib/auth/forgot-password-attempts')
  >('@/lib/auth/forgot-password-attempts')

  return {
    ...actual,
    createForgotPasswordAttempts: (
      options?: Parameters<typeof actual.createForgotPasswordAttempts>[0],
    ) => {
      const instance = actual.createForgotPasswordAttempts(options)
      return {
        reserve: (key: string, now: number) => {
          mockReserveCalls.push(key)
          return instance.reserve(key, now)
        },
        cleanup: instance.cleanup,
        size: instance.size,
      }
    },
  }
})

jest.mock('@/lib/email/system-email', () => {
  const actual = jest.requireActual<typeof import('@/lib/email/system-email')>(
    '@/lib/email/system-email',
  )
  return {
    ...actual,
    sendSystemEmail: jest.fn(async () => ({ dev: true })),
  }
})

import { NextRequest } from 'next/server'
import { POST as accountForgotPasswordPost } from '@/app/api/auth/forgot-password/route'
import { POST as staffForgotPasswordPost } from '@/app/api/auth/staff-forgot-password/route'

const afterState = (
  jest.requireMock<{ __afterState: AfterState }>('next/server')
).__afterState
const mockSendSystemEmail = jest.requireMock<
  typeof import('@/lib/email/system-email')
>('@/lib/email/system-email').sendSystemEmail as jest.Mock
const mockLogError = jest.requireMock<
  typeof import('@/lib/ai/error-logger')
>('@/lib/ai/error-logger').logError as jest.Mock

process.env.NEXTAUTH_SECRET = 'test-only-nextauth-secret-for-jest'
process.env.NEXTAUTH_URL = 'https://app.example.com'

const ACCOUNT_URL = 'http://localhost/api/auth/forgot-password'
const STAFF_URL = 'http://localhost/api/auth/staff-forgot-password'

const ACCOUNT_SUCCESS = {
  success: true,
  message: "If an account exists with that email, we've sent password reset instructions.",
}

const STAFF_SUCCESS = {
  success: true,
  message: "If a staff account exists with that email, we've sent password reset instructions.",
}

const TENANT_ID = '22222222-2222-4222-8222-111111111111'
const OTHER_TENANT_ID = '33333333-3333-4333-8333-333333333333'
const TENANT_SLUG = 'shop'

/** A promise the test settles by hand. */
interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason: unknown) => void
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function post(
  url: string,
  body: { email: string; tenantSlug?: string; locale?: string },
): NextRequest {
  // The schema normalizes the address before the route sees it, so the
  // doubles answer for the normalized address too.
  lastRequest = { email: body.email.trim().toLowerCase(), tenantSlug: body.tenantSlug }
  return new NextRequest(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/** Run every deferred task the routes registered, and report a rejection. */
async function runDeferredWork(): Promise<void> {
  const tasks = afterState.tasks.splice(0, afterState.tasks.length)
  for (const task of tasks) {
    await expect(task()).resolves.toBeUndefined()
  }
}

describe('the public recovery routes', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    events.length = 0
    afterState.tasks.length = 0
    afterState.failOnRegister = false
    lastRequest = { email: '' }
    mockAccount = null
    mockAccountError = null
    mockTenant = null
    mockTenantError = null
    mockUser = null
    mockUserError = null
    mockLinkedAccount = null
    signError = null
    mockReserveCalls.length = 0
    mockSendSystemEmail.mockReset()
    mockSendSystemEmail.mockImplementation(async () => {
      events.push('email')
      return { dev: true }
    })
  })

  describe('the recovery of an account', () => {
    test('the answer is written before the account is looked up', async () => {
      mockAccount = { id: 'acc-1', email: 'first@example.com', fullName: 'Owner' }

      const response = await accountForgotPasswordPost(
        post(ACCOUNT_URL, { email: 'first@example.com' })
      )

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual(ACCOUNT_SUCCESS)
      expect(events).toEqual([])
      expect(mockSendSystemEmail).not.toHaveBeenCalled()
      expect(afterState.tasks).toHaveLength(1)
    })

    test('the account of the request receives the instructions when the deferred work runs', async () => {
      mockAccount = { id: 'acc-1', email: 'delivered@example.com', fullName: 'Owner' }

      await accountForgotPasswordPost(post(ACCOUNT_URL, { email: 'delivered@example.com' }))
      await runDeferredWork()

      expect(events).toEqual(['accounts.lookup', 'sign', 'email'])
      expect(mockSendSystemEmail).toHaveBeenCalledTimes(1)
      const [payload] = mockSendSystemEmail.mock.calls[0] as [{ to: string; text: string }]
      expect(payload.to).toBe('delivered@example.com')
      expect(payload.text).toContain('https://app.example.com/reset-password?token=')
    })

    test('an address that owns no account receives the same answer and no mail', async () => {
      mockAccount = null

      const response = await accountForgotPasswordPost(
        post(ACCOUNT_URL, { email: 'nobody@example.com' })
      )

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual(ACCOUNT_SUCCESS)
      expect(events).toEqual([])

      await runDeferredWork()

      expect(events).toEqual(['accounts.lookup'])
      expect(mockSendSystemEmail).not.toHaveBeenCalled()
    })

    test('the address of the request is normalized before the allowance counts it', async () => {
      mockAccount = { id: 'acc-1', email: 'mixed@example.com', fullName: 'Owner' }

      const response = await accountForgotPasswordPost(
        post(ACCOUNT_URL, { email: 'Mixed@Example.com' })
      )

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual(ACCOUNT_SUCCESS)

      await runDeferredWork()

      expect(mockSendSystemEmail).toHaveBeenCalledTimes(1)
      const [payload] = mockSendSystemEmail.mock.calls[0] as [{ to: string }]
      expect(payload.to).toBe('mixed@example.com')
    })

    test('a refused attempt of the allowance receives the same answer and no work', async () => {
      mockAccount = { id: 'acc-1', email: 'refused@example.com', fullName: 'Owner' }

      for (let i = 0; i < 3; i++) {
        const response = await accountForgotPasswordPost(
          post(ACCOUNT_URL, { email: 'refused@example.com' })
        )
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual(ACCOUNT_SUCCESS)
      }
      await runDeferredWork()
      expect(mockSendSystemEmail).toHaveBeenCalledTimes(3)

      events.length = 0
      const refused = await accountForgotPasswordPost(
        post(ACCOUNT_URL, { email: 'refused@example.com' })
      )

      expect(refused.status).toBe(200)
      expect(await refused.json()).toEqual(ACCOUNT_SUCCESS)
      expect(events).toEqual([])
      expect(afterState.tasks).toHaveLength(1)

      await runDeferredWork()

      expect(events).toEqual([])
      expect(mockSendSystemEmail).toHaveBeenCalledTimes(3)
    })

    test('a failure of the lookup is reported inside the deferred work', async () => {
      mockAccountError = new Error('the database is away')

      const response = await accountForgotPasswordPost(
        post(ACCOUNT_URL, { email: 'lookup-error@example.com' })
      )

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual(ACCOUNT_SUCCESS)

      await expect(runDeferredWork()).resolves.toBeUndefined()

      expect(mockLogError).toHaveBeenCalledTimes(1)
      expect(mockSendSystemEmail).not.toHaveBeenCalled()
    })

    test('a failure of the lookup is logged without the address of the recipient', async () => {
      const email = 'leaking@example.com'
      mockAccountError = new DrizzleQueryError(
        'select "id" from "accounts" where "accounts"."email" = $1',
        [email],
      )

      const response = await accountForgotPasswordPost(post(ACCOUNT_URL, { email }))

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual(ACCOUNT_SUCCESS)

      await expect(runDeferredWork()).resolves.toBeUndefined()

      expect(mockLogError).toHaveBeenCalledTimes(1)
      const logged = mockLogError.mock.calls[0][1] as Error & { code?: string }
      expect(logged.message).toContain('recovery processing failed')
      expect(logged.name).toBe('DrizzleQueryError')
      expect(logged.code).toBe('42P01')
      expect(logged.message).not.toContain(email)
      expect(logged.stack ?? '').not.toContain(email)
      expect(logged.stack ?? '').not.toContain('Failed query')
      expect(logged.stack ?? '').not.toContain('params:')
    })

    test('a failure of the signing is reported inside the deferred work', async () => {
      mockAccount = { id: 'acc-1', email: 'signing-error@example.com', fullName: 'Owner' }
      signError = new Error('the token cannot be signed')

      const response = await accountForgotPasswordPost(
        post(ACCOUNT_URL, { email: 'signing-error@example.com' })
      )

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual(ACCOUNT_SUCCESS)

      await expect(runDeferredWork()).resolves.toBeUndefined()

      expect(mockLogError).toHaveBeenCalledTimes(1)
      expect(mockSendSystemEmail).not.toHaveBeenCalled()
    })

    test('a failure of the provider is reported inside the deferred work', async () => {
      mockAccount = { id: 'acc-1', email: 'provider-error@example.com', fullName: 'Owner' }
      mockSendSystemEmail.mockImplementation(async () => {
        events.push('email')
        throw new Error('the provider is away')
      })

      const response = await accountForgotPasswordPost(
        post(ACCOUNT_URL, { email: 'provider-error@example.com' })
      )

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual(ACCOUNT_SUCCESS)

      await expect(runDeferredWork()).resolves.toBeUndefined()

      expect(mockLogError).toHaveBeenCalledTimes(1)
    })

    test('the answer is written before a provider that never answers', async () => {
      mockAccount = { id: 'acc-1', email: 'never@example.com', fullName: 'Owner' }
      const provider = createDeferred<{ dev: boolean }>()
      mockSendSystemEmail.mockImplementation(() => {
        events.push('email')
        return provider.promise
      })

      const response = await accountForgotPasswordPost(
        post(ACCOUNT_URL, { email: 'never@example.com' })
      )

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual(ACCOUNT_SUCCESS)
      expect(mockSendSystemEmail).not.toHaveBeenCalled()

      const task = afterState.tasks[0]
      const settled = task()
      provider.resolve({ dev: true })
      await expect(settled).resolves.toBeUndefined()
    })

    test('the answer is written before a provider that takes two seconds', async () => {
      jest.useFakeTimers()
      try {
        mockAccount = { id: 'acc-1', email: 'slow@example.com', fullName: 'Owner' }
        mockSendSystemEmail.mockImplementation(() => {
          events.push('email')
          return new Promise<{ dev: boolean }>((resolve) => {
            setTimeout(() => resolve({ dev: true }), 2000)
          })
        })

        const response = await accountForgotPasswordPost(
          post(ACCOUNT_URL, { email: 'slow@example.com' })
        )

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual(ACCOUNT_SUCCESS)
        expect(mockSendSystemEmail).not.toHaveBeenCalled()

        const task = afterState.tasks[0]
        const settled = task()
        await jest.advanceTimersByTimeAsync(2000)
        await expect(settled).resolves.toBeUndefined()

        expect(mockSendSystemEmail).toHaveBeenCalledTimes(1)
      } finally {
        jest.useRealTimers()
      }
    })
  })

  describe('the recovery of a member of a company', () => {
    test('the answer is written before the company is looked up', async () => {
      mockTenant = { id: TENANT_ID, slug: TENANT_SLUG, name: 'Shop', status: 'active' }
      mockUser = {
        id: 'user-1',
        email: 'first-staff@example.com',
        fullName: 'Cashier',
        accountId: null,
        tenantId: TENANT_ID,
        isActive: true,
      }

      const response = await staffForgotPasswordPost(
        post(STAFF_URL, { email: 'first-staff@example.com', tenantSlug: TENANT_SLUG })
      )

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual(STAFF_SUCCESS)
      expect(events).toEqual([])
      expect(mockSendSystemEmail).not.toHaveBeenCalled()
      expect(afterState.tasks).toHaveLength(1)
    })

    test('a company that does not exist receives the same answer and no work', async () => {
      mockTenant = null

      const response = await staffForgotPasswordPost(
        post(STAFF_URL, { email: 'no-company@example.com', tenantSlug: TENANT_SLUG })
      )

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual(STAFF_SUCCESS)
      expect(events).toEqual([])

      await runDeferredWork()

      expect(events).toEqual(['tenants.lookup'])
      expect(mockSendSystemEmail).not.toHaveBeenCalled()
    })

    test('a company that is not active receives the same answer and no work', async () => {
      mockTenant = { id: TENANT_ID, slug: TENANT_SLUG, name: 'Shop', status: 'inactive' }

      const response = await staffForgotPasswordPost(
        post(STAFF_URL, { email: 'inactive-company@example.com', tenantSlug: TENANT_SLUG })
      )

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual(STAFF_SUCCESS)

      await runDeferredWork()

      expect(events).toEqual(['tenants.lookup'])
      expect(mockSendSystemEmail).not.toHaveBeenCalled()
    })

    test('a member that does not exist receives the same answer and no mail', async () => {
      mockTenant = { id: TENANT_ID, slug: TENANT_SLUG, name: 'Shop', status: 'active' }
      mockUser = null

      const response = await staffForgotPasswordPost(
        post(STAFF_URL, { email: 'no-member@example.com', tenantSlug: TENANT_SLUG })
      )

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual(STAFF_SUCCESS)

      await runDeferredWork()

      expect(events).toEqual(['tenants.lookup', 'withTenant', 'users.lookup'])
      expect(mockSendSystemEmail).not.toHaveBeenCalled()
    })

    test('a member that is not active receives the same answer and no mail', async () => {
      mockTenant = { id: TENANT_ID, slug: TENANT_SLUG, name: 'Shop', status: 'active' }
      mockUser = {
        id: 'user-1',
        email: 'inactive-member@example.com',
        fullName: 'Cashier',
        accountId: null,
        tenantId: TENANT_ID,
        isActive: false,
      }

      const response = await staffForgotPasswordPost(
        post(STAFF_URL, { email: 'inactive-member@example.com', tenantSlug: TENANT_SLUG })
      )

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual(STAFF_SUCCESS)

      await runDeferredWork()

      expect(mockSendSystemEmail).not.toHaveBeenCalled()
    })

    test('a member of another company receives the same answer and no mail', async () => {
      mockTenant = { id: TENANT_ID, slug: TENANT_SLUG, name: 'Shop', status: 'active' }
      mockUser = {
        id: 'user-1',
        email: 'other-company@example.com',
        fullName: 'Cashier',
        accountId: null,
        tenantId: OTHER_TENANT_ID,
        isActive: true,
      }

      const response = await staffForgotPasswordPost(
        post(STAFF_URL, { email: 'other-company@example.com', tenantSlug: TENANT_SLUG })
      )

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual(STAFF_SUCCESS)

      await runDeferredWork()

      expect(mockSendSystemEmail).not.toHaveBeenCalled()
    })

    test('a member without an account receives the instructions of the company', async () => {
      mockTenant = { id: TENANT_ID, slug: TENANT_SLUG, name: 'Shop', status: 'active' }
      mockUser = {
        id: 'user-1',
        email: 'staff-only@example.com',
        fullName: 'Cashier',
        accountId: null,
        tenantId: TENANT_ID,
        isActive: true,
      }

      await staffForgotPasswordPost(
        post(STAFF_URL, { email: 'staff-only@example.com', tenantSlug: TENANT_SLUG })
      )
      await runDeferredWork()

      expect(events).toEqual([
        'tenants.lookup',
        'withTenant',
        'users.lookup',
        'sign',
        'email',
      ])
      expect(mockSendSystemEmail).toHaveBeenCalledTimes(1)
      const [payload] = mockSendSystemEmail.mock.calls[0] as [{ to: string; text: string }]
      expect(payload.to).toBe('staff-only@example.com')
      expect(payload.text).toContain(
        `https://app.example.com/c/${TENANT_SLUG}/forgot-password?token=`,
      )
    })

    test('a member with an account receives the guidance of the account and no token', async () => {
      mockTenant = { id: TENANT_ID, slug: TENANT_SLUG, name: 'Shop', status: 'active' }
      mockUser = {
        id: 'user-1',
        email: 'linked@example.com',
        fullName: 'Manager',
        accountId: 'acc-1',
        tenantId: TENANT_ID,
        isActive: true,
      }
      mockLinkedAccount = { id: 'acc-1', email: 'linked@example.com', fullName: 'Manager' }

      await staffForgotPasswordPost(
        post(STAFF_URL, { email: 'linked@example.com', tenantSlug: TENANT_SLUG })
      )
      await runDeferredWork()

      expect(events).toEqual([
        'tenants.lookup',
        'withTenant',
        'users.lookup',
        'accounts.select',
        'email',
      ])
      expect(mockSendSystemEmail).toHaveBeenCalledTimes(1)
      const [payload] = mockSendSystemEmail.mock.calls[0] as [{ to: string; text: string }]
      expect(payload.to).toBe('linked@example.com')
      expect(payload.text).toContain('https://app.example.com/forgot-password')
      expect(payload.text).not.toContain('token=')
    })

    test('a refused attempt of the allowance receives the same answer and no work', async () => {
      mockTenant = { id: TENANT_ID, slug: TENANT_SLUG, name: 'Shop', status: 'active' }
      mockUser = {
        id: 'user-1',
        email: 'refused-staff@example.com',
        fullName: 'Cashier',
        accountId: null,
        tenantId: TENANT_ID,
        isActive: true,
      }

      for (let i = 0; i < 3; i++) {
        const response = await staffForgotPasswordPost(
          post(STAFF_URL, { email: 'refused-staff@example.com', tenantSlug: TENANT_SLUG })
        )
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual(STAFF_SUCCESS)
      }
      await runDeferredWork()
      expect(mockSendSystemEmail).toHaveBeenCalledTimes(3)

      events.length = 0
      const refused = await staffForgotPasswordPost(
        post(STAFF_URL, { email: 'refused-staff@example.com', tenantSlug: TENANT_SLUG })
      )

      expect(refused.status).toBe(200)
      expect(await refused.json()).toEqual(STAFF_SUCCESS)
      expect(events).toEqual([])
      expect(afterState.tasks).toHaveLength(1)

      await runDeferredWork()

      expect(events).toEqual([])
      expect(mockSendSystemEmail).toHaveBeenCalledTimes(3)
    })

    test('the allowance of a member is the allowance of the company of the request', async () => {
      mockTenant = { id: TENANT_ID, slug: TENANT_SLUG, name: 'Shop', status: 'active' }
      mockUser = {
        id: 'user-1',
        email: 'shared-staff@example.com',
        fullName: 'Cashier',
        accountId: null,
        tenantId: TENANT_ID,
        isActive: true,
      }

      for (let i = 0; i < 4; i++) {
        await staffForgotPasswordPost(
          post(STAFF_URL, { email: 'shared-staff@example.com', tenantSlug: TENANT_SLUG })
        )
      }
      await runDeferredWork()

      expect(mockSendSystemEmail).toHaveBeenCalledTimes(3)

      // The same address in another company has its own allowance.
      mockTenant = {
        id: OTHER_TENANT_ID,
        slug: 'other',
        name: 'Other',
        status: 'active',
      }
      mockUser = {
        id: 'user-2',
        email: 'shared-staff@example.com',
        fullName: 'Cashier',
        accountId: null,
        tenantId: OTHER_TENANT_ID,
        isActive: true,
      }

      await staffForgotPasswordPost(
        post(STAFF_URL, { email: 'shared-staff@example.com', tenantSlug: 'other' })
      )
      await runDeferredWork()

      expect(mockSendSystemEmail).toHaveBeenCalledTimes(4)
    })

    test('a failure of the lookup is reported inside the deferred work', async () => {
      mockTenantError = new Error('the database is away')

      const response = await staffForgotPasswordPost(
        post(STAFF_URL, { email: 'lookup-error-staff@example.com', tenantSlug: TENANT_SLUG })
      )

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual(STAFF_SUCCESS)

      await expect(runDeferredWork()).resolves.toBeUndefined()

      expect(mockLogError).toHaveBeenCalledTimes(1)
      expect(mockSendSystemEmail).not.toHaveBeenCalled()
    })

    test('a failure of the member lookup is reported inside the deferred work', async () => {
      mockTenant = { id: TENANT_ID, slug: TENANT_SLUG, name: 'Shop', status: 'active' }
      mockUserError = new Error('the member cannot be read')

      const response = await staffForgotPasswordPost(
        post(STAFF_URL, { email: 'member-error-staff@example.com', tenantSlug: TENANT_SLUG })
      )

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual(STAFF_SUCCESS)

      await expect(runDeferredWork()).resolves.toBeUndefined()

      expect(mockLogError).toHaveBeenCalledTimes(1)
      expect(mockSendSystemEmail).not.toHaveBeenCalled()
    })

    test('a failure of the company lookup is logged without the slug of the company', async () => {
      mockTenantError = new DrizzleQueryError(
        'select "id" from "tenants" where "tenants"."slug" = $1',
        [TENANT_SLUG],
      )

      const response = await staffForgotPasswordPost(
        post(STAFF_URL, { email: 'leaking-staff@example.com', tenantSlug: TENANT_SLUG })
      )

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual(STAFF_SUCCESS)

      await expect(runDeferredWork()).resolves.toBeUndefined()

      expect(mockLogError).toHaveBeenCalledTimes(1)
      const logged = mockLogError.mock.calls[0][1] as Error & { code?: string }
      expect(logged.message).toContain('recovery processing failed')
      expect(logged.name).toBe('DrizzleQueryError')
      expect(logged.code).toBe('42P01')
      expect(logged.message).not.toContain(TENANT_SLUG)
      expect(logged.stack ?? '').not.toContain(TENANT_SLUG)
      expect(logged.stack ?? '').not.toContain('Failed query')
      expect(logged.stack ?? '').not.toContain('params:')
    })

    test('a failure of the member lookup is logged without the address of the recipient', async () => {
      mockTenant = { id: TENANT_ID, slug: TENANT_SLUG, name: 'Shop', status: 'active' }
      mockUserError = new DrizzleQueryError(
        'select "id" from "users" where "users"."email" = $1 and "users"."tenant_id" = $2',
        ['leaking-staff@example.com', TENANT_ID],
      )

      const response = await staffForgotPasswordPost(
        post(STAFF_URL, { email: 'leaking-staff@example.com', tenantSlug: TENANT_SLUG })
      )

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual(STAFF_SUCCESS)

      await expect(runDeferredWork()).resolves.toBeUndefined()

      expect(mockLogError).toHaveBeenCalledTimes(1)
      const logged = mockLogError.mock.calls[0][1] as Error & { code?: string }
      expect(logged.message).not.toContain('leaking-staff@example.com')
      expect(logged.stack ?? '').not.toContain('leaking-staff@example.com')
    })

    test('a failure of the signing is reported inside the deferred work', async () => {
      mockTenant = { id: TENANT_ID, slug: TENANT_SLUG, name: 'Shop', status: 'active' }
      mockUser = {
        id: 'user-1',
        email: 'signing-error-staff@example.com',
        fullName: 'Cashier',
        accountId: null,
        tenantId: TENANT_ID,
        isActive: true,
      }
      signError = new Error('the token cannot be signed')

      const response = await staffForgotPasswordPost(
        post(STAFF_URL, { email: 'signing-error-staff@example.com', tenantSlug: TENANT_SLUG })
      )

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual(STAFF_SUCCESS)

      await expect(runDeferredWork()).resolves.toBeUndefined()

      expect(mockLogError).toHaveBeenCalledTimes(1)
      expect(mockSendSystemEmail).not.toHaveBeenCalled()
    })

    test('a failure of the provider is reported inside the deferred work', async () => {
      mockTenant = { id: TENANT_ID, slug: TENANT_SLUG, name: 'Shop', status: 'active' }
      mockUser = {
        id: 'user-1',
        email: 'provider-error-staff@example.com',
        fullName: 'Cashier',
        accountId: null,
        tenantId: TENANT_ID,
        isActive: true,
      }
      mockSendSystemEmail.mockImplementation(async () => {
        events.push('email')
        throw new Error('the provider is away')
      })

      const response = await staffForgotPasswordPost(
        post(STAFF_URL, { email: 'provider-error-staff@example.com', tenantSlug: TENANT_SLUG })
      )

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual(STAFF_SUCCESS)

      await expect(runDeferredWork()).resolves.toBeUndefined()

      expect(mockLogError).toHaveBeenCalledTimes(1)
    })

    test('the answer is written before a provider that takes two seconds', async () => {
      jest.useFakeTimers()
      try {
        mockTenant = { id: TENANT_ID, slug: TENANT_SLUG, name: 'Shop', status: 'active' }
        mockUser = {
          id: 'user-1',
          email: 'slow-staff@example.com',
          fullName: 'Cashier',
          accountId: null,
          tenantId: TENANT_ID,
          isActive: true,
        }
        mockSendSystemEmail.mockImplementation(() => {
          events.push('email')
          return new Promise<{ dev: boolean }>((resolve) => {
            setTimeout(() => resolve({ dev: true }), 2000)
          })
        })

        const response = await staffForgotPasswordPost(
          post(STAFF_URL, { email: 'slow-staff@example.com', tenantSlug: TENANT_SLUG })
        )

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual(STAFF_SUCCESS)
        expect(mockSendSystemEmail).not.toHaveBeenCalled()

        const task = afterState.tasks[0]
        const settled = task()
        await jest.advanceTimersByTimeAsync(2000)
        await expect(settled).resolves.toBeUndefined()

        expect(mockSendSystemEmail).toHaveBeenCalledTimes(1)
      } finally {
        jest.useRealTimers()
      }
    })
  })

  describe('the behaviour the two routes share', () => {
    test('a request that is not valid never reaches the deferred work', async () => {
      const response = await accountForgotPasswordPost(
        new NextRequest(ACCOUNT_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email: 'not-an-address' }),
        })
      )

      expect(response.status).toBe(400)
      expect(afterState.tasks).toHaveLength(0)
      expect(events).toEqual([])
    })

    test('a runtime without a request scope still answers the same way', async () => {
      afterState.failOnRegister = true
      mockAccount = { id: 'acc-1', email: 'no-scope@example.com', fullName: 'Owner' }

      const response = await accountForgotPasswordPost(
        post(ACCOUNT_URL, { email: 'no-scope@example.com' })
      )

      expect(response.status).toBe(200)
      expect(await response.json()).toEqual(ACCOUNT_SUCCESS)
      expect(mockLogError).toHaveBeenCalledTimes(1)
      expect(mockSendSystemEmail).not.toHaveBeenCalled()
    })

    test('ten requests for one address reserve the allowance before the answers and deliver exactly three messages', async () => {
      mockAccount = { id: 'acc-1', email: 'busy@example.com', fullName: 'Owner' }

      // The ten requests are answered first, and no deferred work runs yet.
      for (let i = 0; i < 10; i++) {
        const response = await accountForgotPasswordPost(
          post(ACCOUNT_URL, { email: 'busy@example.com' })
        )
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual(ACCOUNT_SUCCESS)
      }

      expect(afterState.tasks).toHaveLength(10)
      expect(mockSendSystemEmail).not.toHaveBeenCalled()

      // The allowance was reserved by the handler, before the answers were
      // written: the reservations are counted, and none of them belongs to the
      // deferred work.
      expect(mockReserveCalls).toHaveLength(10)
      expect(mockReserveCalls.every((key) => key === 'busy@example.com')).toBe(true)

      // The deferred work runs one task after the other: the first three
      // deliver, the seven others deliver nothing.
      const tasks = afterState.tasks.splice(0, afterState.tasks.length)
      const deliveries: number[] = []
      for (const task of tasks) {
        await task()
        deliveries.push(mockSendSystemEmail.mock.calls.length)
      }

      expect(deliveries).toEqual([1, 2, 3, 3, 3, 3, 3, 3, 3, 3])
      expect(mockSendSystemEmail).toHaveBeenCalledTimes(3)
      expect(mockReserveCalls).toHaveLength(10)
    })

    test('the addresses that differ only in their case share one allowance', async () => {
      mockAccount = { id: 'acc-1', email: 'casevariant@example.com', fullName: 'Owner' }

      for (let i = 0; i < 3; i++) {
        const response = await accountForgotPasswordPost(
          post(ACCOUNT_URL, { email: 'CaseVariant@Example.com' })
        )
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual(ACCOUNT_SUCCESS)
      }
      for (let i = 0; i < 3; i++) {
        const response = await accountForgotPasswordPost(
          post(ACCOUNT_URL, { email: 'casevariant@example.com' })
        )
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual(ACCOUNT_SUCCESS)
      }

      // One identity, one allowance: the two spellings share their key.
      expect(mockReserveCalls).toEqual([
        'casevariant@example.com',
        'casevariant@example.com',
        'casevariant@example.com',
        'casevariant@example.com',
        'casevariant@example.com',
        'casevariant@example.com',
      ])

      await runDeferredWork()

      expect(mockSendSystemEmail).toHaveBeenCalledTimes(3)
    })

    test('ten requests for one member of a company reserve the allowance before the answers and deliver exactly three messages', async () => {
      mockTenant = { id: TENANT_ID, slug: TENANT_SLUG, name: 'Shop', status: 'active' }
      mockUser = {
        id: 'user-1',
        email: 'busy-staff@example.com',
        fullName: 'Cashier',
        accountId: null,
        tenantId: TENANT_ID,
        isActive: true,
      }

      // The ten requests are answered first, and no deferred work runs yet.
      for (let i = 0; i < 10; i++) {
        const response = await staffForgotPasswordPost(
          post(STAFF_URL, { email: 'busy-staff@example.com', tenantSlug: TENANT_SLUG })
        )
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual(STAFF_SUCCESS)
      }

      expect(afterState.tasks).toHaveLength(10)
      expect(mockSendSystemEmail).not.toHaveBeenCalled()

      // The allowance was reserved by the handler, before the answers were
      // written: the reservations are counted, and none of them belongs to the
      // deferred work.
      expect(mockReserveCalls).toHaveLength(10)
      expect(
        mockReserveCalls.every(
          (key) => key === `busy-staff@example.com:${TENANT_SLUG}`
        )
      ).toBe(true)

      // The deferred work runs one task after the other: the first three
      // deliver, the seven others deliver nothing.
      const tasks = afterState.tasks.splice(0, afterState.tasks.length)
      const deliveries: number[] = []
      for (const task of tasks) {
        await task()
        deliveries.push(mockSendSystemEmail.mock.calls.length)
      }

      expect(deliveries).toEqual([1, 2, 3, 3, 3, 3, 3, 3, 3, 3])
      expect(mockSendSystemEmail).toHaveBeenCalledTimes(3)
      expect(mockReserveCalls).toHaveLength(10)
    })
  })
})
