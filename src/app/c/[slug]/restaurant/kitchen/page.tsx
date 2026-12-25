'use client'

import {useSession} from 'next-auth/react'
import { kitchenOutcome, restaurantCommandSucceeded } from '@/lib/pos/checkout-intent'
import { Button as Action } from '@ui-sdk/react/button'
import { useRef, useState, useCallback, useEffect } from 'react'
import { KitchenAutoPrintToggle } from '@/components/restaurant/KitchenAutoPrintToggle'
import { KitchenPrintBaseline } from '@/components/restaurant/KitchenPrintBaseline'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { OfflineDelivery } from '@/components/restaurant/OfflineDelivery'
import { KitchenHistory, KitchenPrintActions } from '@/components/restaurant/KitchenPrintActions'
import { Retractions } from '@/components/restaurant/Retractions'
import { useTranslations } from 'next-intl'
import { ChefHat, Clock, CheckCircle, Users, RefreshCw, Loader2 } from 'lucide-react'
import { OrderTypeIcon } from '@/components/pos/OrderTypeIcon'
import { useRealtimeData } from '@/hooks'
import { usePermission } from '@/hooks/usePermission'
import { PageLoading } from '@/components/ui/loading-spinner'
import { toast } from '@/components/ui/toast'

interface KitchenItem {
  id: string
  status: string
  restaurantOrderItemId: string
  itemName: string
  quantity: number
  modifiers: {name?:string;id?:string}[]
  notes: string | null
}

import { publicNumber } from '@/lib/print/documents'
import { boardMode, kitchenOutputs, visibleOnBoard, type OutputBranch } from '@/lib/print/output-mode'

interface KitchenOrder {
  branchId: string
  active?:boolean
  serverName?:string|null
  batchNo?:number|null
  paid?:boolean
  collected?:boolean
  collectedByCashier?:boolean
  collectedAt?:string|null
  id: string
  status: string
  createdAt: string
  updatedAt: string
  restaurantOrderId: string
  orderNo: string
  orderType: 'dine_in' | 'takeaway' | 'delivery' | 'drive_through'
  tableName: string | null
  tableArea: string | null
  items: KitchenItem[]
  totalItems: number
  pendingItems: number
  preparingItems: number
  readyItems: number
  servedItems: number
}

const statusColors: Record<string, string> = {
  pending: 'bg-pp-surface-2 border-pp-border-strong',
  preparing: 'bg-pp-warning-soft border-pp-warning',
  ready: 'bg-pp-success-soft border-pp-success',
  served: 'bg-pp-info-soft border-pp-info',
  cancelled: 'bg-pp-danger-soft border-pp-danger',
}

const itemStatusColors: Record<string, string> = {
  pending: 'bg-pp-surface-3',
  preparing: 'bg-pp-warning-soft border border-pp-warning/30',
  ready: 'bg-pp-success-soft border border-pp-success/30',
  served: 'bg-pp-info-soft border border-pp-info/30',
  cancelled: 'bg-pp-danger-soft border border-pp-danger/30 line-through',
}

const orderTypeBadgeColors: Record<string, string> = {
  dine_in: 'bg-pp-surface-2 text-pp-fg-soft border border-pp-border',
  takeaway: 'bg-pp-warning-soft text-pp-warning',
  delivery: 'bg-pp-info-soft text-pp-info',
  drive_through: 'bg-pp-accent-soft text-pp-accent',
}

// Get the next status in the workflow
function getNextStatus(currentStatus: string): string | null {
  const workflow: Record<string, string> = {
    pending: 'preparing',
    preparing: 'ready',
    ready: 'served',
  }
  return workflow[currentStatus] || null
}

export default function KitchenDisplayPage() {
  const {data}=useSession()
  const user=data?.user
  return <KitchenPrintBaseline><KitchenBoard key={JSON.stringify([user?.tenantId,user?.id,user?.role])}/></KitchenPrintBaseline>
}

