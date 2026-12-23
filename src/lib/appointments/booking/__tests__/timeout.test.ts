/** @jest-environment node */
import fs from 'node:fs'
import path from 'node:path'
import { NextResponse } from 'next/server'
import { COMPANY_SCOPE } from '@/lib/branches/scope'
import type { TenantDb, TenantSessionContext } from '@/lib/db/tenant-context'
import { runIdempotentWrite } from '@/lib/idempotency/server'
import { agreeDeposit } from '@/lib/appointments/deposits/collection'
import { lockAppointmentDeposit, writeDepositReceipt } from '@/lib/appointments/deposits/transaction'
import { underGatewayDepositLock } from '@/lib/payments/gateways/tenant-deposit-payment'
import { createBookingChanger } from '../change'
import { createBookingWriter } from '../create'
import {
  BOOKING_LOCK_TIMEOUT_MS,
  BOOKING_STATEMENT_TIMEOUT_MS,
  bookingWriteRouteError,
  createBookingReceiptWriter,
  setBookingLockTimeout,
  setBookingWriteTimeouts,
} from '../http'

const mockWithTenant = jest.fn(async (_ctx: unknown, _work: (tx: TenantDb) => Promise<unknown>) => {
  throw new Error('mockWithTenant not configured')
})

jest.mock('@/lib/auth', () => ({}))
jest.mock('@/lib/db', () => {
  const actual = jest.requireActual<typeof import('@/lib/db')>('@/lib/db')
  return {
    ...actual,
    withTenant: (...args: Parameters<typeof mockWithTenant>) => mockWithTenant(...args),
  }
})
jest.mock('@/lib/appointments/deposits/transaction', () => {
  const actual = jest.requireActual<typeof import('@/lib/appointments/deposits/transaction')>(
    '@/lib/appointments/deposits/transaction',
  )
  return {
    ...actual,
    lockAppointmentDeposit: jest.fn(async () => undefined),
    writeDepositReceipt: jest.fn(async () => NextResponse.json({ ok: true }, { status: 200 })),
  }
})
jest.mock('@/lib/idempotency/server', () => {
  const actual = jest.requireActual<typeof import('@/lib/idempotency/server')>('@/lib/idempotency/server')
  return {
    ...actual,
    runIdempotentWrite: jest.fn(async (_tx: unknown, _input: unknown, work: () => Promise<Response>) => work()),
  }
})

function sqlText(query: unknown): string {
  if (typeof query === 'string') return query
  if (query && typeof query === 'object' && 'queryChunks' in query && Array.isArray(query.queryChunks)) {
    return query.queryChunks.map(chunk => {
      if (typeof chunk === 'string') return chunk
      if (chunk && typeof chunk === 'object' && 'value' in chunk) {
        return Array.isArray(chunk.value) ? chunk.value.join('') : String(chunk.value)
      }
      return ''
    }).join('')
  }
  return String(query)
}

