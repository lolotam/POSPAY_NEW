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
   data:[{id:'1',orderNo:'R1',orderType:'delivery',items:[],unsentQuantity:0,total:'5.500'}],
   pagination:{total:1}
 })})) as unknown as typeof fetch
 try {
   renderWithIntl(<RunningBillsModal currency="KWD" onSelect={jest.fn()} onClose={jest.fn()}/>,{locale})
   expect(await screen.findByText(locale==='ar'?'د.ك 5.500':'KWD 5.500')).toBeVisible()
   expect(screen.getByRole('link',{name:locale==='ar'?'فتح سجل العمليات':'Open register queue'})).toHaveAttribute('href','/pos/register')
 } finally {
   global.CSS=css
   global.fetch=original
 }
})
