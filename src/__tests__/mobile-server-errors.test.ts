/** @jest-environment node */

import { inspect } from 'node:util'
import type { IncomingMessage, ServerResponse } from 'node:http'

const MOBILE_HOST = 'api.pospay.test'
const WEB_HOST = 'alpha.pospay.test'
const SESSION_PATH = '/api/mobile/session'
const BRANCH_PATH = '/api/mobile/branch'

type RequestListener = (req: IncomingMessage, res: ServerResponse) => Promise<void> | void
type FailureResponse = Pick<ServerResponse, 'headersSent' | 'writeHead' | 'end' | 'destroy'>
type HandleMobileRequestFailure = (res: FailureResponse) => void

let capturedRequestListener: RequestListener | undefined
let resolveServerReady: (() => void) | undefined
const serverReady = new Promise<void>((resolve) => {
  resolveServerReady = resolve
})

const mockNextHandle = jest.fn<Promise<void>, [IncomingMessage, ServerResponse]>()
const mockLogError = jest.fn()

jest.mock('next/dist/server/node-environment', () => ({}))
jest.mock('dotenv/config', () => ({}))

jest.mock('http', () => {
  const actual = jest.requireActual<typeof import('http')>('http')
  return {
    ...actual,
    createServer: jest.fn((listener: RequestListener) => {
      capturedRequestListener = listener
      resolveServerReady?.()
      return {
        on: jest.fn(),
        listen: jest.fn(),
        close: jest.fn((cb?: () => void) => cb?.()),
      }
    }),
  }
})

jest.mock('next', () => ({
  __esModule: true,
  default: jest.fn(() => ({
    prepare: jest.fn().mockResolvedValue(undefined),
    getRequestHandler: () => mockNextHandle,
    getUpgradeHandler: () => jest.fn(),
  })),
}))

jest.mock('@/lib/ai/error-logger', () => ({
  logError: (...args: unknown[]) => mockLogError(...args),
}))

jest.mock('@/lib/db/login-checks', () => ({
  verifyDatabaseLogins: jest.fn().mockResolvedValue(undefined),
}))

jest.mock('@/lib/websocket/server', () => ({
  wsManager: {
    init: jest.fn(),
    setScopeLoader: jest.fn(),
    setAccountSessionLoader: jest.fn(),
    setResourceBranchLoader: jest.fn(),
    addSSEClient: jest.fn(),
    removeSSEClient: jest.fn(),
    handleUpgrade: jest.fn(),
    broadcastToUser: jest.fn(),
    broadcastToTenant: jest.fn(),
    shutdown: jest.fn(),
  },
}))

jest.mock('@/lib/websocket/internal-user-scope', () => ({
  handleInternalUserScopeChanged: jest.fn().mockResolvedValue(false),
}))

jest.mock('@/lib/security/internal-secret', () => ({
  isValidInternalSecret: jest.fn(() => false),
}))

jest.mock('@/lib/db/tenant-context', () => ({
  withTenant: jest.fn(),
  withoutTenant: jest.fn(),
}))

jest.mock('@/lib/db/system-tenant', () => ({
  systemTenant: jest.fn(),
}))

jest.mock('@/lib/auth/roles', () => ({
  hasPermission: jest.fn(() => false),
}))

jest.mock('@/lib/auth/account-session-version', () => ({
  readAccountSessionState: jest.fn(),
}))

jest.mock('@/lib/db/schema', () => ({
  accountTenants: {},
  customRoles: {},
  rolePermissionOverrides: {},
  insuranceEstimates: {},
  users: {},
  warehouses: {},
  workOrders: {},
}))

jest.mock('@/lib/branches/scope', () => ({
  emptyScope: jest.fn(() => ({})),
  loadBranchScope: jest.fn(),
}))

interface MinimalFailureResponse {
  headersSent: boolean
  writeHead: jest.Mock
  end: jest.Mock
  destroy: jest.Mock
}

