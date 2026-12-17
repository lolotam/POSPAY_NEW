/** @jest-environment node */
import { bookingConflict, bookingWriteRouteError } from '../http'
import { bookingAgendaQuerySchema, bookingCreateSchema, bookingStatusSchema } from '@/lib/validation/schemas/service-appointments'

jest.mock('@/lib/auth', () => ({}))

const id = '11111111-1111-4111-8111-111111111111'
const day = new Date().toISOString().slice(0, 10)
const create = {
  branchId: id, customerId: id, staffUserId: id, serviceItemIds: [id, id],
  scheduledDate: day, scheduledTime: '09:00', previewRevision: 'fixture',
}

it('accepts ordered repeat items and rejects forged or impossible booking intent', () => {
  expect(bookingCreateSchema.parse(create)).toEqual(create)
  for (const extra of [{ status: 'scheduled' }, { scheduledDate: '2026-02-29' }, { scheduledTime: '24:00' },
    { offsetMinutes: 840.5 }, { offsetMinutes: -721 }, { serviceItemIds: [] }]) {
    expect(bookingCreateSchema.safeParse({ ...create, ...extra }).success).toBe(false)
  }
  expect(bookingStatusSchema.parse({ action: 'cancel', expectedVersion: 1, reason: '  Cancelled  ' }))
    .toMatchObject({ reason: 'Cancelled' })
})

it('maps only the named reservation exclusion and suppresses driver details', async () => {
  const failure = bookingConflict(new Error('wrapper', { cause: {
    code: '23P01', constraint: 'service_appointments_staff_excl', detail: 'private',
  } }))
  expect(failure?.status).toBe(409)
  expect(await failure?.json()).toEqual({ code: 'STAFF_UNAVAILABLE' })
  expect(bookingConflict({ code: '23P01', constraint: 'different_constraint' })).toBeNull()
})

it.each(['57014', '55P03'])('makes booking writes retryable after SQLSTATE %s', async code => {
  const response = bookingWriteRouteError(new Error('driver wrapper', { cause: { code, detail: 'private' } }))
  expect(response.status).toBe(503)
  expect(await response.json()).toEqual({ code: 'BOOKING_PAYROLL_CLOSING' })
})

it('accepts only strict agenda query fields and caps each page at 50', () => {
  const query = { branchId: id, day, pageSize: '50' }
  expect(bookingAgendaQuerySchema.parse(query)).toEqual({ ...query, pageSize: 50 })
  for (const invalid of [{ pageSize: '51' }, { pageSize: ' 2' }, { pageSize: '2.5' }, { tenantId: id }]) {
    expect(bookingAgendaQuerySchema.safeParse({ ...query, ...invalid }).success).toBe(false)
  }
})
