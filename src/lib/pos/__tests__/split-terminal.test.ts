/** @jest-environment node */
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))

import {terminalCommand,terminalState} from '../split-terminal'
it('requires matching physical approvals and retains uncertain or partial results',()=>{
  const legs=[{method:'cash',amount:'1'},{method:'knet',amount:'2.500',terminalId:'TERM01',businessDate:'2026-12-12'}]
  const evidence={outcome:'approved',actualAmount:'2.500',reference:'000042',currency:'KWD'}
  expect(terminalState(legs,{},'KWD')).toBe('pending')
  expect(terminalState(legs,{1:evidence},'KWD')).toBe('approved')
  expect(terminalState(legs,{1:{...evidence,actualAmount:'2'}},'KWD')).toBe('review')
  expect(terminalState(legs,{1:{...evidence,outcome:'unknown'}},'KWD')).toBe('review')
})

it.each(['', 'A B', 'A/B', 'A\n', 'أ', 'X'.repeat(33)])('rejects invalid approval code %j', approvalCode=>{
  const result=terminalCommand.safeParse({
    action:'record_terminal_evidence',attemptKey:crypto.randomUUID(),expectedAttemptRevision:1,
    legIndex:0,terminalId:'TERM',businessDate:'2026-12-16',currency:'KWD',reference:'0001',
    actualAmount:'1.000',outcome:'approved',capturedAt:'2026-12-16T10:00:00Z',approvalCode,
  })
  expect(result.error?.issues).toEqual([expect.objectContaining({path:['approvalCode'],message:'INVALID_APPROVAL_CODE'})])
})

it.each([undefined,'00-Az','A'.repeat(32)])('accepts optional allow-listed approval code %j', approvalCode=>{
  expect(terminalCommand.safeParse({
    action:'record_terminal_evidence',attemptKey:crypto.randomUUID(),expectedAttemptRevision:1,
    legIndex:0,terminalId:'TERM',businessDate:'2026-12-16',currency:'KWD',reference:'0001',
    actualAmount:'1.000',outcome:'approved',capturedAt:'2026-12-16T10:00:00Z',approvalCode,
  }).success).toBe(true)
})