interface MockResponse extends MinimalFailureResponse {
  statusCode: number
  write: jest.Mock
}

function createMockRequest(options: {
  url: string
  host?: string
  method?: string
  headers?: Record<string, string>
}): IncomingMessage {
  const headers: Record<string, string | undefined> = {
    ...(options.host !== undefined ? { host: options.host } : {}),
    ...options.headers,
  }
  return {
    url: options.url,
    method: options.method ?? 'GET',
    headers,
    on: jest.fn(),
  } as unknown as IncomingMessage
}

function createMockResponse(headersSent = false): MockResponse {
  return {
    headersSent,
    statusCode: 200,
    writeHead: jest.fn(function (this: MockResponse) {
      this.headersSent = true
      return this
    }),
    write: jest.fn(() => true),
    end: jest.fn().mockReturnThis(),
    destroy: jest.fn().mockReturnThis(),
  }
}

function createMinimalFailureResponse(headersSent = false): MinimalFailureResponse {
  return {
    headersSent,
    writeHead: jest.fn(function (this: MinimalFailureResponse) {
      this.headersSent = true
      return this
    }),
    end: jest.fn().mockReturnThis(),
    destroy: jest.fn().mockReturnThis(),
  }
}

function normalizeWriteHeadCall(call: unknown[]): {
  status: number
  headers: Record<string, string>
} {
  const status = call[0] as number
  const rawHeaders = (typeof call[1] === 'string' ? call[2] : call[1]) as
    | Record<string, string | number | readonly string[]>
    | undefined
  const headers: Record<string, string> = {}
  if (rawHeaders && typeof rawHeaders === 'object') {
    for (const [key, value] of Object.entries(rawHeaders)) {
      headers[key.toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value)
    }
  }
  return { status, headers }
}

function expectMobileUnavailable503(
  res: Pick<MockResponse, 'writeHead' | 'end' | 'destroy'>,
  forbiddenBodyTokens: string[] = [],
) {
  expect(res.writeHead).toHaveBeenCalledTimes(1)
  const { status, headers } = normalizeWriteHeadCall(res.writeHead.mock.calls[0])
  expect(status).toBe(503)
  expect(headers['content-type']).toMatch(/^application\/json\b/i)
  expect(headers['cache-control']).toMatch(/\bprivate\b/i)
  expect(headers['cache-control']).toMatch(/\bno-store\b/i)
  expect(headers['set-cookie']).toBeUndefined()

  expect(res.end).toHaveBeenCalledTimes(1)
  const rawBody = res.end.mock.calls[0][0]
  const bodyText = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody ?? '')
  expect(JSON.parse(bodyText)).toEqual({ error: 'VALIDATION_UNAVAILABLE' })
  for (const token of forbiddenBodyTokens) {
    expect(bodyText).not.toContain(token)
  }

  expect(res.destroy).not.toHaveBeenCalled()
}

function expectPartialResponseTerminated(
  res: Pick<MockResponse, 'writeHead' | 'end' | 'destroy'> & { write?: jest.Mock },
) {
  expect(res.writeHead).not.toHaveBeenCalled()
  if (res.write) expect(res.write).not.toHaveBeenCalled()
  expect(res.end).not.toHaveBeenCalled()
  expect(res.destroy).toHaveBeenCalledTimes(1)
}

function serializeConsoleCalls(spies: jest.SpyInstance[]): { rawArgs: unknown[]; text: string } {
  const rawArgs: unknown[] = []
  const parts: string[] = []
  for (const spy of spies) {
    for (const call of spy.mock.calls) {
      for (const arg of call) {
        rawArgs.push(arg)
        if (arg instanceof Error) {
          parts.push(`${arg.name}: ${arg.message}\n${arg.stack ?? ''}`)
        }
        parts.push(inspect(arg, { depth: 6, showHidden: true, getters: true }))
      }
    }
  }
  return { rawArgs, text: parts.join('\n') }
}

