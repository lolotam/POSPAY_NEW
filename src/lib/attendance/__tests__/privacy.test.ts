/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { fixture, login, request, result, scan } from '../test-support/routes'
import { authWithCompany } from '@/lib/auth'
import { POST as clock } from '@/app/api/attendance/clock/route'
import { GET as area, PUT as saveArea } from '@/app/api/attendance/area/route'
import { POST as display } from '@/app/api/attendance/display-token/route'
import { GET as settings, PUT as configure } from '@/app/api/attendance/settings/route'
import { GET as select, POST as correct } from '@/app/api/attendance/manager-correction/route'
import { GET as status } from '@/app/api/my/attendance/route'
import { GET as navigation } from '@/app/api/my/attendance/navigation/route'
import { failure } from '../http'
import { refuse } from '../access'
import { reading, seedAreas } from '../test-support/attendance-controls'
import { hashRequest } from '@/lib/idempotency/server'

afterEach(() => { jest.restoreAllMocks() })

test.each([clock, display, settings, configure, select, correct, status, navigation, area, saveArea])(
  'authentication and unexpected errors are private for handler %#', async handler => {
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {})
    const secret = randomUUID()
    jest.mocked(authWithCompany).mockResolvedValueOnce(null).mockRejectedValueOnce(new Error(secret))
    await result(await handler(request('GET')), 401)
    const body = await result(await handler(request('GET')), 503)
    expect(body.code).toBe('SERVICE_UNAVAILABLE')
    expect(JSON.stringify([body, errors.mock.calls])).not.toContain(secret)
  })

test('operational events have fixed classifications only, even for an unknown error', () => {
  const log = jest.spyOn(console, 'info').mockImplementation(() => {})
  for (const [code, status] of [['INVALID_QR', 400], ['WINDOW_ALREADY_USED', 409], ['BRANCH_FORBIDDEN', 403],
    ['RATE_LIMITED', 429], ['SIGNING_UNAVAILABLE', 503], [randomUUID(), 503]] as const) {
    failure(refuse(code, status))
  }
  expect(log.mock.calls).toEqual(['invalid_qr', 'window_reuse', 'denied', 'throttled', 'signing_failure', 'unavailable']
    .map(event => ['[attendance]', event]))
})

test('only the display response holds a token. Retry bodies and diagnostics omit private evidence', async () => {
  const { a, pg } = fixture
  const info = jest.spyOn(console, 'info').mockImplementation(() => {})
  const reason = randomUUID()
  const branchId = a.branchId
  login(a, a.manager)
  const { token, ...presentation } = await result(await display(request('POST', { branchId })))
  expect(token).toMatch(/^AQ1\./)
  const options = await result(await select(request('GET', undefined, undefined, '?branchId=' + branchId)))
  const correction = { action: 'clock_in', branchId, employeeUserId: a.employee, reason }
  const key = randomUUID()
  const submit = () => correct(request('POST', correction, key))
  const first = await result(await submit())
  const again = await result(await submit())
  expect(again).toEqual(first)
  login(a)
  const personal = await result(await status(request('GET')))
  login(a, a.colleague)
  await seedAreas(pg, a)
  const fix = { ...reading(), latitude: 1.0001234567, accuracyM: 18.123456 }
  const scanKey = randomUUID()
  const punch = await result(await clock(scan({ branchId, token }, undefined, scanKey, fix)))
  const receipt = await pg.query('SELECT * FROM idempotency_keys WHERE tenant_id=$1 AND key=$2', [a.tenantId, scanKey])
  expect(receipt.rows).toMatchObject([{ request_hash: hashRequest('attendance.clock.v1', { branchId },
    { branchId, token, action: 'clock_in' }), route_resources: { branchId } }])
  const audit = await pg.query('SELECT * FROM activity_logs WHERE tenant_id=$1', [a.tenantId])
  expect(JSON.stringify([receipt.rows, audit.rows, punch, info.mock.calls]))
    .not.toMatch(/1\.0001234567|18\.123456|latitude|longitude|accuracyM|observedAt|reading/)
  const stored = await pg.query('SELECT response_body FROM idempotency_keys WHERE tenant_id=$1', [a.tenantId])
  expect(stored.rows).toHaveLength(2)
  const serialized = JSON.stringify([presentation, options, first, again, personal, punch, stored.rows, info.mock.calls])
  for (const value of [token, reason, a.manager, key, ...Object.values<string>(JSON.parse(process.env.ATTENDANCE_QR_HMAC_KEYS!))]) {
    expect(serialized.includes(value)).toBe(false)
  }
  expect(info).toHaveBeenCalledWith('[attendance]', 'replay')
})

test('scanner and attendance UI have no frame upload, location, storage, analytics or reporting sinks', () => {
  const dir = 'src/components/attendance/'
  const page = readFileSync('src/app/c/[slug]/attendance/page.tsx', 'utf8')
  const submission = readFileSync(dir + 'submission.ts', 'utf8')
  const display = readFileSync('src/app/c/(presentation)/[slug]/attendance/display/page.tsx', 'utf8')
  expect(page.match(/\.watchPosition\(/g)).toHaveLength(1)
  expect(page).toContain('.clearWatch(')
  expect(page).not.toMatch(/getCurrentPosition|setPending\(.*reading/)
  expect(display + submission).not.toMatch(/geolocation|watchPosition/)
  expect(page + submission + display).not.toMatch(/localStorage|sessionStorage|indexedDB|sendBeacon|MediaRecorder|toDataURL|toBlob|console\.|captureException|reportError|analytics\.|postMessage|BroadcastChannel/)
  for (const name of readdirSync(dir).filter(name => /^Attendance.*\.tsx$/.test(name))) {
    const source = readFileSync(dir + name, 'utf8')
    expect(source).not.toMatch(/localStorage|sessionStorage|indexedDB|sendBeacon|geolocation|MediaRecorder|toDataURL|toBlob|console\.|captureException|reportError|analytics\.|postMessage|BroadcastChannel/)
    if (name === 'AttendanceScanner.tsx') expect(source).not.toMatch(/fetch\(|XMLHttpRequest|WebSocket|FormData/)
  }
})
