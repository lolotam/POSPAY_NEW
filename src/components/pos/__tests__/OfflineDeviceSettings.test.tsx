import {render,screen,fireEvent} from '@testing-library/react'
import {OfflineDeviceSettings} from '../OfflineDeviceSettings'
import userEvent from '@testing-library/user-event'
import {freezeCredit,openStore} from '@/lib/pos/offline/store'
jest.mock('@/lib/pos/offline/store',()=>({openStore:jest.fn(),freezeCredit:jest.fn()}))
it('shows the branch gap to an administrator without exposing credentials or unauthorized dispositions',async()=>{
 const original=global.fetch
 global.fetch=jest.fn().mockResolvedValueOnce({ok:true,json:async()=>[{id:'p',branchId:'b',name:'Register',status:'active'}]})
   .mockResolvedValueOnce({ok:true,json:async()=>({devices:[{deviceId:'d',label:'Counter',status:'enrolled',storageGap:{gapId:'gap'}}]})})
 try{
  render(<OfflineDeviceSettings tenantId="t" slug="tenant" locale="en" manageSales={false}/>)
  expect(await screen.findByText(/Storage gap/)).toBeVisible()
  expect(screen.queryByText(/Confirm loss/)).toBeNull()
  expect(screen.queryByText(/Confirm restoration/)).toBeNull()
 }finally{global.fetch=original}
})

it.each([true,false])('limits allocation controls to the authorized manager (%s)',async manageCredit=>{
 const original=global.fetch
 global.fetch=jest.fn().mockResolvedValueOnce({ok:true,json:async()=>[{id:'p',branchId:'b',name:'Register',status:'active'}]})
   .mockResolvedValueOnce({ok:true,json:async()=>({devices:[{deviceId:'d',label:'Counter',status:'enrolled',receiptPrefix:'ABCD1234'}]})})
 try{
  render(<OfflineDeviceSettings tenantId="t" slug="tenant" locale="en" manageSales={false} manageCredit={manageCredit}/>)
  expect(await screen.findByText(/ABCD1234/)).toBeVisible()
  expect(!!screen.queryByRole('button',{name:'Assign credit'})).toBe(manageCredit)
 }finally{global.fetch=original}
})

async function selectBuyer(locale:'ar'|'en',error:string){
 const ar=locale==='ar'
 const devices=['North','South'].map(label=>({deviceId:label,label,status:'enrolled'}))
 global.fetch=jest.fn().mockResolvedValueOnce({ok:true,json:async()=>[{id:'p',branchId:'b',name:'Register',status:'active'}]})
  .mockResolvedValueOnce({ok:true,json:async()=>({devices})})
  .mockResolvedValueOnce({ok:true,json:async()=>({data:[{id:'buyer-id',name:'Mona',phone:'555123'}]})})
  .mockResolvedValueOnce({ok:true,json:async()=>({revision:1,currency:'KWD',credit:true})})
  .mockResolvedValueOnce({ok:false,status:409,json:async()=>({error})})
 render(<OfflineDeviceSettings tenantId="t" slug="tenant" locale={locale} manageSales={false} manageCredit/>)
 const user=userEvent.setup()
 const north=await screen.findByRole('combobox',{name:/North/})
 await user.type(screen.getByLabelText(ar?'السبب':'Reason'),'Approved')
 await user.type(screen.getByRole('textbox',{name:/North/}),'2.500')
 await user.type(north,'555')
 const [assign,other]=screen.getAllByRole('button',{name:ar?'تخصيص ائتمان':'Assign credit'})
 expect(assign).toBeDisabled()
 await user.click(await screen.findByRole('option',{name:/Mona/}))
 expect(global.fetch).toHaveBeenCalledWith('/api/customers?search=555&pageSize=10',expect.anything())
 return {north,assign,other,user}
}

it('keeps buyer and amount drafts separate between devices',async()=>{
 const original=global.fetch
 try{
  const {north,assign,other,user}=await selectBuyer('en','CUSTOMER_ARCHIVED')
  expect(screen.getByRole('combobox',{name:/South/})).toHaveValue('')
  expect(screen.getByRole('textbox',{name:/South/})).toHaveValue('')
  expect(other).toBeDisabled()
  await user.clear(north)
  expect(assign).toBeDisabled()
 }finally{global.fetch=original}
})

it.each([
 ['en','CREDIT_LIMIT_EXCEEDED',/exceeds the available credit limit/i],
 ['en','CUSTOMER_ARCHIVED',/Customer unavailable/],
 ['ar','CUSTOMER_ARCHIVED',/العميل غير متاح/],
] as const)('localizes %s credit errors (%s)',async(locale,error,message)=>{
 const original=global.fetch
 try{
  const {north,assign,user}=await selectBuyer(locale,error)
  await user.click(assign)
  expect(await screen.findByText(message)).toBeVisible()
  expect(global.fetch).toHaveBeenCalledWith('/api/pos/offline/devices/North/credit',expect.objectContaining({
    body:expect.stringContaining('"customerId":"buyer-id","amount":"2.500"')}))
  expect(north).toHaveDisplayValue(/Mona/)
 }finally{global.fetch=original}
})

it('shows unresolved exposure after a refused reconciliation',async()=>{
 const original=global.fetch
 const devices=[{deviceId:'d',label:'North',activeGenerationId:'active'}]
 global.fetch=jest.fn().mockResolvedValueOnce({ok:true,json:async()=>[{id:'p',branchId:'b',name:'Register',status:'active'}]})
   .mockResolvedValueOnce({ok:true,json:async()=>({devices})})
   .mockResolvedValueOnce({ok:false,json:async()=>({error:'EXPOSURE_UNRESOLVED'})})
 jest.mocked(openStore).mockResolvedValueOnce({close:jest.fn()} as unknown as IDBDatabase)
 jest.mocked(freezeCredit).mockResolvedValueOnce({decisionId:'decision'} as Awaited<ReturnType<typeof freezeCredit>>)
 try{
  render(<OfflineDeviceSettings tenantId="t" slug="tenant" locale="en" manageSales={false} manageCredit/>)
  const button=await screen.findByRole('button',{name:/Freeze credit/})
  fireEvent.input(screen.getByLabelText('Reason'),{target:{value:'Review'}})
  fireEvent.click(button)
  expect(await screen.findByText(/unresolved credit/i)).toBeVisible()
 }finally{global.fetch=original}
})
