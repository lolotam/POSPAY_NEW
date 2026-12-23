import { beginIntent, clearIntent, getPendingAttempt, persistAttempt, restaurantCommandSucceeded } from './checkout-intent'
import { canParkRegisterOrder } from './restaurant-open-orders'
export interface ConfirmedLine {
  id: string
  quantity: number
  unitPrice?: string
  notes?: string | null
  modifiers?: {id:string;name:string;price:string}[]
  sentQuantity: number
  unsentQuantity: number
  voidedQuantity: number
}
export interface ConfirmedBill {
  id: string
  updatedAt: string
  items: ConfirmedLine[]
  paid?: boolean
  status?: string
  splitMode?: string | null
  saleId?: string|null
  orderType?: 'dine_in'|'takeaway'|'delivery'|'drive_through'
  tableId?: string|null
  subtotal?: string
  discountAmount?: string
  taxAmount?: string
  hasSent?: boolean
  total?: string
  tipAmount?: string
  deliveryAddress?: string | null
  deliveryPhone?: string | null
  deliveryNotes?: string | null
  deliveryFee?: string
  // Station 5.2: the accepted service snapshot and removal evidence.
  servicePolicyRevision?: number | null
  serviceRateBps?: number | null
  serviceBase?: string | null
  serviceAmount?: string | null
  serviceCurrency?: string | null
  serviceRemovedAt?: string | null
  serviceRemovedAmount?: string | null
  serviceRemovalId?: string | null
  pendingOfflineActionId?: string | null
}

export type SplitVersionChange = {
  orderId: string
  expectedUpdatedAt: string
  updatedAt: string
  splitMode: string | null
}

export type RestaurantVersion = { bill: ConfirmedBill; latest: string }

export function adoptSplitReview(
  review: RestaurantVersion | undefined,
  previous: ConfirmedBill | null,
  bill: ConfirmedBill,
): RestaurantVersion {
  const latest = review && review.bill === previous && Date.parse(review.latest) > Date.parse(bill.updatedAt)
    ? review.latest
    : bill.updatedAt
  return { bill, latest }
}

function confirm(order: ConfirmedBill, previous: ConfirmedBill | null) {
  if (!order?.id || (previous && order.id !== previous.id) || !Number.isFinite(Date.parse(order.updatedAt)) ||
      !Array.isArray(order.items) || order.items.some(item => !item?.id ||
        !Number.isInteger(item.quantity) || !Number.isInteger(item.unsentQuantity))) {
    throw new Error('Invalid bill response')
  }
  return order
}

