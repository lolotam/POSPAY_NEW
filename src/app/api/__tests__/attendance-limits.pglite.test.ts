/** @jest-environment node */
import { randomUUID } from 'node:crypto'
import ar from '../../../../messages/ar/staff.json'
import en from '../../../../messages/en/staff.json'
import { controls } from '@/lib/attendance/test-support/attendance-controls'
import { fixture, login, request, result } from '@/lib/attendance/test-support/routes'
import { GET as results } from '../attendance/results/route'
import { GET as personalResults } from '../my/attendance/results/route'
import { GET as roster, POST as publish } from '../attendance/roster/route'
import { GET as personalRoster } from '../my/attendance/roster/route'
import { GET as shifts } from '../attendance/shifts/route'
import { POST as preview } from '../attendance/roster/preview/route'

const employees: string[] = []
const dates = { from: '2028-01-01', weekdays: [1, 2, 3, 4, 5, 6, 7] }
let batch: { action: string; branchId: string; definitionId: string; definitionVersion: number }

beforeAll(async () => {
  const { pg, a } = fixture
  await controls(pg, a)
  const definition = await pg.query<{ id: string }>('SELECT id FROM attendance_shift_definitions WHERE tenant_id=$1', [a.tenantId])
  batch = { action: 'publish', branchId: a.branchId, definitionId: definition.rows[0].id, definitionVersion: 1 }
  for (let i = 0; i < 101; i++) employees.push(await a.person('cashier', a.branchId, 'active'))
  await pg.exec('SET ROLE app_user')
  login(a, a.manager)
}, 120000)

const query = (params: Record<string, string>) => request('GET', undefined, undefined, '?' + new URLSearchParams(params))
const plan = async (intent: object) => result(await preview(request('POST', intent)))
type Limit = keyof typeof en.attendance.limits

async function expectLimit(route: typeof preview, req: ReturnType<typeof request>, code: Limit, limit: number, locale: 'en' | 'ar') {
  req.cookies.set('pp_locale', locale)
  const template = (locale === 'ar' ? ar : en).attendance.limits[code]
  expect(template).toContain('{limit}')
  expect(template).toMatch(locale === 'ar' ? /[ء-ي]/ : /[A-Za-z]/)
  expect(await result(await route(req), 400)).toEqual({ code, limit, error: template.replace('{limit}', String(limit)) })
}

async function rejectBatch(intent: object, code: Limit, limit: number) {
  await expectLimit(preview, request('POST', intent), code, limit, 'ar')
  await expectLimit(publish, request('POST', { ...intent, previewRevision: 'a'.repeat(64) }, randomUUID()), code, limit, 'en')
}

test('accepts 366 inclusive days and refuses 367 before weekday filtering', async () => {
  const intent = { ...batch, ...dates, to: '2028-12-31', userIds: [employees[0]] }
  expect((await plan(intent)).occurrences).toHaveLength(366)
  const over = { from: intent.from, to: '2029-01-01', branchId: batch.branchId }
  await rejectBatch({ ...intent, ...over, weekdays: [1] }, 'ROSTER_DAY_LIMIT', 366)
  for (const read of [roster, personalRoster, results, personalResults]) {
    await expectLimit(read, query(over), 'ROSTER_DAY_LIMIT', 366, 'en')
  }
})

test('accepts 100 employees and refuses 101', async () => {
  const intent = { ...batch, date: '2028-02-01', userIds: employees.slice(0, 100) }
  expect((await plan(intent)).occurrences).toHaveLength(100)
  await rejectBatch({ ...intent, userIds: employees }, 'ROSTER_EMPLOYEE_LIMIT', 100)
})

test('accepts 1000 assignments (8 × 125) and refuses 1001 (7 × 143)', async () => {
  const intent = { ...batch, ...dates, to: '2028-05-04', userIds: employees.slice(0, 8) }
  expect((await plan(intent)).occurrences).toHaveLength(1000)
  await rejectBatch({ ...intent, to: '2028-05-22', userIds: employees.slice(0, 7) }, 'ROSTER_ASSIGNMENT_LIMIT', 1000)
})

test('accepts 50 results per page, keeps the next row accessible and refuses 51', async () => {
  const range = { from: '2029-01-01', to: '2029-02-20', branchId: batch.branchId }
  const intent = { ...batch, ...range, weekdays: dates.weekdays, userIds: [fixture.a.employee] }
  const { previewRevision } = await plan(intent)
  await result(await publish(request('POST', { ...intent, previewRevision }, randomUUID())))
  const params = { ...range, pageSize: '50' }
  const first = await result(await results(query(params)))
  expect(first.rows).toHaveLength(50)
  expect((await result(await results(query({ ...params, cursor: first.nextCursor })))).rows).toHaveLength(1)
  expect((await result(await roster(query({ ...range, pageSize: '2' })))).occurrences).toHaveLength(2)
  for (const read of [results, personalResults, roster, personalRoster, shifts]) {
    const filter = read === shifts ? { branchId: range.branchId } : range
    for (const locale of ['ar', 'en'] as const) {
      await expectLimit(read, query({ ...filter, pageSize: '51' }), 'ATTENDANCE_PAGE_SIZE_LIMIT', 50, locale)
    }
  }
})
