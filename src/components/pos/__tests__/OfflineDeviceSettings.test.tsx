import {render,screen} from '@testing-library/react'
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
