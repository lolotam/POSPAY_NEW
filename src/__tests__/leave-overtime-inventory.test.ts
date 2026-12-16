/** @jest-environment node */
import { readFileSync } from 'node:fs'
import { BRANCH_CHILD_TABLES, BRANCH_STAMPED_TABLES, NON_RLS_BRANCH_TABLES, HANDLER_DISPOSITIONS,
  UNFILTERED_READ_ALLOWLIST, SYSTEM_PATH_ALLOWLIST, PRIVILEGED_DB_REASONS } from '@/lib/branches/scope-coverage'
import exemptions from './fixtures/tenant-isolation-allowlist.json'
import * as schema from '@/lib/db/schema'

test('all nine tenant tables, scoped evidence and no exemptions',()=>{
  for(const name of ['leaveRequests','leaveDates','leaveEvents','overtimeDecisions']){
    expect(BRANCH_STAMPED_TABLES).toContain(name)
    expect(NON_RLS_BRANCH_TABLES[name]).toBeTruthy()
  }
  expect(BRANCH_CHILD_TABLES).toContain('leaveDecisionNotices')
  const tables=Object.entries(schema).filter(([name])=>/^(leave|overtime)/.test(name))
  expect(tables).toHaveLength(9)
  for(const [,table] of tables) expect(table).toHaveProperty('tenantId')
  expect(UNFILTERED_READ_ALLOWLIST).toEqual([])
  expect(JSON.stringify([exemptions,SYSTEM_PATH_ALLOWLIST,PRIVILEGED_DB_REASONS])).not.toMatch(/leave_overtime|leave\/approval-grants/)
})
test.each(['GET','PUT'])('company-only grant %s',method=>{
  const file='src/app/api/leave/approval-grants/route.ts'
  expect(HANDLER_DISPOSITIONS[file+'#'+method]).toMatchObject({d:'C'})
  expect(readFileSync(file,'utf8').split('function '+method)[1].split('export async')[0]).toContain('requireCompanyScreen')
})

test.each([
  ['my/leave', 'GET', 'F'],
  ['my/leave', 'POST', 'B'],
  ['my/leave/preview', 'POST', 'F'],
  ['my/leave/[id]/withdraw', 'POST', 'B'],
  ['my/leave/balances', 'GET', 'F'],
])('%s %s enforces leave scope', (path, method, d) => {
  const file = 'src/app/api/' + path + '/route.ts'
  expect(HANDLER_DISPOSITIONS[file + '#' + method]).toMatchObject({ d })
  expect(readFileSync(file, 'utf8')).toMatch(/@\/lib\/leave\/(requests|decisions)/)
})

test.each([
  ['leave/requests', 'GET', 'F'],
  ['leave/requests/[id]', 'GET', 'F'],
  ['leave/requests/[id]/decision', 'POST', 'B'],
])('%s %s enforces leave scope', (path, method, d) => {
  const file = 'src/app/api/' + path + '/route.ts'
  expect(HANDLER_DISPOSITIONS[file + '#' + method]).toMatchObject({ d })
  expect(readFileSync(file, 'utf8')).toMatch(/@\/lib\/leave\/(requests|decisions)/)
})

test('overtime decisions bind the occurrence branch and retirement requires company scope', () => {
  const decision = 'src/app/api/leave/overtime/[occurrenceId]/decision/route.ts'
  const retirement = 'src/app/api/leave/types/[id]/retire/route.ts'
  expect(HANDLER_DISPOSITIONS[decision + '#POST']).toMatchObject({ d: 'B' })
  expect(HANDLER_DISPOSITIONS[retirement + '#POST']).toMatchObject({ d: 'C' })
  expect(readFileSync(decision, 'utf8')).toContain('decideOvertime(tx, session, scopeOf(session)')
  expect(readFileSync(retirement, 'utf8')).toContain('requireCompanyScreen(scopeOf(session))')
})

test.each(['types','allowances','allowances/[id]/adjustments'])('HR %s requires company scope', path => {
  const file = 'src/app/api/leave/' + path + '/route.ts'
  for (const method of path.includes('adjustments') ? ['POST'] : ['GET','POST']) {
    expect(HANDLER_DISPOSITIONS[file + '#' + method]).toMatchObject({ d: 'C' })
    expect(readFileSync(file, 'utf8').split('function ' + method)[1].split('export async')[0]).toContain('requireCompanyScreen')
  }
})

test.each(['leave/overtime','my/leave/overtime'])('%s reads a scoped snapshot', path => {
  const file = 'src/app/api/' + path + '/route.ts'
  expect(HANDLER_DISPOSITIONS[file + '#GET']).toMatchObject({ d: 'F' })
  expect(readFileSync(file, 'utf8')).toContain('overtimeQueue(tx, session, scopeOf(session)')
})

test.each([
  ['leave/period', 'F', 'readPeriodFacts'],
  ['payroll-runs/[id]/pending-items', 'C', 'requireCompanyScreen(scopeOf(session))'],
])('%s reauthorises read-only access', (path,d,marker) => {
  const file = 'src/app/api/' + path + '/route.ts'
  expect(HANDLER_DISPOSITIONS[file + '#GET']).toMatchObject({ d })
  expect(readFileSync(file, 'utf8')).toContain(marker)
})
