import {render,screen,fireEvent} from '@testing-library/react'
import {OfflineDeviceSettings} from '../OfflineDeviceSettings'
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

it('keeps credit drafts separate per device',async()=>{
 const original=global.fetch
 const devices=['North','South'].map(label=>({deviceId:label,label,status:'enrolled'}))
 global.fetch=jest.fn().mockResolvedValueOnce({ok:true,json:async()=>[{id:'p',branchId:'b',name:'Register',status:'active'}]})
   .mockResolvedValueOnce({ok:true,json:async()=>({devices})})
 try{
  render(<OfflineDeviceSettings tenantId="t" slug="tenant" locale="en" manageSales={false} manageCredit/>)
  const north=await screen.findAllByRole('textbox',{name:/North/})
  const south=screen.getAllByRole('textbox',{name:/South/})
  expect(north).toHaveLength(2)
  fireEvent.input(north[0],{target:{value:'buyer'}})
  fireEvent.input(north[1],{target:{value:'2.500'}})
  fireEvent.input(south[0],{target:{value:'other'}})
  expect(north[0]).toHaveValue('buyer')
  expect(north[1]).toHaveValue('2.500')
  expect(south[1]).toHaveValue('')
 }finally{global.fetch=original}
})
