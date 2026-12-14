import {render,screen,fireEvent} from '@testing-library/react'
import {OfflineDelivery} from '../OfflineDelivery'
jest.mock('../KitchenPrintActions',()=>({KitchenPrintActions:()=> <span>Print confirmed</span>}))
jest.mock('next-intl',()=>({useTranslations:()=> (key:string)=>key}))
it('separates departed deliveries from scoped history and gates printing',async()=>{
 const row={id:'B',branchId:'X',active:false,offlineHandoff:'uncertain',offlineHandoffRevision:2,offlineDeliveryRequired:true,items:[]}
 const before=global.fetch
 global.fetch=jest.fn().mockResolvedValue({ok:true,json:async()=>[row,{...row,id:'other',branchId:'Y'},{...row,id:'old',offlineHandoff:'resolved',offlineDeliveryRequired:false}]})
 try{
 const page=render(<OfflineDelivery visible={id=>id==='X'} printable={()=>false}/>)
 expect(await screen.findByText('B')).toBeVisible()
 expect(screen.queryByText('other')).toBeNull()
 expect(screen.queryByText('Print confirmed')).toBeNull()
 expect(screen.getByText('verify')).toBeVisible()
 page.rerender(<OfflineDelivery visible={id=>id==='X'} printable={()=>true}/>)
 fireEvent.click(screen.getByText('history'))
 expect(await screen.findByText('old')).toBeVisible()
 expect(screen.getAllByText('Print confirmed')).toHaveLength(2)
 expect(screen.getAllByText('resolve')).toHaveLength(1)
 }finally{global.fetch=before}
})