function createFakeDb(selectResults: unknown[][] = []) {
  const executed: string[] = []
  let selectIndex = 0
  const tx = {
    execute: jest.fn(async (query: unknown) => {
      executed.push(sqlText(query))
      return { rows: [] }
    }),
    select: jest.fn(() => {
      const rows = selectResults[selectIndex++] ?? []
      const chain: Record<string, unknown> = {}
      const returnSelf = () => chain
      chain.from = returnSelf
      chain.where = returnSelf
      chain.innerJoin = returnSelf
      chain.leftJoin = returnSelf
      chain.orderBy = returnSelf
      chain.limit = returnSelf
      chain.for = jest.fn(async () => rows)
      chain.then = (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
        Promise.resolve(rows).then(resolve, reject)
      return chain
    }),
  } as unknown as TenantDb
  return { tx, executed }
}

const tenantId = '11111111-1111-4111-8111-111111111111'
const branchId = '22222222-2222-4222-8222-222222222222'
const actorId = '33333333-3333-4333-8333-333333333333'
const staffId = '44444444-4444-4444-8444-444444444444'
const customerId = '55555555-5555-4555-8555-555555555555'
const serviceId = '66666666-6666-4666-8666-666666666666'
const appointmentId = '77777777-7777-4777-8777-777777777777'
const key = '88888888-8888-4888-8888-888888888888'

const session: TenantSessionContext = {
  user: { id: actorId, tenantId, accountId: null },
}
const actor = { id: actorId, membershipId: null, accountId: null }

describe('booking write timeouts (T102 / C4)', () => {
  beforeEach(() => {
    jest.mocked(runIdempotentWrite).mockClear()
    mockWithTenant.mockClear()
    jest.mocked(lockAppointmentDeposit).mockClear()
    jest.mocked(writeDepositReceipt).mockClear()
  })

  it('exports the canonical lock and statement timeout constants', () => {
    expect(BOOKING_LOCK_TIMEOUT_MS).toBe(5000)
    expect(BOOKING_STATEMENT_TIMEOUT_MS).toBe(15000)
  })

  it('keeps setBookingLockTimeout scoped solely to lock_timeout (never statement_timeout)', async () => {
    const { tx, executed } = createFakeDb()
    await setBookingLockTimeout(tx)
    expect(executed).toEqual([`SET LOCAL lock_timeout = '5000ms'`])
    expect(executed.join('\n')).not.toMatch(/statement_timeout/i)
  })

  it('applies both lock_timeout and statement_timeout in setBookingWriteTimeouts and validates overrides', async () => {
    const defaultDb = createFakeDb()
    await setBookingWriteTimeouts(defaultDb.tx)
    expect(defaultDb.executed).toEqual([
      `SET LOCAL lock_timeout = '5000ms'`,
      `SET LOCAL statement_timeout = '15000ms'`,
    ])

    const overrideDb = createFakeDb()
    await setBookingWriteTimeouts(overrideDb.tx, 8000)
    expect(overrideDb.executed).toEqual([
      `SET LOCAL lock_timeout = '5000ms'`,
      `SET LOCAL statement_timeout = '8000ms'`,
    ])

    for (const invalidMs of [0, -5, 15001, 1.5, Number.NaN]) {
      const badDb = createFakeDb()
      await expect(setBookingWriteTimeouts(badDb.tx, invalidMs)).rejects.toThrow()
      expect(badDb.executed).toEqual([])
    }
  })

  it.each(['create', 'move', 'status'] as const)(
    'applies both lock_timeout and statement_timeout for receipt action %s',
    async action => {
      const { tx, executed } = createFakeDb()
      const writeReceipt = createBookingReceiptWriter(async () => true)
      const input = action === 'create'
        ? { action, intent: {} }
        : { action, appointmentId, intent: {} }

      const response = await writeReceipt(
        tx,
        tenantId,
        actor,
        key,
        input,
        {
          scope: COMPANY_SCOPE,
          authorizeReplay: async () => null,
          operationBranch: () => branchId,
        },
        async (_audit, checkPolicy) => {
          await checkPolicy({
            action: 'create',
            proposed: {
              branchId,
              staffUserId: staffId,
              branchZone: 'Asia/Kuwait',
              startsAt: new Date('2026-12-14T09:00:00Z'),
              blockedUntil: new Date('2026-12-14T10:00:00Z'),
              workingMonths: ['2026-12'],
            },
          })
          return NextResponse.json({ ok: true }, { status: 200 })
        },
      )

      expect(response.status).toBe(200)
      expect(executed).toEqual([
        `SET LOCAL lock_timeout = '5000ms'`,
        `SET LOCAL statement_timeout = '15000ms'`,
      ])
    },
  )

  it('excludes buffer from both lock_timeout and statement_timeout in createBookingReceiptWriter', async () => {
    const { tx, executed } = createFakeDb()
    const writeReceipt = createBookingReceiptWriter()

    const response = await writeReceipt(
      tx,
      tenantId,
      actor,
      key,
      { action: 'buffer', itemId: serviceId, intent: { bufferMinutes: 10 } },
      {
        scope: COMPANY_SCOPE,
        authorizeReplay: async () => null,
        operationBranch: () => branchId,
      },
      async () => NextResponse.json({ ok: true }, { status: 200 }),
    )

    expect(response.status).toBe(200)
    expect(executed).toEqual([])
  })

  it('fails closed with 503 BOOKING_POLICY_UNAVAILABLE when write returns 200 without calling checkPolicy', async () => {
    const { tx } = createFakeDb()
    const checkClose = jest.fn(async () => true)
    const writeReceipt = createBookingReceiptWriter(checkClose)

    const response = await writeReceipt(
      tx,
      tenantId,
      actor,
      key,
      { action: 'create', intent: {} },
      {
        scope: COMPANY_SCOPE,
        authorizeReplay: async () => null,
        operationBranch: () => branchId,
      },
      async () => NextResponse.json({ ok: true }, { status: 200 }),
    )

    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ code: 'BOOKING_POLICY_UNAVAILABLE' })
    expect(checkClose).not.toHaveBeenCalled()
  })

  it('fails closed with 503 BOOKING_POLICY_UNAVAILABLE when checkClose returns false', async () => {
    const { tx } = createFakeDb()
    const checkClose = jest.fn(async () => false)
    const writeReceipt = createBookingReceiptWriter(checkClose)

    const response = await writeReceipt(
      tx,
      tenantId,
      actor,
      key,
      { action: 'create', intent: {} },
      {
        scope: COMPANY_SCOPE,
        authorizeReplay: async () => null,
        operationBranch: () => branchId,
      },
      async (_audit, checkPolicy) => {
        const allowed = await checkPolicy({
          action: 'create',
          proposed: {
            branchId,
            staffUserId: staffId,
            branchZone: 'Asia/Kuwait',
            startsAt: new Date('2026-12-14T09:00:00Z'),
            blockedUntil: new Date('2026-12-14T10:00:00Z'),
            workingMonths: ['2026-12'],
          },
        })
        expect(allowed).toBe(false)
        return NextResponse.json({ ok: true }, { status: 200 })
      },
    )

    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ code: 'BOOKING_POLICY_UNAVAILABLE' })
    expect(checkClose).toHaveBeenCalledTimes(1)
  })

  it('applies both timeouts before lock acquisition in createBookingWriter', async () => {
    const { tx, executed } = createFakeDb()
    const authorize = Object.assign(
      jest.fn(async () => ({ actor, scope: COMPANY_SCOPE, canCreate: true })),
      { admit: jest.fn(async () => actor) },
    )
    const write = createBookingWriter(authorize as Parameters<typeof createBookingWriter>[0])

    const response = await write(tx, session, COMPANY_SCOPE, key, {
      branchId,
      customerId,
      staffUserId: staffId,
      serviceItemIds: [serviceId],
      scheduledDate: '2026-12-20',
      scheduledTime: '09:00',
      previewRevision: 'fixture',
    })

    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ code: 'STAFF_UNAVAILABLE' })
    const lockTimeoutIndex = executed.findIndex(q => q.includes(`SET LOCAL lock_timeout = '5000ms'`))
    const statementTimeoutIndex = executed.findIndex(q => q.includes(`SET LOCAL statement_timeout = '15000ms'`))
    const advisoryLockIndex = executed.findIndex(q => /pg_advisory_xact_lock/i.test(q))
    expect(lockTimeoutIndex).toBeGreaterThanOrEqual(0)
    expect(statementTimeoutIndex).toBeGreaterThanOrEqual(0)
    expect(advisoryLockIndex).toBeGreaterThan(lockTimeoutIndex)
    expect(advisoryLockIndex).toBeGreaterThan(statementTimeoutIndex)
  })

  it('applies both timeouts before lock acquisition in createBookingChanger', async () => {
    const bookingRow = {
      id: appointmentId,
      tenantId,
      branchId,
      staffUserId: staffId,
      customerId,
      status: 'scheduled',
      version: 1,
      timeZone: 'Asia/Kuwait',
      scheduledDate: '2026-12-20',
      scheduledTime: '09:00',
      startsAt: new Date('2026-12-20T06:00:00Z'),
      blockedUntil: new Date('2026-12-20T07:00:00Z'),
    }
    const { tx, executed } = createFakeDb([[bookingRow]])
    const authorize = Object.assign(
      jest.fn(async () => ({ actor, scope: COMPANY_SCOPE, canCreate: true })),
      { admit: jest.fn(async () => actor) },
    )
    const change = createBookingChanger(
      authorize as Parameters<typeof createBookingChanger>[0],
      undefined,
      jest.fn(async () => undefined),
    )

    const result = await change(tx, session, COMPANY_SCOPE, appointmentId, key, {
      action: 'status',
      intent: { action: 'confirm', expectedVersion: 1 },
    })

    expect(result.response.status).toBe(409)
    expect(await result.response.json()).toEqual({ code: 'APPOINTMENT_CHANGED' })
    const lockTimeoutIndex = executed.findIndex(q => q.includes(`SET LOCAL lock_timeout = '5000ms'`))
    const statementTimeoutIndex = executed.findIndex(q => q.includes(`SET LOCAL statement_timeout = '15000ms'`))
    const advisoryLockIndex = executed.findIndex(q => /pg_advisory_xact_lock/i.test(q))
    expect(lockTimeoutIndex).toBeGreaterThanOrEqual(0)
    expect(statementTimeoutIndex).toBeGreaterThanOrEqual(0)
    expect(advisoryLockIndex).toBeGreaterThan(lockTimeoutIndex)
    expect(advisoryLockIndex).toBeGreaterThan(statementTimeoutIndex)
  })

  it('executes lock_timeout only (never statement_timeout) in agreeDeposit and underGatewayDepositLock (C4)', async () => {
    const bookingRow = {
      id: appointmentId,
      tenantId,
      branchId,
      staffUserId: staffId,
      customerId,
      status: 'scheduled',
      version: 1,
      timeZone: 'Asia/Kuwait',
      scheduledDate: '2026-12-20',
      scheduledTime: '09:00',
      startsAt: new Date('2026-12-20T06:00:00Z'),
      blockedUntil: new Date('2026-12-20T07:00:00Z'),
    }
    const agreeDb = createFakeDb([[bookingRow]])
    const agreeResponse = await agreeDeposit(agreeDb.tx, session, COMPANY_SCOPE, appointmentId, key, {
      amount: '10.000',
      expectedAppointmentVersion: 1,
    })
    expect(agreeResponse.status).toBe(200)
    expect(agreeDb.executed).toEqual([`SET LOCAL lock_timeout = '5000ms'`])
    expect(agreeDb.executed.join('\n')).not.toMatch(/statement_timeout/i)
    expect(writeDepositReceipt).toHaveBeenCalledTimes(1)

    const depositId = '99999999-9999-4999-8999-999999999999'
    const gatewayDb = createFakeDb([[{ appointmentId }]])
    mockWithTenant.mockImplementationOnce(async (_ctx, work) => work(gatewayDb.tx))
    const callback = jest.fn(async () => 'locked')
    const gatewayResult = await underGatewayDepositLock(tenantId, depositId, callback)
    expect(gatewayResult).toBe('locked')
    expect(gatewayDb.executed).toEqual([`SET LOCAL lock_timeout = '5000ms'`])
    expect(gatewayDb.executed.join('\n')).not.toMatch(/statement_timeout/i)
    expect(lockAppointmentDeposit).toHaveBeenCalledWith(gatewayDb.tx, tenantId, appointmentId)
    expect(callback).toHaveBeenCalledWith(gatewayDb.tx)

    for (const relPath of [
      'src/lib/appointments/deposits/collection.ts',
      'src/lib/payments/gateways/tenant-deposit-payment.ts',
    ]) {
      const source = fs.readFileSync(path.join(process.cwd(), relPath), 'utf8')
      expect(source).toContain('setBookingLockTimeout')
      expect(source).not.toContain('setBookingWriteTimeouts')
      expect(source).not.toContain('statement_timeout')
    }
  })

  it.each(['57014', '55P03'])('maps direct and nested SQLSTATE %s to 503 BOOKING_PAYROLL_CLOSING with private, no-store', async code => {
    for (const error of [
      { code, detail: 'private' },
      new Error('driver wrapper', { cause: { code, detail: 'private' } }),
    ]) {
      const response = bookingWriteRouteError(error)
      expect(response.status).toBe(503)
      expect(response.headers.get('cache-control')).toBe('private, no-store')
      expect(await response.json()).toEqual({ code: 'BOOKING_PAYROLL_CLOSING' })
    }
  })

  it('provides exact localized en and ar messages for errors.BOOKING_PAYROLL_CLOSING', () => {
    const readMessage = (locale: 'en' | 'ar') => {
      const raw = fs.readFileSync(path.join(process.cwd(), `messages/${locale}/serviceAppointments.json`), 'utf8')
      const dict = JSON.parse(raw) as { errors?: Record<string, unknown> }
      const message = dict.errors?.BOOKING_PAYROLL_CLOSING
      expect(typeof message).toBe('string')
      return message as string
    }
    const en = readMessage('en')
    const ar = readMessage('ar')
    expect(en).toBe('Payroll is closing. Try again.')
    expect(ar).toBe('جارٍ إقفال الرواتب. جرّب مرة أخرى.')
  })
})
