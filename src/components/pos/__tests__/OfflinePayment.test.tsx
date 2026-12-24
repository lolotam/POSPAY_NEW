import userEvent from '@testing-library/user-event'
import {fireEvent,render,screen} from '@testing-library/react'
import {OfflinePayment} from '../OfflinePayment'
import type {Unlocked} from '@/lib/pos/offline/local'
import {availableCredit,chargeAccount,prepareCash,confirmCash,prepareTerminal,confirmTerminal} from '@/lib/pos/offline/queue'
jest.mock('@/lib/pos/offline/queue',()=>({...jest.requireActual('@/lib/pos/offline/queue'),chargeAccount:jest.fn(),availableCredit:jest.fn(),prepareCash:jest.fn(),confirmCash:jest.fn(),prepareTerminal:jest.fn(),confirmTerminal:jest.fn(),receipts:jest.fn(async()=>[])}))
const bill={clientOrderId:'bill',localRevision:0,items:[{id:'line',itemId:'tea',itemName:'Tea',quantity:1,unitPrice:'4.750'}],orderType:'takeaway' as const}
const register={db:{},q:{cashEnabled:true,allowedActions:['sale.create','order.complete']},data:{currency:'KWD',taxes:[],menu:[{id:'tea',price:'4.750'}],links:[]}} as unknown as Unlocked

it.each([
 {locale:'en',deliveryFee:'1.250',message:'Connect to the internet to settle delivery orders.'},
 {locale:'ar',message:'اتصل بالإنترنت لتسوية طلبات التوصيل.'},
])('blocks delivery collection before showing payment controls in $locale',({locale,deliveryFee,message})=>{
 const q={...register.q,terminalMethods:['knet'],allowedActions:['sale.create','order.complete','payment.verify']}
 render(<OfflinePayment register={{...register,q}} bill={{...bill,orderType:'delivery',deliveryFee}} locale={locale} onSaved={jest.fn()}/>)
 expect(screen.getByRole('alert')).toHaveTextContent(message)
 expect(screen.queryByRole('textbox')).toBeNull()
 expect(screen.queryByRole('button')).toBeNull()
})

it('collects and confirms offline cash for a delivery with an explicit zero fee',async()=>{
 const delivery={...bill,orderType:'delivery' as const,deliveryFee:'0.000',restaurantOrderId:'order',
   confirmedVersion:'v1',deliveryEvidence:{version:'v1',fee:'0.000'}}
 const prepared={...delivery,tail:'zero-fee-payment',protectedAttempt:true,localRevision:1}
 const confirmed={...prepared,localRevision:2}
 const onSaved=jest.fn()
 jest.mocked(prepareCash).mockResolvedValueOnce(prepared)
 jest.mocked(confirmCash).mockResolvedValueOnce(confirmed)
 const view=render(<OfflinePayment register={register} bill={delivery} locale="en" onSaved={onSaved}/>)
 const user=userEvent.setup()
 await user.type(screen.getByRole('textbox',{name:'Cash tendered'}),'5.000')
 await user.click(screen.getByRole('button',{name:'Prepare cash payment'}))
 expect(await screen.findByText('Collect cash now')).toBeVisible()
 expect(prepareCash).toHaveBeenLastCalledWith(register.db,register.q,delivery,expect.objectContaining({amount:'4.750',change:'0.250'}))
 view.rerender(<OfflinePayment register={register} bill={prepared} locale="en" onSaved={onSaved}/>)
 await user.click(screen.getByRole('button',{name:'Cash received'}))
 expect(confirmCash).toHaveBeenCalledWith(register.db,register.q,prepared.tail)
 expect(onSaved).toHaveBeenLastCalledWith(confirmed)
})

