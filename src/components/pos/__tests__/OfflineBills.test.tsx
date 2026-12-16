import {renderWithIntl} from '@/test-utils/intl'
import {screen,fireEvent,waitFor} from '@testing-library/react'
import {OfflineBills} from '../OfflineBills'
it.each([
 ['line.update',2,'0.500','10.00',true,'− Tea'],
 ['line.remove',1,'3.000','100.00',true,'− Tea'],
 ['line.add',2,'0.500','100.00',false,'Tea'],
 ['order.update',2,'0.500','100.00',false,'Delivery'],
] as const)('rejects %s before saving an invalid discounted bill',async(_,quantity,discountAmount,maxDiscountPercent,allowDiscountChange,label)=>{
 const save=jest.fn(async b=>b)
 const line={id:'tea',itemId:'a',quantity,unitPrice:'2.500'}
 const bill={clientOrderId:'order',orderType:'takeaway' as const,localRevision:0,discountType:'fixed' as const,
   discountAmount,discountValue:discountAmount,items:quantity===1?[line,{...line,id:'other',itemId:'b'}]:[line]}
 const data={currency:'KWD',menu:[{id:'a',name:'Tea',price:'2.500'}],links:[],tables:[],bills:[bill],allowDiscountChange,maxDiscountPercent}
 renderWithIntl(<OfflineBills locale="en" data={data} save={save}/>)
 fireEvent.click(screen.getByText('Bill 1'))
 fireEvent.click(screen.getByText(label))
 expect(save).not.toHaveBeenCalled()
 expect(await screen.findByRole('alert')).toBeVisible()
 expect(screen.getByText(/5.000 KWD/)).toBeVisible()
})

it('keeps accepted bills through deliberate switching and preserves the previous total after failed storage',async()=>{
 const save=jest.fn(async(b)=>({...b,localRevision:b.localRevision+1}))
 const data={currency:'KWD',menu:[{id:'a',name:'Dinner',price:'4.750'},{id:'b',name:'Tea',price:'0.250'}],links:[],tables:[],bills:[]}
 const page=renderWithIntl(<OfflineBills locale="en" data={data} save={save}/>)
 const tap=async(label:string)=>{fireEvent.click(screen.getByText(label));await waitFor(()=>expect(screen.getByText('Dinner').closest('button')).not.toBeDisabled())}
 expect(screen.getByText(/Stock and tables/)).toBeVisible()
 for(const label of ['Delivery','Takeaway','Dine in'])await tap(label)
 await tap('Dinner')
 expect(await screen.findByText(/4.750 KWD/)).toBeVisible()
 await tap('Tea')
 expect(await screen.findByText(/5.000 KWD/)).toBeVisible()
 await tap('− Tea')
 expect(await screen.findByText(/4.750 KWD/)).toBeVisible()
 const last=await save.mock.results[2].value
 await tap('Park bill')
 expect(screen.getByText(/0.000 KWD/)).toBeVisible()
 await tap('Takeaway')
 await tap('Tea')
 await tap('Park bill')
 await tap('Bill 1')
 expect(screen.getByText(/4.750 KWD/)).toBeVisible()
 page.unmount()
 renderWithIntl(<OfflineBills locale="en" data={{...data,bills:[last]}} save={save}/>)
 await tap('Bill 1')
 save.mockRejectedValueOnce(Error('quota'))
 await tap('Tea')
 expect(await screen.findByRole('alert')).toBeVisible()
 expect(screen.getByText(/4.750 KWD/)).toBeVisible()
 expect(screen.queryByText('Pay')).toBeNull()
})

