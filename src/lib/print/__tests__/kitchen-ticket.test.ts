import restaurant from '../../../../messages/ar/restaurant.json'
import checkout from '../../../../messages/ar/posCheckout.json'
import { kitchenDocument } from '../documents'
import { capturePrintContext } from '../print-context'

const line={id:'l',itemName:'Soup',notes:'No salt',modifiers:[{name:'Mint',price:'9.000'}],remainingQuantity:1,voidedQuantity:2}
const source={id:'abc',batchNo:null,orderNo:'ORD',createdAt:'2026-12-14T10:00:00Z',phone:'555SECRET',
  status:'served',printItems:[line,{...line,id:'m',notes:'Hot'}],withdrawals:[{id:'v',kitchenOrderItemId:'l',quantity:2,reason:'Wrong',voidedAt:'2026-12-14T10:05:00Z'}]}
test.each(['dine_in','delivery','takeaway'])('isolates %s instructions, quantities and VOID',orderType=>{
  const ticket={...source,orderType}
  const build=(id?:string)=>kitchenDocument(ticket,capturePrintContext(),key=>key,id)
  expect(build()).toMatch(/legacy[\s\S]*Soup[\s\S]*No salt[\s\S]*submitted[\s\S]*3[\s\S]*withdrawn[\s\S]*2[\s\S]*remaining[\s\S]*1[\s\S]*Hot/)
  expect(build()).not.toMatch(/abc|SECRET|9.000/)
  expect(build('v')).toMatch(/void[\s\S]*Soup[\s\S]*Wrong/)
  expect(build('v')).not.toContain('Hot')
  expect(()=>build('missing')).toThrow()
  expect(kitchenDocument({...ticket,printItems:[{...line,remainingQuantity:0}]},capturePrintContext(),key=>key)).toContain('nothing')
})

test('a numbered document retains its durable reference and separates time from identity',()=>{
  const html=kitchenDocument({...source,orderType:'delivery',batchNo:2},capturePrintContext(),key=>key)
  expect(html).toContain('<bdi dir="ltr">abc</bdi>')
  expect(html).not.toContain('</bdi><bdi dir="ltr">')
})

test('labelled order, explicit COPY and translated VOID reason',()=>{
  const ticket={...source,orderType:'delivery',withdrawals:[{...source.withdrawals[0],reason:'Wrong order'}]}
  const copy=kitchenDocument(ticket,capturePrintContext(),key=>key,undefined,{copy:true})
  expect(copy).toContain('<strong>copy</strong>')
  expect(copy).toContain('<div>orderNumber <bdi dir="ltr">ORD</bdi></div>')
  const correction=kitchenDocument(ticket,capturePrintContext(),key=>key,'v',{sales:key=>key})
  expect(correction).toContain('<strong class="void-heading">void</strong>')
  expect(correction).toContain('cancellation.builtin.wrongOrder')
  expect(correction).not.toContain('Wrong order')
})
test('uses the same Arabic service label as checkout',()=>{
  expect(restaurant.printing.dine_in)
    .toBe(checkout.service.dineIn)
})
