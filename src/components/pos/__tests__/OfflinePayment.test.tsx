import userEvent from '@testing-library/user-event'
import {fireEvent,render,screen} from '@testing-library/react'
import {OfflinePayment} from '../OfflinePayment'
import type {Unlocked} from '@/lib/pos/offline/local'
import {prepareCash} from '@/lib/pos/offline/queue'
jest.mock('@/lib/pos/offline/queue',()=>({...jest.requireActual('@/lib/pos/offline/queue'),prepareCash:jest.fn(),receipts:jest.fn(async()=>[])}))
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
