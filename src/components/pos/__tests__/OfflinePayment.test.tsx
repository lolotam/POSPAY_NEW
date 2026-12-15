import userEvent from '@testing-library/user-event'
import {fireEvent,render,screen} from '@testing-library/react'
import {OfflinePayment} from '../OfflinePayment'
import type {Unlocked} from '@/lib/pos/offline/local'
import {prepareCash,prepareTerminal,confirmTerminal} from '@/lib/pos/offline/queue'
jest.mock('@/lib/pos/offline/queue',()=>({...jest.requireActual('@/lib/pos/offline/queue'),prepareCash:jest.fn(),prepareTerminal:jest.fn(),confirmTerminal:jest.fn(),receipts:jest.fn(async()=>[])}))
const bill={clientOrderId:'bill',localRevision:0,items:[{id:'line',itemId:'tea',itemName:'Tea',quantity:1,unitPrice:'4.750'}],orderType:'takeaway' as const}
const register={db:{},q:{cashEnabled:true,allowedActions:['sale.create','order.complete']},data:{currency:'KWD',taxes:[],menu:[{id:'tea',price:'4.750'}],links:[]}} as unknown as Unlocked
it('shows cash alone and no collection prompt before protected storage succeeds',async()=>{
 const onSaved=jest.fn()
 jest.mocked(prepareCash).mockRejectedValueOnce(Error('quota'))
 render(<OfflinePayment register={register} bill={bill} locale="en" onSaved={onSaved}/>)
 for(const key of ['F1','F2','F4','F8','F9','F10'])fireEvent.keyDown(window,{key})
 expect(screen.queryByRole('button',{name:/credit|card|gift|loyalty|refund|void|report|shift|advance|approve|split|knet/i})).toBeNull()
 const input=screen.getByRole('textbox',{name:'Cash tendered'})
 await userEvent.setup().type(input,'5.000')
 expect(screen.getByText(/0.250 KWD/)).toBeVisible()
 fireEvent.click(screen.getByRole('button',{name:'Prepare cash payment'}))
 expect(await screen.findByRole('alert')).toBeVisible()
 expect(screen.queryByText('Collect cash now')).toBeNull()
 expect(onSaved).not.toHaveBeenCalled()
})
it('blocks disabled cash profiles and protected attempts',()=>{
 const view=render(<OfflinePayment register={{...register,q:{...register.q,cashEnabled:false}}} bill={bill} locale="ar" onSaved={jest.fn()}/>)
 expect(screen.queryByRole('textbox')).toBeNull()
 view.rerender(<OfflinePayment register={register} bill={{...bill,protectedAttempt:true}} locale="ar" onSaved={jest.fn()}/>)
 expect(screen.queryByRole('textbox')).toBeNull()
})

it('keeps the exact frozen total, tender and change visible while collecting cash',async()=>{
 const next={...bill,tail:'payment',protectedAttempt:true}
 jest.mocked(prepareCash).mockResolvedValueOnce(next)
 const saved=jest.fn()
 const view=render(<OfflinePayment register={register} bill={bill} locale="en" onSaved={saved}/>)
 const user=userEvent.setup()
 await user.type(screen.getByRole('textbox'),'5.000')
 await user.click(screen.getByRole('button',{name:'Prepare cash payment'}))
 expect(saved).toHaveBeenCalledWith(next)
 view.rerender(<OfflinePayment register={register} bill={next} locale="en" onSaved={saved}/>)
 for(const text of ['4.750 KWD','5.000 KWD','0.250 KWD'])expect(screen.getByText(text)).toBeVisible()
 expect(screen.queryByRole('textbox')).toBeNull()
})

it('shows only enabled terminal methods, waits for durable preparation and never calls capture a paid sale',async()=>{
 const profile={...register,q:{...register.q,terminalMethods:['knet'],allowedActions:['payment.verify','order.complete']}}
 const onSaved=jest.fn()
 const next={...bill,tail:'payment',protectedAttempt:true}
 jest.mocked(prepareTerminal).mockRejectedValueOnce(Error('Quota')).mockResolvedValueOnce(next)
 jest.mocked(confirmTerminal).mockResolvedValueOnce({actionId:'payment',operation:'payment.verify',
   capture:{reference:'000042',amount:'4.750',currency:'KWD'}} as Awaited<ReturnType<typeof confirmTerminal>>)
 const view=render(<OfflinePayment register={profile} bill={bill} locale="en" onSaved={onSaved}/>)
 const user=userEvent.setup()
 expect(screen.queryByText('Prepare card')).toBeNull()
 await user.type(screen.getByRole('textbox',{name:'Terminal ID'}),'T01')
 fireEvent.input(screen.getByLabelText('Terminal business date'),{target:{value:'2026-12-15'}})
 const prepare=screen.getByRole('button',{name:'Prepare KNET'})
 await user.click(prepare)
 expect(screen.queryByText('Use the standalone terminal once')).toBeNull()
 await user.click(prepare)
 expect(onSaved).toHaveBeenCalledWith(next)
 view.rerender(<OfflinePayment register={profile} bill={next} locale="en" onSaved={onSaved}/>)
 expect(screen.getByText('Use the standalone terminal once')).toBeVisible()
 await user.type(screen.getByRole('textbox',{name:'Transaction reference'}),'000042')
 await user.type(screen.getByRole('textbox',{name:'Actual amount'}),'4.750')
 await user.click(screen.getByRole('button',{name:'Record terminal result'}))
 expect(await screen.findByText(/Unverified terminal payment.*000042/)).toBeVisible()
 expect(screen.queryByRole('button',{name:/print|cash|prepare/i})).toBeNull()
})