function KitchenBoard() {
  const company=useCompanyOptional()
  const t = useTranslations('restaurant')
  const tNav = useTranslations('nav')
  const tPos = useTranslations('pos')
  const statusLabels: Record<string, string> = {
    pending: t('kitchenStatus.pending'),
    preparing: t('kitchenStatus.preparing'),
    ready: t('kitchenStatus.ready'),
    served: t('kitchenStatus.served'),
    cancelled: t('kitchenStatus.cancelled'),
  }

  const orderTypeLabels: Record<string, string> = {
    dine_in: tPos('orderType.dineIn'),
    takeaway: tPos('orderType.takeaway'),
    delivery: tPos('orderType.delivery'),
    drive_through: tPos('orderType.driveThrough'),
  }

  const [outputRead,setOutputRead] = useState<{
    status: 'unknown' | 'loaded' | 'failed'
    branches: OutputBranch[] | null
  }>({status:'unknown',branches:null})
  const outputs = outputRead.branches ?? []
  const readOnly = outputRead.branches === null
  // The station of the kitchen belongs to the roles that drive it: a person
  // without the permission sees the cards, and no action of the station.
  const stationLocked = !usePermission('manageRestaurantOrders')
  const printable = (id:string) => boardMode(outputRead.branches,id)==='kitchen_pc'
  const [selected,setSelected] = useState('')
  useEffect(()=>{
    let disposed = false
    let sequence = 0
    async function refresh() {
      const current = ++sequence
      try {
        const res = await fetch('/api/kitchen-orders?view=outputs')
        const rows = res.ok ? (await res.json()).branches : null
        if (!Array.isArray(rows) || rows.some(row=>!row?.id || !kitchenOutputs.includes(row.outputMode?.kitchen))) throw new Error()
        if (!disposed && current===sequence) {
          setOutputRead({status:'loaded',branches:rows})
          setSelected(id=>rows.length>1 && rows.some(row=>row.id===id) ? id : '')
        }
      } catch {
        if (!disposed && current===sequence) setOutputRead(old=>({...old,status:'failed'}))
      }
    }
    void refresh()
    const timer = setInterval(refresh,15000)
    window.addEventListener('focus', refresh)
    return ()=>{ disposed=true; clearInterval(timer); window.removeEventListener('focus',refresh) }
  },[])
  const [orders, setOrders] = useState<KitchenOrder[]>([])
  const [loading, setLoading] = useState(true)
  const [updatingItem, setUpdatingItem] = useState<string | null>(null)
  const [updatingOrder, setUpdatingOrder] = useState<string | null>(null)

  // Fetch active kitchen orders
  const cursor=useRef('')
  const scope=useRef<string|null>(null)
  const [deliveryEnabled,setDeliveryEnabled]=useState(false)
  const [scopeKey,setScopeKey]=useState<string|null>(null)
  const [observationEpoch,setObservationEpoch]=useState(0)
  const baseline=useRef(0)
  const generation=useRef(0)
  const observed=useRef(new Set<string>())
  const reading=useRef(new Set<string>())
  const [accessLost,setAccessLost]=useState(false)
  const clearBoard=useCallback(()=>{
    generation.current++
    cursor.current=''
    scope.current=null
    observed.current.clear()
    setAccessLost(true)
    setOrders([])
  },[])
  const [refreshing,setRefreshing]=useState(false)
  const fetchOrders = useCallback(async () => {
    const read=++generation.current
    const previous=cursor.current
    try {
      const res = await fetch('/api/kitchen-orders?activeOnly=true&sortOrder=asc')
      if(read!==generation.current)return
      if(res.status===401||res.status===403){clearBoard();return}
      if (!res.ok) throw new Error(t('kitchen.fetchFailed'))
      const data = await res.json()
      if(read!==generation.current)return
      scope.current=res.headers?.get('X-Kitchen-Scope')??null
      setScopeKey(scope.current)
      setDeliveryEnabled(!!scope.current && res.headers?.get('X-Kitchen-Offline-Delivery')==='1')
      setObservationEpoch(n=>n+1)
      setAccessLost(false)
      setOrders(data)
      observed.current=new Set(data.map((row:KitchenOrder)=>row.id))
      baseline.current=Date.now()
      const time=res.headers?.get('X-Server-Time')
      if(!time)return
      cursor.current=new Date(Date.parse(time)-30000).toISOString()
      let query='departedSince='+encodeURIComponent(previous||cursor.current)
      while(read===generation.current){
        const response=await fetch('/api/kitchen-orders?'+query)
        if(read!==generation.current)return
        if(response.status===401||response.status===403){clearBoard();return}
        if(!response.ok)throw new Error('Departure read failed')
        if(scope.current && scope.current!==response.headers.get('X-Kitchen-Scope')){clearBoard();return}
        const page=await response.json()
        if(read!==generation.current)return
        for(const row of page.data)observed.current.add(row.id)
        if(!page.hasMore)break
        if(!page.cursor?.id)throw new Error('Missing departure boundary')
        query='departedSince='+encodeURIComponent(previous||cursor.current)+'&afterId='+page.cursor.id+'&afterUpdatedAt='+encodeURIComponent(page.cursor.updatedAt)
      }
      setRefreshing(false)
    } catch (error) {
      console.error('Error fetching kitchen orders:', error)
    } finally {
      setLoading(false)
    }
  }, [t,clearBoard])

  // Initial fetch
  useEffect(() => {
    fetchOrders()
  }, [fetchOrders])

  // Real-time updates
  const { isRealtime } = useRealtimeData(async()=>{
    // Leave one reconciliation interval for the full read before the 60s deadline.
    if(!cursor.current || Date.now()-baseline.current>=45000)return fetchOrders()
    const read=++generation.current
    const query='updatedSince='+encodeURIComponent(cursor.current)
    let tail=''
    try{
      for(let i=0;i<10;i++){
        const res=await fetch('/api/kitchen-orders?'+query+tail)
        if(read!==generation.current)return
        if(res.status===401||res.status===403){clearBoard();return}
        if(!res.ok)throw new Error()
        if(scope.current && scope.current!==res.headers.get('X-Kitchen-Scope')){
          clearBoard()
          return fetchOrders()
        }
        const page=await res.json()
        if(read!==generation.current)return
        if(!page.data?.length && !page.hasMore)return
        if(!page.cursor?.id || !page.cursor.updatedAt)break
        for(const row of page.data)observed.current.add(row.id)
        setOrders(old=>{
          const map=new Map(old.map(row=>[row.id,row]))
          for(const row of page.data)if(row.active)map.set(row.id,row);else map.delete(row.id)
          return [...map.values()].sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt))
        })
        cursor.current=page.cursor.updatedAt
        if(!page.hasMore)return
        tail='&afterId='+page.cursor.id+'&afterUpdatedAt='+encodeURIComponent(page.cursor.updatedAt)
      }
    }catch{if(read!==generation.current)return}
    setRefreshing(true)
    await fetchOrders()
  }, {
    reconcile:true,refreshOnMount:false,requiresCompanyScope:false,
    coalesceKey:'kitchen-board-'+observationEpoch,
    onKitchenCreation:async ({id})=>{
      if(accessLost||observed.current.has(id)||reading.current.has(id))return
      const read=generation.current
      reading.current.add(id)
      try {
        const response=await fetch('/api/kitchen-orders/'+encodeURIComponent(id))
        if(read!==generation.current)return
        if(response.status===401||response.status===403){clearBoard();return}
        if(!response.ok)return
        if(scope.current && scope.current!==response.headers.get('X-Kitchen-Scope')){
          clearBoard()
          return fetchOrders()
        }
        const ticket:KitchenOrder=await response.json()
        if(read!==generation.current||ticket.id!==id||typeof ticket.active!=='boolean'||!Array.isArray(ticket.items))return
        observed.current.add(id)
        if(ticket.active)setOrders(old=>old.some(order=>order.id===id)?old:[...old,ticket])
      } catch {
        // The scheduled reconciliation retries persisted work after a failed detail read.
      } finally {reading.current.delete(id)}
    },
    entityType: ['kitchen-order', 'restaurant-order'],
    enabled: true,
  })

  // Update individual item status
  async function handleUpdateItemStatus(kitchenOrderId: string, itemId: string, currentStatus: string, quantity: number) {
    const nextStatus = getNextStatus(currentStatus)
    if (!nextStatus) return

    setUpdatingItem(itemId)
    try {
      const res = await fetch(`/api/kitchen-orders/${kitchenOrderId}/items/${itemId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ status: nextStatus, expectedStatus:currentStatus, expectedRemainingQuantity:quantity }),
      })

      if (!res.ok) throw new Error()

      const result = await res.json()
      if (result?.item?.id !== itemId || result.item.status !== nextStatus) throw new Error(t('kitchen.updateFailed'))
      await fetchOrders()
    } catch {
      await fetchOrders()
      toast.error(t('kitchen.updateFailed'))
    } finally {
      setUpdatingItem(null)
    }
  }

  async function bump(order:KitchenOrder) {
    const key=order.id+'bump'
    const token=attempts.current.get(key)??crypto.randomUUID()
    attempts.current.set(key,token)
    setUpdatingOrder(order.id)
    try {
      const response=await fetch('/api/kitchen-orders/'+order.id,{method:'PUT',
        headers:{'Content-Type':'application/json','Idempotency-Key':token},body:JSON.stringify({action:'bump'})})
      const result=await response.json()
      if(!response.ok || result.id!==order.id || !restaurantCommandSucceeded('bump',result)) throw new Error()
      attempts.current.delete(key)
    } catch {toast.error(t('commandFailed'))}
    finally {setUpdatingOrder(null)}
    await fetchOrders()
  }

  type BulkAction='all_ready'|'mark_served'
  const attempts=useRef(new Map<string,string>())
  const [retry,setRetry]=useState<Record<string,BulkAction|undefined>>({})
  async function bulk(order:KitchenOrder,action:BulkAction){
    const key=order.id+action
    const token=attempts.current.get(key)??crypto.randomUUID()
    attempts.current.set(key,token)
    setUpdatingOrder(order.id)
    try {
      const response=await fetch('/api/kitchen-orders/'+order.id,{
        method:'PUT',headers:{'Content-Type':'application/json','Idempotency-Key':token},body:JSON.stringify({action})})
      if(!response.ok){
        if(response.status===409)attempts.current.delete(key)
        throw new Error()
      }
      const data=await response.json()
      const outcome=kitchenOutcome(data,order.id,action)
      if(outcome==='unknown')throw new Error()
      attempts.current.delete(key)
      if(outcome==='partial'||outcome==='failed') {
        toast.error(t('bulkFailed',{count:data.results.filter((r:{outcome:string})=>r.outcome==='failed').length}))
        setRetry(prev=>({...prev,[order.id]:action}))
      }else{
        setRetry(prev=>({...prev,[order.id]:undefined}))
        if(outcome==='complete')toast.success(t(action==='all_ready'?'kitchen.allReadyDone':'kitchen.allServedDone'))
        else toast.error(t('bulkSkipped'))
      }
    }catch{
      setRetry(prev=>({...prev,[order.id]:action}))
      toast.error(t('commandFailed'))
    }finally{
      await fetchOrders()
      setUpdatingOrder(null)
    }
  }

  // Calculate time since order was created. The arithmetic stays as it is; only
  // the wording around the same values is translated.
  function getTimeSinceCreated(createdAt: string): string {
    const created = new Date(createdAt)
    const now = new Date()
    const diffMinutes = Math.floor((now.getTime() - created.getTime()) / (1000 * 60))

    if (diffMinutes < 1) return t('kitchen.elapsed.justNow')
    if (diffMinutes < 60) {
      return t('kitchen.elapsed.minutesAgo', {
        count: diffMinutes,
        countText: String(diffMinutes),
      })
    }
    const hours = Math.floor(diffMinutes / 60)
    const mins = diffMinutes % 60
    return t('kitchen.elapsed.hoursMinutesAgo', {
      hours,
      hoursText: String(hours),
      minutes: mins,
      minutesText: String(mins),
    })
  }

  const visible = (id:string) => visibleOnBoard(outputRead.branches,selected,id)
  const displayed = orders.filter(order=>visible(order.branchId))
  const disabled = displayed.length === 0 && outputs.length > 0 && !outputs.some(row=>visible(row.id))
  if (loading) {
    return <PageLoading text={t('kitchen.loading')} />
  }

  return (
    <div className="h-full flex flex-col -m-5">
      {/* Header */}
      <div className="px-4 py-3 bg-pp-surface text-pp-fg border-b border-pp-border flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <ChefHat size={24} />
          <h1 className="text-xl font-bold">{tNav('labels.kitchenDisplay')}</h1>
          {isRealtime && (
            <span className="flex items-center gap-1 text-xs bg-pp-success-soft text-pp-success px-2 py-0.5 rounded-full">
              <span className="w-2 h-2 bg-pp-success rounded-full animate-pulse" />
              {t('kitchen.live')}
            </span>
          )}
        </div>
        <Action
          onClick={fetchOrders}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-2 px-3 py-1.5 text-sm bg-pp-surface-2 hover:bg-pp-surface-3 text-pp-fg border border-pp-border rounded transition-colors"
        >
          <RefreshCw size={16} />
          {t('kitchen.refresh')}
        </Action>
      </div>

      {!accessLost && readOnly && (
        <p role="status" className="shrink-0 bg-pp-warning-soft px-4 py-2 text-pp-fg">{t('kitchen.outputsUnknown')}</p>
      )}
      {!accessLost && !stationLocked && <Retractions key={'retractions:'+scopeKey} visible={visible} printable={printable} readOnly={readOnly || stationLocked} />}
      <section className="min-w-0 max-h-[40dvh] shrink-0 overflow-y-auto bg-pp-surface-2">
        {outputs.length>1 && <div className="flex flex-wrap gap-2 p-2">
          {[{id:'',name:t('output.all')},...outputs].map(row=><Action key={row.id} aria-pressed={selected===row.id}
            className="h-auto min-h-[44px] min-w-[44px] max-w-full break-all px-3 aria-pressed:font-bold" onClick={()=>setSelected(row.id)}>{row.name}</Action>)}
        </div>}
        {!accessLost && outputs.filter(row=>row.outputMode.kitchen==='kitchen_pc').map(row=>
          <div key={row.id}>
            {visible(row.id) && <div className="px-2 pt-2 font-medium [overflow-wrap:anywhere]">{row.name}</div>}
            {company && !stationLocked && <KitchenAutoPrintToggle tenantId={company.tenantId} branchId={row.id}
              screen="kds" mode={row.outputMode.kitchen} showControls={visible(row.id)}/>}
            {visible(row.id) && !stationLocked && <KitchenHistory key={scopeKey} branchId={row.id}
              records={displayed.filter(order=>order.branchId===row.id)}/>}
          </div>)}
      </section>

      {deliveryEnabled && !accessLost && !readOnly && !stationLocked && <OfflineDelivery key={'delivery:'+scopeKey} scope={scopeKey} visible={visible} printable={printable}/>}
      {/* Orders Grid */}
      <div className="flex-1 overflow-auto p-4 bg-pp-bg">
        {refreshing && !accessLost && <p role="status">{t("refreshingKitchen")}</p>}
        {disabled ? <p className="p-4">{t('output.disabled')}</p> : !displayed.length && outputRead.status !== 'loaded' ? (
          <p role="status">{t(outputRead.status==='failed'?'kitchen.fetchFailed':'kitchen.loading')}</p>
        ) : displayed.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-pp-fg-muted">
            <ChefHat size={64} className="mb-4 opacity-50" />
            <p className="text-xl font-medium">{t('kitchen.empty')}</p>
            <p className="text-sm">{t('kitchen.emptyHint')}</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {displayed.map((order) => (
              <div
                key={order.id} data-batch-id={order.id}
                className={`min-w-0 break-words rounded border-2 overflow-hidden shadow-pp-xs ${statusColors[order.status]}`}
              >
                {printable(order.branchId) && !stationLocked &&
                  <KitchenPrintActions batch={order} screen="kds" branchId={order.branchId} mode="kitchen_pc"/>}
                {!readOnly && !stationLocked && order.paid && order.orderType==='dine_in' && (
                  <Action className="h-auto min-h-[44px] min-w-[44px] max-w-full px-3" disabled={updatingOrder===order.id}
                    onClick={()=>bump(order)}>{t('paidBump')}</Action>
                )}
                <div className="flex flex-wrap justify-between gap-2 px-3 pt-2 text-sm">
                  {order.batchNo!=null && <span>{t('ticketBatch',{number:String(order.batchNo)})}</span>}
                  {order.serverName && <bdi className="break-words">{order.serverName}</bdi>}
                </div>
                {/* Card Header */}
                <div className="p-3 bg-pp-surface/70 border-b border-pp-border">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <span className="font-bold text-lg text-pp-fg">
                      <bdi dir="ltr">{publicNumber(order.orderNo)}</bdi>
                    </span>
                    <div className="flex flex-wrap items-center gap-1">
                      <span className={`px-2 py-0.5 text-xs font-medium rounded-full inline-flex items-center gap-1 ${orderTypeBadgeColors[order.orderType]}`}>
                        <OrderTypeIcon type={order.orderType} size={12} />
                        {orderTypeLabels[order.orderType]}
                      </span>
                      {order.paid && order.orderType !== 'dine_in' && (
                        <span className="rounded-full bg-pp-success-soft px-2 py-0.5 text-xs font-medium text-pp-success">
                          {t('paid')}
                        </span>
                      )}
                      {order.collectedByCashier && (
                        <span className="rounded-full bg-pp-info-soft px-2 py-0.5 text-xs font-medium text-pp-info">
                          {t('customerDisplay.pickup.collectedByCashier')}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-sm">
                    <div className="flex items-center gap-2">
                      {order.tableName && (
                        <span className="font-medium text-pp-fg-soft">
                          {order.tableName}
                          {order.tableArea && (
                            <span className="text-pp-fg-muted text-xs ms-1">({order.tableArea})</span>
                          )}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1 text-pp-fg-muted">
                      <Clock size={14} />
                      <span>{getTimeSinceCreated(order.createdAt)}</span>
                    </div>
                  </div>
                </div>

                {/* Card Body - Items */}
                <div className="p-3 space-y-2">
                  {order.items.map(item => {
                    const content = (
                      <div className="flex w-full items-start justify-between">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-pp-fg">
                              {item.quantity}x {item.itemName}
                            </span>
                            {updatingItem === item.id && (
                              <Loader2 size={14} className="animate-spin text-pp-fg-soft" />
                            )}
                          </div>
                          {item.modifiers?.map((modifier,index)=>modifier?.name && (
                            <p key={modifier.id ?? index} className="text-sm break-words"><bdi>{modifier.name}</bdi></p>
                          ))}
                          {item.notes && (
                            <p className="text-xs text-pp-fg-soft mt-1 italic">
                              {item.notes}
                            </p>
                          )}
                        </div>
                        <span className="text-xs font-medium text-pp-fg-soft ms-2">
                          {statusLabels[item.status]}
                        </span>
                      </div>
                    )
                    const className = `min-h-[44px] w-full whitespace-normal text-start p-2 rounded ${itemStatusColors[item.status]}`
                    if (readOnly || stationLocked) return <div key={item.id} className={className}>{content}</div>
                    const finished = item.status === 'served' || item.status === 'cancelled'
                    return (
                      <Action
                        key={item.id}
                        onClick={() => handleUpdateItemStatus(order.id, item.id, item.status, item.quantity)}
                        disabled={updatingItem === item.id || finished}
                        className={`${className} h-auto transition-all disabled:opacity-60 ${finished ? 'cursor-default' : 'hover:opacity-80 cursor-pointer'}`}
                      >
                        {content}
                      </Action>
                    )
                  })}
                </div>

                <p className="px-3 text-sm">{t('portions',{served:order.servedItems,total:order.totalItems})}</p>
                {!readOnly && !stationLocked && retry[order.id] && <Action className="h-auto min-h-[44px] min-w-[44px] max-w-full px-3" disabled={updatingOrder===order.id}
                  onClick={()=>bulk(order,retry[order.id]!)}>{t('retryKitchen')}</Action>}
                {/* Card Footer - Actions */}
                {!readOnly && !stationLocked && <div className="p-3 bg-pp-surface/70 border-t border-pp-border flex gap-2">
                  {(order.pendingItems > 0 || order.preparingItems > 0) && (
                    <Action
                      onClick={() => bulk(order,'all_ready')}
                      disabled={updatingOrder === order.id}
                      className="min-h-[44px] xl:min-h-0 flex-1 flex items-center justify-center gap-1 px-3 py-2 text-sm font-medium text-pp-success bg-pp-success-soft hover:opacity-90 rounded transition-colors disabled:opacity-50"
                    >
                      {updatingOrder === order.id ? (
                        <Loader2 size={16} className="animate-spin" />
                      ) : (
                        <CheckCircle size={16} />
                      )}
                      {t('kitchen.allReady')}
                    </Action>
                  )}
                  {order.readyItems > 0 && (
                    <Action
                      onClick={() => bulk(order,'mark_served')}
                      disabled={updatingOrder === order.id}
                      className="min-h-[44px] xl:min-h-0 flex-1 flex items-center justify-center gap-1 px-3 py-2 text-sm font-medium text-pp-info bg-pp-info-soft hover:opacity-90 rounded transition-colors disabled:opacity-50"
                    >
                      {updatingOrder === order.id ? (
                        <Loader2 size={16} className="animate-spin" />
                      ) : (
                        <Users size={16} />
                      )}
                      {t('kitchen.markServed')}
                    </Action>
                  )}
                </div>}

                {/* Progress Bar */}
                <div className="h-1 flex bg-pp-surface-3">
                  {order.totalItems > 0 && (
                    <>
                      <div
                        className="bg-pp-success transition-all"
                        style={{ width: `${(order.servedItems / order.totalItems) * 100}%` }}
                      />
                      <div
                        className="bg-pp-info transition-all"
                        style={{ width: `${(order.readyItems / order.totalItems) * 100}%` }}
                      />
                      <div
                        className="bg-pp-warning transition-all"
                        style={{ width: `${(order.preparingItems / order.totalItems) * 100}%` }}
                      />
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
