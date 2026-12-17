/** @jest-environment node */
jest.mock('@/lib/auth', () => ({ authWithCompany: jest.fn() }))

import {terminalState} from '../split-terminal'
it('requires matching physical approvals and retains uncertain or partial results',()=>{
  const legs=[{method:'cash',amount:'1'},{method:'knet',amount:'2.500',terminalId:'TERM01',businessDate:'2026-12-12'}]
  const evidence={outcome:'approved',actualAmount:'2.500',reference:'000042',currency:'KWD'}
  expect(terminalState(legs,{},'KWD')).toBe('pending')
  expect(terminalState(legs,{1:evidence},'KWD')).toBe('approved')
  expect(terminalState(legs,{1:{...evidence,actualAmount:'2'}},'KWD')).toBe('review')
  expect(terminalState(legs,{1:{...evidence,outcome:'unknown'}},'KWD')).toBe('review')
})