it('uses the prepared choices without fetching or accepting changes during a pending save',async()=>{
 let finish!:()=>void
 const save=jest.fn(async b=>{await new Promise<void>(resolve=>{finish=resolve});return b})
 const data={currency:'KWD',menu:[{id:'a',name:'Dinner',price:'4.750'}],
   links:[{id:'m',itemId:'a',name:'Extra',price:'0.250'}],tables:[{id:'t',name:'Table',status:'available'}],bills:[]}
 renderWithIntl(<OfflineBills data={data} locale="en" save={save}/>)
 const extra=screen.getByRole('button',{name:/Extra/})
 fireEvent.click(extra)
 expect(extra).toHaveAttribute('aria-pressed','true')
 fireEvent.click(screen.getByText('Table'))
 fireEvent.click(screen.getByText('Dinner'))
 for(const label of ['Table','Dine in','Dinner','Extra'])expect(screen.getByRole('button',{name:new RegExp(label)})).toBeDisabled()
 expect(save).toHaveBeenCalledWith(expect.anything(),'order.create',expect.objectContaining({tableId:'t',items:[expect.objectContaining({unitPrice:'5.000',modifiers:[{id:'m'}]})]}))
 finish()
 await waitFor(()=>expect(screen.getByText('Dinner')).toBeEnabled())
})

it('uses prepared names on restored tickets and labels missing references',()=>{
 const batch={batchId:'B',clientOrderId:'O',submittedAt:'2026-12-14T00:00:00Z',orderType:'dine_in',
   items:[{restaurantOrderItemId:'line',itemName:'tea',quantity:1,modifiers:[{id:'mint'}]},{restaurantOrderItemId:'line2',itemName:'missing1-long',quantity:1,modifiers:[]}],
   history:[{revision:1,reportedAt:'2026-12-14T00:00:00Z',disposition:'unspecified' as const}]}
 const bill={clientOrderId:'O',orderType:'dine_in' as const,localRevision:1,tableId:'t',customerId:'customer-unavailable',
   items:[{id:'line',itemId:'tea',quantity:1,unitPrice:'1.250',sentQuantity:1},{id:'line2',itemId:'missing1-long',quantity:1,unitPrice:'1.250',sentQuantity:1}],batches:[batch]}
 const data={currency:'KWD',menu:[{id:'tea',name:'Tea',price:'1.250'}],
   links:[{itemId:'tea',id:'mint',name:'Mint',price:'0.000'}],tables:[{id:'t',name:'Patio',status:'available'}],bills:[bill],kitchen:true}
 renderWithIntl(<OfflineBills data={data} locale="en" save={jest.fn()}/>)
 fireEvent.click(screen.getByText('Bill 1'))
 expect(screen.getByTestId('offline-ticket')).toHaveTextContent('Patio')
 expect(screen.getByTestId('offline-ticket')).toHaveTextContent('1 × Tea')
 expect(screen.getByTestId('offline-ticket')).toHaveTextContent('Mint')
 expect(screen.getByTestId('offline-ticket')).toHaveTextContent('Item missing1')
 expect(screen.getByTestId('offline-ticket')).not.toHaveTextContent('missing1-long')
 expect(screen.getByTitle('customer-unavailable')).toHaveTextContent('customer')
})

it('reports a handoff from the latest completion revision without reopening a paid bill',async()=>{
 const batch={batchId:'B',clientOrderId:'O',submittedAt:'2026-12-14T00:00:00Z',orderType:'takeaway',items:[],
   history:[{revision:1,reportedAt:'2026-12-14T00:00:00Z',disposition:'unspecified' as const}]}
 const bill={clientOrderId:'O',orderType:'takeaway' as const,localRevision:2,tail:'payment',protectedAttempt:true,paymentId:'payment',
   items:[{id:'line',itemId:'tea',quantity:1,unitPrice:'1.250',sentQuantity:1}],batches:[batch]}
 const data={currency:'KWD',menu:[],links:[],tables:[],bills:[bill],kitchen:true}
 const save=jest.fn(async b=>b)
 const view=renderWithIntl(<OfflineBills data={data} save={save} locale="en"/>)
 fireEvent.click(screen.getByText('Bill 1'))
 const latest={...bill,localRevision:3,tail:'completion'}
 view.rerender(<OfflineBills data={data} save={save} locale="en" liveBills={[latest]} states={{B:'confirmed'}}/>)
 const label=(await import('../../../../messages/en/restaurant.json')).offlineKitchen.handed
 fireEvent.click(screen.getByRole('button',{name:label}))
 await waitFor(()=>expect(save).toHaveBeenCalledWith(expect.objectContaining({tail:'completion',localRevision:3,protectedAttempt:true}),
   'kitchen.handoff',expect.objectContaining({batchId:'B',revision:2})))
})
