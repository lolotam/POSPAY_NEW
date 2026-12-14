import {render,screen,fireEvent,waitFor} from '@testing-library/react'
import {OfflineBills} from '../OfflineBills'
it('keeps accepted bills through deliberate switching and preserves the previous total after failed storage',async()=>{
 const save=jest.fn(async(b)=>({...b,localRevision:b.localRevision+1}))
 const data={currency:'KWD',menu:[{id:'a',name:'Dinner',price:'4.750'},{id:'b',name:'Tea',price:'0.250'}],links:[],tables:[],bills:[]}
 const page=render(<OfflineBills locale="en" data={data} save={save}/>)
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
 render(<OfflineBills locale="en" data={{...data,bills:[last]}} save={save}/>)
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
 render(<OfflineBills data={data} locale="en" save={save}/>)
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
