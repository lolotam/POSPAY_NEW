/** @jest-environment node */
import { validatePunch } from '../punch-policy'
import { checkLocation, loadArea } from '../location'
jest.mock('../location')
import { admitAttendance } from '../rate-limit'
import { authorizeAttendance, hasRecordedEndpoint } from '../access'
import { verifyToken } from '../token'
import { coordinateWindow, validateWindow } from '../windows'
import type { TenantDb } from '@/lib/db/tenant-context'
import { randomUUID } from 'node:crypto'
jest.mock('server-only', () => ({}), { virtual: true })

jest.mock('../access', () => ({
  ...jest.requireActual('../access'), authorizeAttendance: jest.fn(), hasRecordedEndpoint: jest.fn(),
}))
jest.mock('../rate-limit')
jest.mock('../windows')
jest.mock('../token')

const actorId = randomUUID()
const subjectId = randomUUID()
const tenantId = randomUUID()
const branchId = randomUUID()
const tx = {} as TenantDb
const session = { user:{ id:actorId,tenantId } }
const base = { session,actorId,subjectId,branchId,action:'clock_in' as const }
const manual = { ...base,source:'manual' as const }
const qr = { ...base,subjectId:actorId,source:'qr' as const,token:'opaque' }
const recordedAt = new Date('2026-12-12T20:05:00Z')
const window = { recordedAt, windowStart:0,windowEnd:30,windowSeconds:30 as const,
  zones:{ branchTimeZone:'Asia/Dubai', tenantTimeZone:'Asia/Kuwait' } }
const onVerified = jest.fn()

beforeEach(() => {
  jest.resetAllMocks()
  jest.mocked(loadArea).mockResolvedValue({ latitude: 1, longitude: 2, radiusM: 100, version: 9 })
  jest.mocked(checkLocation).mockReturnValue(null)
  jest.mocked(authorizeAttendance).mockResolvedValue({ ok:true,branchTimeZone:'Asia/Dubai',tenantTimeZone:'Asia/Kuwait',
    actor:{ id:actorId,accountId:null,membershipId:null } })
  jest.mocked(coordinateWindow).mockResolvedValue(window)
  jest.mocked(validateWindow).mockResolvedValue(window)
  jest.mocked(verifyToken).mockReturnValue({ ...window,v:1,purpose:'attendance',kid:'first',branchId,tenantId })
})

test.each([qr,manual])('independent admission is recorder specific ($source)', async input => {
  const refusal = { ok:false as const,code:'RATE_LIMITED',status:429,headers:{ 'Retry-After':'3' } }
  jest.mocked(admitAttendance).mockResolvedValue(refusal)
  expect(await validatePunch({ ...input,stage:'admit' })).toEqual(refusal)
  expect(admitAttendance).toHaveBeenCalledWith(session,input.source === 'qr' ? 'attendance-scan':'attendance-correction')
  expect(authorizeAttendance).not.toHaveBeenCalled()
  expect(checkLocation).not.toHaveBeenCalled()
})

test.each([qr,manual])('authorization only checks access ($source)', async input => {
  expect(await validatePunch({ ...input, tx, stage: 'authorize' })).toEqual({ ok: true })
  expect(loadArea).not.toHaveBeenCalled()
  expect(checkLocation).not.toHaveBeenCalled()
})

test.each([qr,manual])('reauthorize before any window changes ($source)', async input => {
  const denied = { ok:false as const,status:403,code:'BRANCH_FORBIDDEN' }
  jest.mocked(authorizeAttendance).mockResolvedValue(denied)
  expect(await validatePunch({ ...input,tx,stage:'write',onVerified })).toEqual(denied)
  expect(coordinateWindow).not.toHaveBeenCalled()
  expect(validateWindow).not.toHaveBeenCalled()
  expect(onVerified).not.toHaveBeenCalled()
})