export function createRestaurantQueue(fetcher: typeof fetch, actor?:()=>{tenantId:string;userId:string}|null) {
  let bill: ConfirmedBill | null = null
  let tail = Promise.resolve()
  let count = 0
  type Rejected={path:string;data:object;method:string}
  const drafts=new Map<string,Rejected>()
  let conflict:Rejected|null=null
  const reviewDraft=()=>drafts.get(bill?.id??'new')??null
  const hasUnresolvedCommand = () => !!(attempt || conflict || reviewDraft())
  let stored:{tenantId:string;userId:string;kind:'sale';billId:string}|null=null
  function finish(){
    if(stored)clearIntent(stored)
    stored=null
    attempt=null
  }
  let attempt: { path: string; method:string; body: string; key: string } | null = null

  function serialize<T>(operation: () => Promise<T>) {
    count++
    const result = tail.then(operation).finally(() => { count-- })
    tail = result.then(() => undefined, () => undefined)
    return result
  }

  async function post(path: string, data: object, method = 'POST',savedId?:string) {
    if(conflict||reviewDraft())throw new Error('Review changes before retry')
    const body = JSON.stringify(data)
    const user=actor?.()
    if(user){
      stored={...user,kind:'sale',billId:savedId??'command-'+(bill?.id??'new')}
      const previous=getPendingAttempt(stored)
      const endpoint='/api/restaurant-orders'+path
      if(previous){
        if(previous.endpoint!==endpoint || previous.method!==method || JSON.stringify(previous.body)!==body)
          throw new Error('Resolve the previous attempt')
        attempt={path,body,method,key:previous.key}
      }else{
        const intent=beginIntent(stored)
        if(!persistAttempt(intent,{endpoint,method:method as 'POST'|'PUT'|'DELETE',body:data}))throw new Error('Storage unavailable')
        attempt={path,body,method,key:intent.key}
      }
    }
    if (attempt && (attempt.method!==method || attempt.path !== path || attempt.body !== body)) throw new Error('Resolve the previous attempt')
    attempt ??= { path, method, body, key: crypto.randomUUID() }
    const response = await fetcher('/api/restaurant-orders' + path, {
      method, body, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': attempt.key },
    })
    if (!response.ok) {
      if(response.status===409){
        const rejected={path,data,method}
        if(path)conflict=rejected
        else drafts.set('new',rejected)
      }
      if(response.status>=400 && response.status<500 && response.status!==401)finish()
      throw new Error('Order refused')
    }
    return response.json()
  }

  return {
    resume: (id?:string)=>serialize(async()=>{
      const user=actor?.()
      if(!user)return null
      const scope={...user,kind:'sale' as const,billId:'command-'+(id??bill?.id??'new')}
      const saved=getPendingAttempt(scope)
      if(!saved)return null
      const prefix='/api/restaurant-orders'
      if(!saved.endpoint.startsWith(prefix) || !saved.body || typeof saved.body!=='object')throw new Error('Invalid command')
      const path=saved.endpoint.slice(prefix.length)
      if(!/^([/][a-zA-Z0-9-]+([/](send|items([/][a-zA-Z0-9-]+)?))?)?$/.test(path) ||
        (id && path.split('/')[1]!==id))throw new Error('Invalid command path')
      const data=JSON.stringify(saved.body)
      stored=scope
      attempt={body:data,key:saved.key,path,method:saved.method??'POST'}
      const result=await post(path,saved.body,attempt.method,scope.billId)
      const sending=path.endsWith('/send')
      if(sending && !restaurantCommandSucceeded('send',result))throw new Error('Invalid submission')
      const confirmed=confirm(sending?result.order:result,null)
      if(id && confirmed.id!==id)throw new Error('Unexpected order')
      bill=confirmed
      finish()
      return confirmed
    }),
    disputed:()=>conflict,
    reviewDraft,
    discardDraft:()=>drafts.delete(bill?.id??'new'),
    reapply:()=>serialize(async()=>{
      const id=bill?.id??'new'
      const rejected=reviewDraft()
      if(!rejected||conflict||bill?.paid||bill?.saleId)throw new Error('Review required')
      drafts.delete(id)
      try {
        const data=bill?{...rejected.data,expectedUpdatedAt:bill.updatedAt}:rejected.data
        const result=await post(rejected.path,data,rejected.method)
        const sending=rejected.path.endsWith('/send')
        if(sending && !restaurantCommandSucceeded('send',result))throw new Error('Invalid submission')
        bill=confirm(sending?result.order:result,bill)
        finish()
        return bill
      }catch(error){
        if(!conflict)drafts.set(id,rejected)
        throw error
      }
    }),
    hydrate: (order: ConfirmedBill) => {
      if(count || attempt) throw new Error('Pending mutation')
      const next=confirm(order,null)
      if(conflict){
        if(next.id!==bill?.id)throw new Error('Review the disputed bill first')
        drafts.set(next.id,conflict)
        conflict=null
      }
      bill=next
    },
    acceptSplitVersion: ({ orderId, expectedUpdatedAt, updatedAt, splitMode }: SplitVersionChange) => {
      if (!bill || bill.id !== orderId || bill.updatedAt !== expectedUpdatedAt || count || hasUnresolvedCommand()) return false
      bill = { ...bill, updatedAt, splitMode }
      return true
    },
    current: () => bill,
    pending: () => count > 0,
    hasUnresolvedCommand,
    park: () => {
      if (!bill || !canParkRegisterOrder(bill) || count || hasUnresolvedCommand()) return false
      bill = null
      return true
    },
    add: (header: object, line: object) => serialize(async () => {
      const previous = bill
      const response = previous
        ? await post('/' + previous.id + '/items', { ...line, expectedUpdatedAt: previous.updatedAt })
        : await post('', { ...header, items: [line] })
      bill = confirm(response, previous)
      finish()
      return bill
    }),
    correct: (lineId: string, fields: object) => serialize(async () => {
      if (!bill) throw new Error('Order required')
      const result = await post('/' + bill.id + '/items/' + lineId,
        { ...fields, expectedUpdatedAt: bill.updatedAt }, 'PUT')
      bill = confirm(result, bill)
      finish()
      return bill
    }),
    header: (fields: object) => serialize(async () => {
      if (!bill) throw new Error('Order required')
      bill = confirm(await post('/'+bill.id,{...fields,expectedUpdatedAt:bill.updatedAt},'PUT'),bill)
      finish()
      return bill
    }),
    changeService: (fields: { orderType?: string; tableId?: string | null }) => serialize(async () => {
      if (!bill || bill.hasSent) throw new Error('Cannot change service')
      const response = await post('/' + bill.id, { ...fields, expectedUpdatedAt: bill.updatedAt }, 'PUT')
      bill = confirm(response, bill)
      finish()
      return bill
    }),
    send: () => serialize(async () => {
      if (!bill) throw new Error('Order required')
      const result = await post('/' + bill.id + '/send', { expectedUpdatedAt: bill.updatedAt })
      if (!restaurantCommandSucceeded('send',result)) throw new Error('Invalid submission')
      bill = confirm(result.order, bill)
      finish()
      return { order: bill, batch: result.batch, sentQuantity: result.sentQuantity as number }
    }),
  }
}

export function canPayRestaurant(order:{id:string;items:{id:string}[];orderType?:string;tableId?:string|null;
  status?:string;paid?:boolean;saleId?:string|null}|null,pending:boolean) {
  return !!order?.id && !!order.items.length && !pending && !order.paid && !order.saleId &&
    (!order.status || ['open','closed'].includes(order.status)) &&
    (order.orderType==='dine_in' ? !!order.tableId : order.orderType==='delivery'||order.orderType==='takeaway'||order.orderType==='drive_through')
}
export function completionBody(saleId:string,expectedUpdatedAt:string) {
  return {status:'completed',saleId,skipSaleCreation:true,expectedUpdatedAt}
}

export async function recoverPaid(fetcher:typeof fetch,order:{id:string;saleId:string;updatedAt:string}){
 const endpoint='/api/restaurant-orders/'+order.id
 const send=(version:string)=>fetcher(endpoint,{method:'PUT',
   headers:{'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},
   body:JSON.stringify(completionBody(order.saleId,version))})
 let response=await send(order.updatedAt)
 if(response.status===409){
   const fresh=await fetcher(endpoint)
   const latest=await fresh.json()
   if(!fresh.ok||latest.id!==order.id||latest.saleId!==order.saleId||!latest.paid||!latest.updatedAt)throw new Error('Payment changed')
   if(latest.status==='completed')return latest
   response=await send(latest.updatedAt)
 }
 const result=await response.json()
 if(!response.ok || result.id!==order.id || result.saleId!==order.saleId || !restaurantCommandSucceeded('complete',result))
   throw new Error('Completion pending')
 return result
}
