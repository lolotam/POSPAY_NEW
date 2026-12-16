/** @jest-environment node */
import { existsSync } from 'node:fs'
import { BRANCH_CHILD_TABLES, BRANCH_STAMPED_TABLES, NON_RLS_BRANCH_TABLES, HANDLER_DISPOSITIONS, SCOPE_AWARE_LIBRARIES,
  UNFILTERED_READ_ALLOWLIST, SYSTEM_PATH_ALLOWLIST, PRIVILEGED_DB_REASONS } from '@/lib/branches/scope-coverage'
import exemptions from './fixtures/tenant-isolation-allowlist.json'

test('attendance table classifications preserve isolation boundaries', () => {
  for (const name of ['attendanceAreas','attendanceShiftDefinitions','attendanceOccurrences','attendancePastCorrections','attendanceRecords','attendanceQrSettings','attendanceWindowConsumptions']) {
    expect(BRANCH_STAMPED_TABLES).toContain(name)
    expect(NON_RLS_BRANCH_TABLES[name]).toBeTruthy()
  }
  for (const name of ['attendanceRateLimits', 'attendancePolicies', 'attendancePastGrants']) {
    expect(BRANCH_STAMPED_TABLES).not.toContain(name)
    expect(BRANCH_CHILD_TABLES).not.toContain(name)
  }
  for (const reader of ['area', 'policy', 'roster', 'results', 'past-correction', 'navigation']) {
    expect(SCOPE_AWARE_LIBRARIES).toContain('@/lib/attendance/' + reader)
  }
  expect(UNFILTERED_READ_ALLOWLIST).toEqual([])
  expect(JSON.stringify([SYSTEM_PATH_ALLOWLIST,PRIVILEGED_DB_REASONS,exemptions])).not.toMatch(/attendance/i)
})

test.each([
  ['attendance/past-corrections','GET','F'], ['attendance/past-corrections','POST','B'],
  ['attendance/past-corrections/preview','POST','F'],
  ['attendance/shifts','GET','F'], ['attendance/shifts','PUT','B'],
  ['attendance/roster/preview','POST','F'], ['attendance/roster','POST','B'],
  ['attendance/roster','GET','F'], ['my/attendance/roster','GET','F'],
  ['attendance/results','GET','F'], ['my/attendance/results','GET','F'],
  ['attendance/area','GET','F'], ['attendance/area','PUT','B'],
  ['attendance/policy','GET','C'], ['attendance/policy','PUT','C'],
  ['attendance/past-grants','GET','C'], ['attendance/past-grants','PUT','C'],
  ['attendance/display-token','POST','B'], ['attendance/clock','POST','B'],
  ['attendance/settings','GET','F'], ['attendance/settings','PUT','B'],
  ['my/attendance','GET','F'], ['attendance/manager-correction','GET','F'],
  ['attendance/manager-correction','POST','B'],
  ['my/attendance/navigation','GET','F'],
])('handler %s %s has positive disposition %s', (route,method,d) => {
  const file = 'src/app/api/' + route + '/route.ts'
  expect(existsSync(file)).toBe(true)
  expect(HANDLER_DISPOSITIONS[file + '#' + method]).toMatchObject({ d })
})