it('shows the localized delivery settlement error when confirming a protected cash payment with a delivery fee',async()=>{
 const delivery={...bill,orderType:'delivery' as const,deliveryFee:'0.000',restaurantOrderId:'order',
   confirmedVersion:'v1',deliveryEvidence:{version:'v1',fee:'0.000'}}
 const prepared={...delivery,tail:'delivery-payment',protectedAttempt:true,localRevision:1}
 const onSaved=jest.fn()
 jest.mocked(prepareCash).mockResolvedValueOnce(prepared)
 const view=render(<OfflinePayment register={register} bill={delivery} locale="ar" onSaved={onSaved}/>)
 const user=userEvent.setup()
 await user.type(screen.getByRole('textbox',{name:'النقد المقدم'}),'5.000')
 await user.click(screen.getByRole('button',{name:'تجهيز الدفع النقدي'}))
 await screen.findByRole('button',{name:'تم استلام النقد'})

 jest.mocked(confirmCash).mockRejectedValueOnce(Error('DELIVERY_SETTLEMENT_REQUIRES_ONLINE'))
 view.rerender(<OfflinePayment register={register} bill={{...prepared,deliveryFee:'1.250'}} locale="ar" onSaved={onSaved}/>)
 expect(screen.queryByRole('alert')).toBeNull()
 await user.click(screen.getByRole('button',{name:'تم استلام النقد'}))
 expect(await screen.findByRole('alert')).toHaveTextContent('اتصل بالإنترنت لتسوية طلبات التوصيل.')
})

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
 jest.mocked(confirmTerminal).mockResolvedValueOnce({actionId:'payment-long-id',operation:'payment.verify',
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
 expect(screen.getByTitle('payment-long-id')).toHaveTextContent('payment-')
 expect(screen.queryByRole('button',{name:/print|cash|prepare/i})).toBeNull()
})

it('keeps a buyer bill unpaid when no authorized capacity remains',()=>{
 render(<OfflinePayment register={register} bill={{...bill,customerId:'buyer'}} locale="en" onSaved={jest.fn()}/>)
 expect(screen.getByText(/no offline credit available/i)).toBeVisible()
 expect(screen.queryByRole('button',{name:/on account/i})).toBeNull()
})

it.each(['en','ar'])('explains credit refusals in %s',async locale=>{
 const q={...register.q,credit:{currency:'KWD',deviceCap:'8.000',generationId:'generation',assignments:[{customerId:'buyer',allocationId:'allocation',amount:'5.000'}]}}
 jest.mocked(availableCredit).mockResolvedValueOnce({remaining:'5.000',customers:{buyer:'5.000'}}).mockRejectedValueOnce(Error('EXPOSURE_UNRESOLVED'))
 jest.mocked(chargeAccount).mockRejectedValueOnce(Error('CREDIT_LIMIT_EXCEEDED'))
 const view=render(<OfflinePayment register={{...register,q}} bill={{...bill,customerId:'buyer'}} locale={locale} onSaved={jest.fn()}/>)
 fireEvent.click(await screen.findByRole('button'))
 expect(await screen.findByRole('alert')).toHaveTextContent(locale==='ar'?/حد الائتمان/:/available credit limit/i)
 view.rerender(<OfflinePayment register={{...register,q}} bill={{...bill,customerId:'buyer'}} locale={locale} onSaved={jest.fn()}/>)
 expect(await screen.findByText(locale==='ar'?/ائتمان غير مسوّى/:/unresolved credit/i)).toBeVisible()
})

it.each(['4.750','4.749'])('shows both balances and permits only a covered bill with device remaining %s',async remaining=>{
 jest.mocked(availableCredit).mockResolvedValueOnce({remaining,customers:{buyer:'5.000'}})
 const q={...register.q,credit:{currency:'KWD',deviceCap:'8.000',generationId:'generation',assignments:[{customerId:'buyer',allocationId:'allocation',amount:'5.000'}]}}
 render(<OfflinePayment register={{...register,q}} bill={{...bill,customerId:'buyer'}} locale="en" onSaved={jest.fn()}/>)
 expect(await screen.findByText('5.000 KWD')).toBeVisible()
 expect(screen.getByText(remaining+' KWD')).toBeVisible()
 expect(Boolean(screen.queryByRole('button',{name:'Charge on account'}))).toBe(remaining==='4.750')
})
