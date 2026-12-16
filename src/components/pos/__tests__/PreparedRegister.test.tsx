import {screen} from '@testing-library/react'
import {renderWithIntl} from '@/test-utils/intl'
import type {Prepared} from '@/lib/pos/offline/local'
import {PreparedRegister} from '../PreparedRegister'

jest.mock('@/lib/pos/offline/local',()=>({verifyContinuity:async()=>undefined}))
jest.mock('../OfflineLock',()=>({OfflineLock:()=>null}))

it('formats the last sync in the prepared tenant zone before unlock',()=>{
  const timeZone='America/New_York'
  const lastCompleteSync=Date.parse('2026-12-16T01:00:00Z')
  const row={timeZone,lastCompleteSync,issuedAt:Date.now(),snapshotId:'snapshot'} as Prepared
  renderWithIntl(<PreparedRegister row={row} locale="en"/>)
  const expected=new Intl.DateTimeFormat('en',{timeZone,dateStyle:'medium',timeStyle:'short'}).format(lastCompleteSync)
  expect(screen.getByText(expected.replace(/\s+/g,' '))).toBeVisible()
})