test.each(['clock_in','clock_out'] as const)('new QR %s checks challenge and retained window', async action => {
  const reading = { latitude: 1, longitude: 2, accuracyM: 30, observedAt: recordedAt.toISOString() }
  const ctx = { ...qr,tx,action,stage:'write' as const,onVerified,reading }
  expect(await validatePunch(ctx)).toEqual({ ok:true })
  expect(verifyToken).toHaveBeenCalled()
  expect(validateWindow).toHaveBeenCalled()
  expect(coordinateWindow).not.toHaveBeenCalled()
  expect(jest.mocked(loadArea).mock.invocationCallOrder[0]).toBeGreaterThan(jest.mocked(validateWindow).mock.invocationCallOrder[0])
  expect(checkLocation).toHaveBeenCalledWith(expect.objectContaining({ version: 9 }), reading, recordedAt)
  expect(onVerified).toHaveBeenCalledWith({ occurredAt: recordedAt, recordedAt, timeZone: 'Asia/Dubai',
    windowStart: 0, windowEnd: 30, windowSeconds: 30, signingKeyId: 'first', tokenVersion: 1, areaVersion: 9 })
  jest.mocked(checkLocation).mockReturnValue('OUTSIDE_AREA')
  expect(await validatePunch(ctx)).toEqual({ ok: false, code: 'OUTSIDE_AREA', status: 403 })
  jest.mocked(validateWindow).mockRejectedValueOnce(new Error('QR_EXPIRED'))
  expect(await validatePunch(ctx)).toMatchObject({ code: 'QR_EXPIRED' })
  expect(checkLocation).toHaveBeenCalledTimes(2)
  jest.mocked(verifyToken).mockImplementation(() => { throw new Error('INVALID_QR') })
  expect(await validatePunch(ctx)).toEqual({ ok:false,code:'INVALID_QR',status:400 })
  expect(onVerified).toHaveBeenCalledTimes(1)
})

test.each([
  ['2026-12-12T19:59:59.999Z','CORRECTION_OUTSIDE_BUSINESS_DAY'],
  ['2026-12-12T20:05:00.001Z','CORRECTION_IN_FUTURE'],
])('manual effective instant %s',async (instant,code) => {
  expect(await validatePunch({ ...manual,tx,stage:'write',occurredAt:new Date(instant),onVerified }))
    .toEqual({ ok:false,code,status:422 })
  expect(onVerified).not.toHaveBeenCalled()
})

test('manual shared window without signing and inclusive local midnight',async () => {
  const occurredAt = new Date('2026-12-12T20:00:00Z')
  expect(await validatePunch({ ...manual,tx,stage:'write',occurredAt,onVerified })).toEqual({ ok:true })
  expect(coordinateWindow).toHaveBeenCalled()
  expect(verifyToken).not.toHaveBeenCalled()
  expect(onVerified).toHaveBeenCalledWith(expect.objectContaining({ occurredAt, recordedAt, areaVersion: null }))
  expect(checkLocation).not.toHaveBeenCalled()
})

test.each([qr,manual])('authorized replay checks stored identity without time or signing ($source)',async input => {
  jest.mocked(hasRecordedEndpoint).mockResolvedValue(true)
  const stored = { tenantId,branchId,subjectId:input.subjectId,actorId,action:input.action,attendanceId:randomUUID() }
  const ctx = { ...input,tx,stage:'replay' as const,stored }
  expect(await validatePunch(ctx)).toEqual({ ok:true })
  expect(authorizeAttendance).toHaveBeenCalled()
  expect(hasRecordedEndpoint).toHaveBeenCalledWith(tx,expect.objectContaining({ subjectId:input.subjectId }),stored.attendanceId)
  expect(loadArea).not.toHaveBeenCalled()
  expect(checkLocation).not.toHaveBeenCalled()
  jest.mocked(hasRecordedEndpoint).mockResolvedValue(false)
  expect(await validatePunch(ctx)).toEqual({ ok:false,code:'REPLAY_FORBIDDEN',status:403 })
  expect(await validatePunch({ ...ctx,stored:{ ...stored,subjectId:randomUUID() } }))
    .toEqual({ ok:false,code:'REPLAY_FORBIDDEN',status:403 })
  expect(coordinateWindow).not.toHaveBeenCalled()
  expect(verifyToken).not.toHaveBeenCalled()
})