const originalEnv = {
  MOBILE_API_HOST: process.env.MOBILE_API_HOST,
  DATABASE_URL: process.env.DATABASE_URL,
  INTERNAL_API_SECRET: process.env.INTERNAL_API_SECRET,
}

function captureProcessListeners() {
  return {
    uncaughtException: new Set(process.listeners('uncaughtException')),
    unhandledRejection: new Set(process.listeners('unhandledRejection')),
    SIGTERM: new Set(process.listeners('SIGTERM')),
    SIGINT: new Set(process.listeners('SIGINT')),
  }
}

function restoreProcessListeners(snapshot: ReturnType<typeof captureProcessListeners>) {
  for (const listener of process.listeners('uncaughtException')) {
    if (!snapshot.uncaughtException.has(listener)) {
      process.removeListener('uncaughtException', listener)
    }
  }
  for (const listener of process.listeners('unhandledRejection')) {
    if (!snapshot.unhandledRejection.has(listener)) {
      process.removeListener('unhandledRejection', listener)
    }
  }
  for (const listener of process.listeners('SIGTERM')) {
    if (!snapshot.SIGTERM.has(listener)) {
      process.removeListener('SIGTERM', listener)
    }
  }
  for (const listener of process.listeners('SIGINT')) {
    if (!snapshot.SIGINT.has(listener)) {
      process.removeListener('SIGINT', listener)
    }
  }
}

let initialListeners: ReturnType<typeof captureProcessListeners>
const createdTimers: ReturnType<typeof setInterval>[] = []

let handleMobileRequestFailure: HandleMobileRequestFailure | undefined

beforeAll(async () => {
  initialListeners = captureProcessListeners()

  process.env.MOBILE_API_HOST = MOBILE_HOST
  process.env.DATABASE_URL = 'postgres://stub.invalid/pospay_test'
  process.env.INTERNAL_API_SECRET = 'test-internal-secret'

  const realSetInterval = global.setInterval
  const setIntervalSpy = jest
    .spyOn(global, 'setInterval')
    .mockImplementation(((...args: Parameters<typeof setInterval>) => {
      const timer = realSetInterval(...args)
      createdTimers.push(timer)
      return timer
    }) as typeof setInterval)

  const initLogSpy = jest.spyOn(console, 'log').mockImplementation(() => {})
  const initWarnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})

  try {
    const ingressPath = '@/lib/mobile/ingress'
    const ingress = (await import(ingressPath)) as {
      handleMobileRequestFailure?: HandleMobileRequestFailure
    }
    handleMobileRequestFailure = ingress.handleMobileRequestFailure

    // A local Next build leaves server.js beside the source, ahead of .ts in Jest resolution.
    const serverPath = '../../server.ts'
    await import(serverPath)
    await serverReady
  } finally {
    setIntervalSpy.mockRestore()
    initLogSpy.mockRestore()
    initWarnSpy.mockRestore()
  }
})

