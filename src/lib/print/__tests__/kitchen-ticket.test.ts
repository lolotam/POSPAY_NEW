/** @jest-environment node */
import restaurant from '../../../../messages/ar/restaurant.json'
import checkout from '../../../../messages/ar/posCheckout.json'
import { ticketState } from '@/lib/pos/restaurant-kitchen'
import { kitchenDocument } from '../documents'
import { capturePrintContext } from '../print-context'

// Isolate the unused auth module pulled in via restaurant-kitchen -> restaurant-bill -> @/lib/db.
jest.mock('@/lib/auth', () => ({}))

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

test('a numbered document retains its order and batch numbers and separates time from identity',()=>{
  const html=kitchenDocument({...source,orderType:'delivery',batchNo:2},capturePrintContext(),key=>key)
  expect(html).toContain('<bdi dir="ltr">ORD</bdi>')
  expect(html).toContain('<bdi dir="ltr">2</bdi>')
  expect(html).not.toContain('abc')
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

const batchId='a31a6dd9-1348-40ec-9ff4-71aba0bd8001'
const noticeId='b1a7f2b4-45ad-45d9-9513-897fc83256a4'
const internal=/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|a31a6dd9|b1a7f2b4/i

test.each(['ticket','VOID','COPY','legacy'])('%s has only public references',kind=>{
  const batch={...source,id:batchId,orderType:'delivery',batchNo:kind==='legacy'?null:17,
    withdrawals:[{...source.withdrawals[0],id:noticeId}]}
  const html=kitchenDocument(batch,capturePrintContext(),key=>key==='legacy'?restaurant.printing.legacy:key,
    kind==='VOID'?noticeId:undefined,{copy:kind==='COPY'})
  expect(html).not.toMatch(internal)
  expect(html).toContain('ORD')
  expect(html).toContain(kind==='legacy'?restaurant.printing.legacy:'>17<')
})

test('suppresses legacy order placeholders that contain an internal identifier',()=>{
  const html=kitchenDocument({...source,orderType:'delivery',orderNo:noticeId},capturePrintContext(),key=>key)
  expect(html).not.toMatch(internal)
  expect(html).toContain('legacy')
})

test('Arabic batch label stays with the isolated number and escapes markup',()=>{
  const html=kitchenDocument({...source,orderType:'takeaway',batchNo:17},capturePrintContext({locale:'ar'}),
    key=>key==='batch'?restaurant.printing.batch+' <&>':key)
  expect(html).toContain('<div style="white-space:nowrap">دفعة &lt;&amp;&gt; <bdi dir="ltr">17</bdi></div>')
})

const tenantUuid='11111111-1111-4111-8111-111111111111'
const branchUuid='22222222-2222-4222-8222-222222222222'
const orderUuid='33333333-3333-4333-8333-333333333333'
const tableUuid='44444444-4444-4444-8444-444444444444'
const orderItemUuid='55555555-5555-4555-8555-555555555555'
const ticketBatchUuid='66666666-6666-4666-8666-666666666666'
const ticketItemUuid='77777777-7777-4777-8777-777777777777'
const removalSentinelId='c3d4e5f6-1111-4222-8333-444455556666'
const saleSentinelId='d4e5f6a7-1111-4222-8333-444455556667'
const customerSentinelId='e5f6a7b8-1111-4222-8333-444455556668'
const serverSentinelId='f6a7b8c9-1111-4222-8333-444455556669'
const actorSentinelId='a7b8c9d0-1111-4222-8333-444455556660'

const ORDER_HIDDEN_KEYS=[
  'servicePolicyRevision','serviceRateBps','serviceBase','serviceAmount','serviceCurrency',
  'serviceRemovedAt','serviceRemovedAmount','serviceRemovalId',
  'discountType','discountValue','discountAmount','discountReason',
  'subtotal','taxAmount','taxBreakdown','tipAmount','total',
  'saleId','customerId','serverId','createdBy','cancellationReason','cancelledAt',
  'deliveryAddress','deliveryPhone','deliveryNotes','driverName','driverPhone','deliveryFee',
] as const

test.each(['charged','removed'] as const)(
  'strips service charge and internal order fields before rendering kitchen ticket (AC-038/R09): %s',
  mode=>{
    const batch:Parameters<typeof ticketState>[1]={
      id:ticketBatchUuid,
      tenantId:tenantUuid,
      restaurantOrderId:orderUuid,
      offlineSubmittedAt:null,
      offlineHandoff:null,
      offlineHandoffRevision:null,
      offlineHandoffAt:null,
      offlineDeliveryRequired:false,
      batchNo:5,
      leftScreenAt:null,
      status:'preparing',
      createdAt:new Date('2026-12-20T09:15:00.222Z'),
      updatedAt:new Date('2026-12-20T09:16:00.333Z'),
      historical:false,
      items:[{
        id:ticketItemUuid,
        tenantId:tenantUuid,
        kitchenOrderId:ticketBatchUuid,
        restaurantOrderItemId:orderItemUuid,
        submittedQuantity:3,
        legacyBaselineQuantity:null,
        status:'preparing',
        itemName:'Grilled Sea Bass',
        notes:'No garlic, extra lemon',
        // Simulate a legacy DB modifier payload carrying a price field that kitchenDocument must not emit.
        modifiers:[{name:'Mint',price:'9.456'}] as unknown as Parameters<typeof ticketState>[1]['items'][number]['modifiers'],
        remainingQuantity:2,
        voidedQuantity:1,
      }],
    }
    const order:Parameters<typeof ticketState>[0]={
      policyCursor:'0',
      revision:'0',
      splitMode:null,
      splitCurrency:null,
      splitAutomaticBatchId:null,
      splitAllocationDigest:null,
      pendingOfflineActionId:null,
      clientOrderId:null,
      originDeviceId:null,
      servicePolicyRevision:7,
      serviceRateBps:1250,
      serviceBase:'12.340',
      serviceAmount:mode==='removed'?'0.000':'1.543',
      serviceCurrency:'KWD',
      serviceRemovedAt:mode==='removed'?new Date('2026-12-20T09:20:00.789Z'):null,
      serviceRemovedAmount:mode==='removed'?'1.543':null,
      serviceRemovalId:mode==='removed'?removalSentinelId:null,
      id:orderUuid,
      tenantId:tenantUuid,
      orderNo:'ORD-019',
      tableId:tableUuid,
      customerId:customerSentinelId,
      branchId:branchUuid,
      orderType:'dine_in',
      status:'open',
      customerCount:2,
      discountType:'fixed',
      discountValue:'2.345',
      discountAmount:'2.345',
      discountReason:'INTERNAL-DISCOUNT-SECRET-R09',
      subtotal:'12.340',
      taxAmount:'0.876',
      taxBreakdown:[{rate:'5%',sentinel:'TAX-BREAKDOWN-R09'}],
      tipAmount:'0.654',
      total:mode==='removed'?'13.869':'15.412',
      saleId:saleSentinelId,
      cancellationReason:'INTERNAL-CANCEL-SECRET-R09',
      cancelledAt:null,
      deliveryAddress:'PRIVATE-ADDRESS-R09',
      deliveryPhone:'555-PRIVATE-R09',
      deliveryNotes:'INTERNAL-DELIVERY-SECRET-R09',
      driverName:'PRIVATE-DRIVER-R09',
      driverPhone:'555-DRIVER-R09',
      estimatedDeliveryTime:null,
      actualDeliveryTime:null,
      deliveryStatus:'pending',
      deliveryFee:'0.432',
      deliveryPolicyState:'unclassified',
      deliveryAreaId:null,
      deliveryAreaName:null,
      deliveryAcceptedAt:null,
      deliveryPolicyRevision:null,
      deliveryDecisionRevision:0,
      deliveryEligibleAmount:null,
      deliveryBaseFee:null,
      deliveryMinimumOrder:null,
      deliveryFreeFrom:null,
      deliveryOrdinaryFee:null,
      deliveryDecision:null,
      deliveryPlatformId:null,
      platformReference:null,
      platformNameSnapshot:null,
      platformOrigin:null,
      platformCommissionBps:null,
      platformPolicyRevision:null,
      platformCurrency:null,
      platformAcceptedAt:null,
      platformSource:false,
      serverId:serverSentinelId,
      createdBy:actorSentinelId,
      createdAt:new Date('2026-12-20T09:10:00.111Z'),
      updatedAt:new Date('2026-12-20T09:20:00.789Z'),
      items:[],
      kitchenOrders:[batch],
      hasSent:true,
      unsentQuantity:0,
    }

    // Real projection step executed by kitchenTickets before GET /api/kitchen-orders/[id]
    // hands the payload to useKitchenTicket -> kitchenDocument.
    const projected=ticketState(order,batch)
    for(const key of ORDER_HIDDEN_KEYS){
      expect(projected).not.toHaveProperty(key)
    }

    const orderSentinels=[
      '12.340','1.543','1250','KWD','2.345','INTERNAL-DISCOUNT-SECRET-R09',
      '0.876','TAX-BREAKDOWN-R09','0.654','15.412','13.869','0.432',
      'INTERNAL-CANCEL-SECRET-R09','PRIVATE-ADDRESS-R09','555-PRIVATE-R09',
      'INTERNAL-DELIVERY-SECRET-R09','PRIVATE-DRIVER-R09','555-DRIVER-R09',
      removalSentinelId,saleSentinelId,customerSentinelId,serverSentinelId,actorSentinelId,
      ...(mode==='removed'?['0.000']:[]),
    ]
    const projectedJson=JSON.stringify(projected)
    for(const sentinel of orderSentinels){
      expect(projectedJson).not.toContain(sentinel)
    }
    expect(projected).toMatchObject({
      branchId:branchUuid,
      orderNo:'ORD-019',
      orderType:'dine_in',
      batchNo:5,
      totalItems:2,
      preparingItems:2,
    })

    const {leftScreenAt,createdAt,items,...ticketFields}=projected
    const html=kitchenDocument(
      {
        ...ticketFields,
        createdAt:createdAt.toISOString(),
        ...(leftScreenAt?{leftScreenAt:leftScreenAt.toISOString()}:{}),
        printItems:items.map(item=>({
          ...item,
          modifiers:item.modifiers as {name:string}[]|null,
        })),
        withdrawals:[],
      },
      capturePrintContext(),
      key=>key,
    )
    for(const sentinel of [...orderSentinels,'9.456','serviceAmount','service_charge','serviceRemovalId']){
      expect(html).not.toContain(sentinel)
    }
    expect(html).not.toMatch(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/i)

    expect(html).toContain('<bdi dir="ltr">ORD-019</bdi>')
    expect(html).toContain('<bdi dir="ltr">5</bdi>')
    expect(html).toContain('Grilled Sea Bass')
    expect(html).toContain('Mint')
    expect(html).toContain('No garlic, extra lemon')
    expect(html).toContain('<div>submitted <bdi dir="ltr">3</bdi></div>')
    expect(html).toContain('<div>withdrawn <bdi dir="ltr">1</bdi></div>')
    expect(html).toContain('<div>remaining <bdi dir="ltr">2</bdi></div>')
  },
)
