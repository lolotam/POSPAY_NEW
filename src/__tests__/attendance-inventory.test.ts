/** @jest-environment node */
import { existsSync } from 'node:fs'
import { BRANCH_STAMPED_TABLES, NON_RLS_BRANCH_TABLES, HANDLER_DISPOSITIONS,
  UNFILTERED_READ_ALLOWLIST, SYSTEM_PATH_ALLOWLIST, PRIVILEGED_DB_REASONS } from '@/lib/branches/scope-coverage'
import exemptions from './fixtures/tenant-isolation-allowlist.json'

test('attendance table classifications preserve isolation boundaries', () => {
  for (const name of ['attendanceRecords','attendanceQrSettings','attendanceWindowConsumptions']) {
    expect(BRANCH_STAMPED_TABLES).toContain(name)
    expect(NON_RLS_BRANCH_TABLES[name]).toBeTruthy()
  }
  expect(BRANCH_STAMPED_TABLES).not.toContain('attendanceRateLimits')
  expect(UNFILTERED_READ_ALLOWLIST).toEqual([])
  expect(JSON.stringify([SYSTEM_PATH_ALLOWLIST,PRIVILEGED_DB_REASONS,exemptions])).not.toMatch(/attendance/i)
})

test.each([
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