afterAll(() => {
  for (const timer of createdTimers) {
    clearInterval(timer)
  }

  restoreProcessListeners(initialListeners)

  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

describe('T007 mobile ingress failure helper (handleMobileRequestFailure)', () => {
  let consoleSpies: jest.SpyInstance[]

  beforeEach(() => {
    process.env.MOBILE_API_HOST = MOBILE_HOST
    mockLogError.mockReset()
    consoleSpies = [
      jest.spyOn(console, 'error').mockImplementation(() => {}),
      jest.spyOn(console, 'warn').mockImplementation(() => {}),
      jest.spyOn(console, 'log').mockImplementation(() => {}),
      jest.spyOn(console, 'info').mockImplementation(() => {}),
      jest.spyOn(console, 'debug').mockImplementation(() => {}),
    ]
  })

  afterEach(() => {
    for (const spy of consoleSpies) spy.mockRestore()
  })

  it('writes 503 private no-store VALIDATION_UNAVAILABLE JSON when headers have not been sent', () => {
    expect(typeof handleMobileRequestFailure).toBe('function')

    const res = createMinimalFailureResponse(false)
    handleMobileRequestFailure!(res)

    expectMobileUnavailable503(res)
    expect(mockLogError).not.toHaveBeenCalled()
  })

  it('terminates a partial response via destroy() without a second write when headersSent is true', () => {
    expect(typeof handleMobileRequestFailure).toBe('function')

    const res = createMinimalFailureResponse(true)
    handleMobileRequestFailure!(res)

    expectPartialResponseTerminated(res)
    expect(mockLogError).not.toHaveBeenCalled()
  })
})

describe('T007 server.ts mobile catch guard vs web error handling', () => {
  let consoleSpies: jest.SpyInstance[]

  beforeEach(() => {
    process.env.MOBILE_API_HOST = MOBILE_HOST
    mockNextHandle.mockReset()
    mockLogError.mockReset()
    consoleSpies = [
      jest.spyOn(console, 'error').mockImplementation(() => {}),
      jest.spyOn(console, 'warn').mockImplementation(() => {}),
      jest.spyOn(console, 'log').mockImplementation(() => {}),
      jest.spyOn(console, 'info').mockImplementation(() => {}),
      jest.spyOn(console, 'debug').mockImplementation(() => {}),
    ]
  })

  afterEach(() => {
    for (const spy of consoleSpies) spy.mockRestore()
  })

  it('responds 503 private no-store JSON and never logs exception, secret, URL, headers or query for an admitted mobile request', async () => {
    expect(capturedRequestListener).toBeDefined()

    const secretBearer = 'SECRET_MOBILE_BEARER_TOKEN_98765'
    const secretCookie = 'SECRET_BROWSER_COOKIE_54321'
    const secretHeader = 'SECRET_CUSTOM_HEADER_VALUE_24680'
    const secretQuery = 'SECRET_QUERY_TOKEN_13579'
    const rawExceptionSecret = 'RAW_DB_SECRET_PASSWORD_112233'
    const thrownError = new Error(`Unhandled failure: ${rawExceptionSecret}`)

    mockNextHandle.mockRejectedValueOnce(thrownError)

    const req = createMockRequest({
      url: `${BRANCH_PATH}?tenantId=11111111-1111-4111-8111-111111111111&branchId=22222222-2222-4222-8222-222222222222&debug=${secretQuery}`,
      host: MOBILE_HOST,
      method: 'GET',
      headers: {
        authorization: `Bearer ${secretBearer}`,
        cookie: `next-auth.session-token=${secretCookie}`,
        'x-pospay-mobile-version': '1',
        'x-secret-trace': secretHeader,
      },
    })
    const res = createMockResponse(false)

    await capturedRequestListener!(req, res as unknown as ServerResponse)

    expectMobileUnavailable503(res, [
      rawExceptionSecret,
      secretBearer,
      secretCookie,
      secretHeader,
      secretQuery,
      BRANCH_PATH,
      MOBILE_HOST,
    ])
    expect(mockLogError).not.toHaveBeenCalled()

    const { rawArgs, text } = serializeConsoleCalls(consoleSpies)
    for (const arg of rawArgs) {
      expect(arg).not.toBe(thrownError)
      expect(arg instanceof Error).toBe(false)
    }
    for (const forbidden of [
      rawExceptionSecret,
      secretBearer,
      secretCookie,
      secretHeader,
      secretQuery,
      BRANCH_PATH,
      MOBILE_HOST,
      'authorization',
      'x-secret-trace',
      '11111111-1111-4111-8111-111111111111',
      '22222222-2222-4222-8222-222222222222',
    ]) {
      expect(text).not.toContain(forbidden)
    }
  })

  it('never leaks non-Error thrown secrets on an admitted mobile request', async () => {
    expect(capturedRequestListener).toBeDefined()

    const rawThrownSecret = { token: 'NON_ERROR_SECRET_TOKEN_777', password: 'RAW_PASSWORD_888' }
    mockNextHandle.mockRejectedValueOnce(rawThrownSecret)

    const req = createMockRequest({
      url: `${SESSION_PATH}?nonce=SECRET_NONCE_666`,
      host: MOBILE_HOST,
      method: 'POST',
      headers: {
        authorization: 'Bearer SECRET_AUTH_444',
        'x-pospay-mobile-version': '1',
      },
    })
    const res = createMockResponse(false)

    await capturedRequestListener!(req, res as unknown as ServerResponse)

    expectMobileUnavailable503(res, ['NON_ERROR_SECRET_TOKEN_777', 'RAW_PASSWORD_888'])
    expect(mockLogError).not.toHaveBeenCalled()

    const { rawArgs, text } = serializeConsoleCalls(consoleSpies)
    for (const arg of rawArgs) {
      expect(arg).not.toBe(rawThrownSecret)
    }
    for (const forbidden of [
      'NON_ERROR_SECRET_TOKEN_777',
      'RAW_PASSWORD_888',
      'SECRET_NONCE_666',
      'SECRET_AUTH_444',
      SESSION_PATH,
      MOBILE_HOST,
    ]) {
      expect(text).not.toContain(forbidden)
    }
  })

  it('terminates a partial mobile response without a second write or secret logging when headersSent is true', async () => {
    expect(capturedRequestListener).toBeDefined()

    const streamSecret = 'STREAM_PARTIAL_FAILURE_SECRET_9090'
    const thrownError = new Error(`Mid-stream explosion: ${streamSecret}`)

    mockNextHandle.mockImplementationOnce(async (_req, res) => {
      ;(res as unknown as MockResponse).headersSent = true
      throw thrownError
    })

    const req = createMockRequest({
      url: `${SESSION_PATH}?canary=PARTIAL_QUERY_SECRET_3030`,
      host: MOBILE_HOST,
      method: 'GET',
      headers: {
        authorization: 'Bearer PARTIAL_BEARER_SECRET_4040',
        'x-pospay-mobile-version': '1',
      },
    })
    const res = createMockResponse(false)

    await capturedRequestListener!(req, res as unknown as ServerResponse)

    expectPartialResponseTerminated(res)
    expect(mockLogError).not.toHaveBeenCalled()

    const { rawArgs, text } = serializeConsoleCalls(consoleSpies)
    for (const arg of rawArgs) {
      expect(arg).not.toBe(thrownError)
      expect(arg instanceof Error).toBe(false)
    }
    for (const forbidden of [
      streamSecret,
      'PARTIAL_QUERY_SECRET_3030',
      'PARTIAL_BEARER_SECRET_4040',
      SESSION_PATH,
      MOBILE_HOST,
    ]) {
      expect(text).not.toContain(forbidden)
    }
  })

  it('keeps mobile error handling when Next mutates req.url and req.headers.host before throwing', async () => {
    expect(capturedRequestListener).toBeDefined()

    const mutationSecret = 'MUTATED_REQ_MOBILE_SECRET_5566'
    const thrownError = new Error(`Failure after Next rewrite: ${mutationSecret}`)

    mockNextHandle.mockImplementationOnce(async (req) => {
      req.url = '/_error?rewritten=1'
      req.headers.host = WEB_HOST
      throw thrownError
    })

    const req = createMockRequest({
      url: `${SESSION_PATH}?trace=ORIGINAL_MOBILE_QUERY_7788`,
      host: MOBILE_HOST,
      method: 'POST',
      headers: {
        authorization: 'Bearer ORIGINAL_MOBILE_BEARER_9900',
        'x-pospay-mobile-version': '1',
      },
    })
    const res = createMockResponse(false)

    await capturedRequestListener!(req, res as unknown as ServerResponse)

    expectMobileUnavailable503(res, [mutationSecret, 'ORIGINAL_MOBILE_QUERY_7788'])
    expect(mockLogError).not.toHaveBeenCalled()

    const { rawArgs, text } = serializeConsoleCalls(consoleSpies)
    for (const arg of rawArgs) {
      expect(arg).not.toBe(thrownError)
      expect(arg instanceof Error).toBe(false)
    }
    for (const forbidden of [
      mutationSecret,
      'ORIGINAL_MOBILE_QUERY_7788',
      'ORIGINAL_MOBILE_BEARER_9900',
      '/_error',
      SESSION_PATH,
      MOBILE_HOST,
      WEB_HOST,
    ]) {
      expect(text).not.toContain(forbidden)
    }
  })

  it('keeps mobile error handling even if Next clears req.url and req.headers.host before throwing', async () => {
    expect(capturedRequestListener).toBeDefined()

    const clearedSecret = 'CLEARED_REQ_MOBILE_SECRET_1212'
    const thrownError = new Error(`Failure after clearing request fields: ${clearedSecret}`)

    mockNextHandle.mockImplementationOnce(async (req) => {
      req.url = undefined
      delete req.headers.host
      throw thrownError
    })

    const req = createMockRequest({
      url: BRANCH_PATH,
      host: MOBILE_HOST,
      method: 'GET',
      headers: {
        authorization: 'Bearer CLEARED_BEARER_3434',
        'x-pospay-mobile-version': '1',
      },
    })
    const res = createMockResponse(false)

    await capturedRequestListener!(req, res as unknown as ServerResponse)

    expectMobileUnavailable503(res, [clearedSecret])
    expect(mockLogError).not.toHaveBeenCalled()

    const { rawArgs, text } = serializeConsoleCalls(consoleSpies)
    for (const arg of rawArgs) {
      expect(arg).not.toBe(thrownError)
      expect(arg instanceof Error).toBe(false)
    }
    expect(text).not.toContain(clearedSecret)
    expect(text).not.toContain('CLEARED_BEARER_3434')
  })

  it('preserves normal web error logging and 500 Internal Server Error response', async () => {
    expect(capturedRequestListener).toBeDefined()

    const webError = new Error('Unexpected web handler failure')
    mockNextHandle.mockRejectedValueOnce(webError)

    const req = createMockRequest({
      url: '/api/sales?tab=open',
      host: WEB_HOST,
      method: 'GET',
    })
    const res = createMockResponse(false)

    await capturedRequestListener!(req, res as unknown as ServerResponse)

    expect(mockLogError).toHaveBeenCalledTimes(1)
    expect(mockLogError).toHaveBeenCalledWith('api-route-handler', webError, {
      path: '/api/sales',
    })
    expect(consoleSpies[0]).toHaveBeenCalledWith('Error handling request:', webError)
    expect(res.statusCode).toBe(500)
    expect(res.end).toHaveBeenCalledWith('Internal Server Error')
    expect(res.writeHead).not.toHaveBeenCalled()
    expect(res.destroy).not.toHaveBeenCalled()
  })

  it('preserves normal web error handling even if Next mutates req to a mobile path before throwing', async () => {
    expect(capturedRequestListener).toBeDefined()

    const webError = new Error('Web error after internal rewrite')
    mockNextHandle.mockImplementationOnce(async (req) => {
      req.url = SESSION_PATH
      req.headers.host = MOBILE_HOST
      throw webError
    })

    const req = createMockRequest({
      url: '/dashboard',
      host: WEB_HOST,
      method: 'GET',
    })
    const res = createMockResponse(false)

    await capturedRequestListener!(req, res as unknown as ServerResponse)

    expect(mockLogError).toHaveBeenCalledTimes(1)
    expect(mockLogError).toHaveBeenCalledWith(
      'api-route-handler',
      webError,
      expect.objectContaining({ path: expect.any(String) }),
    )
    expect(consoleSpies[0]).toHaveBeenCalledWith('Error handling request:', webError)
    expect(res.statusCode).toBe(500)
    expect(res.end).toHaveBeenCalledWith('Internal Server Error')
    expect(res.writeHead).not.toHaveBeenCalled()
    expect(res.destroy).not.toHaveBeenCalled()
  })
})
