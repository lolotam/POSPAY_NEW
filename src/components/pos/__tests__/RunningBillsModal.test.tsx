jest.mock('@/hooks/useRealtimeData',()=>({useRealtimeData:jest.fn()}))
import {screen} from '@testing-library/react'
import {renderWithIntl} from '@/test-utils/intl'
import {RunningBillsModal,runningQuery} from '../RunningBillsModal'
it.each(['dine_in','takeaway','delivery'])('uses scoped running filters for %s',type=>{
 const query=runningQuery(type,2)
 expect(query.get('running')).toBe('true')
 expect(query.get('orderType')).toBe(type)
 expect(query.get('page')).toBe('2')
})

it('recovers a pre-table bill without a table predicate and scopes occupied selections',()=>{
 expect(runningQuery('',1).has('tableId')).toBe(false)
 expect(runningQuery('',1).has('orderType')).toBe(false)
 expect(runningQuery('dine_in',1,'selected').get('tableId')).toBe('selected')
})

it.each(['ar','en'] as const)('labels running totals in %s',async locale=>{
 const original=global.fetch
 const css=global.CSS
 global.CSS={...css,supports:()=>false} as typeof CSS
 global.fetch=jest.fn(async()=>({ok:true,json:async()=>({
   data:[{id:'1',orderNo:'R1',orderType:'dine_in',table:{name:'T7'},splitMode:'equal',splitSummary:{partCount:3,unsettledPartCount:2,protected:true},items:[],unsentQuantity:0,total:'5.500'},
     {id:'2',orderNo:'R2',pendingOfflineActionId:'locked',orderType:'delivery',items:[],unsentQuantity:0,total:'6.000'}],
   pagination:{total:2}
 })})) as unknown as typeof fetch
 try {
   renderWithIntl(<RunningBillsModal currency="KWD" onSelect={jest.fn()} onClose={jest.fn()}/>,{locale})
   expect(await screen.findByText(locale==='ar'?'د.ك 5.500':'KWD 5.500')).toBeVisible()
   expect(screen.getByRole('button',{name:/R1/})).toBeDisabled()
   expect(screen.getByText('2 / 3')).toBeVisible()
   expect(screen.getAllByTestId('bill-split')).toHaveLength(1)
   const locked=screen.getByRole('button',{name:/R2/})
   expect(locked).toBeDisabled()
   expect(locked).toHaveTextContent(warning[locale])
   expect(screen.getByRole('link',{name:locale==='ar'?'فتح سجل العمليات':'Open register queue'})).toHaveAttribute('href','/pos/register')
 } finally {
   global.CSS=css
   global.fetch=original
 }
})

import {PendingAttemptDialog} from '../PendingAttemptDialog'
const warning={en:'Payment under review. Do not collect again.',ar:'الدفع قيد المراجعة. لا تستلم المبلغ مرة أخرى.'}
it.each(['ar','en'] as const)('warns against recollection for protected payments in %s',async locale=>{
 const css=global.CSS
 global.CSS={...css,supports:()=>false} as typeof CSS
 try {
   renderWithIntl(<PendingAttemptDialog isOpen onClose={jest.fn()} onResend={jest.fn()} message="R2"/>,{locale})
   expect(await screen.findByText(warning[locale])).toBeVisible()
   expect(screen.getByText('R2')).toBeVisible()
 }finally{global.CSS=css}
})
