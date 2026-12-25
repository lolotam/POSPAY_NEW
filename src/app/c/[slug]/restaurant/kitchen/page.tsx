'use client'

import {useSession} from 'next-auth/react'
import { kitchenOutcome, restaurantCommandSucceeded } from '@/lib/pos/checkout-intent'
import { Button as Action } from '@ui-sdk/react/button'
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog'
import { useRef, useState, useCallback, useEffect } from 'react'
import { KitchenAutoPrintToggle } from '@/components/restaurant/KitchenAutoPrintToggle'
import { KitchenPrintBaseline } from '@/components/restaurant/KitchenPrintBaseline'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'
import { OfflineDelivery } from '@/components/restaurant/OfflineDelivery'
import { KitchenHistory, KitchenPrintActions } from '@/components/restaurant/KitchenPrintActions'
import { Retractions } from '@/components/restaurant/Retractions'
import {
  KitchenStationSelector,
  historicalStationLabel,
  readStoredStationSelection,
  reconcileStationSelection,
  stationDisplayName,
  stationStorageKey,
  writeStoredStationSelection,
  type OperationalStation,
  type StationSelection,
} from '@/components/restaurant/KitchenStationSelector'
import { useTranslations, useLocale } from 'next-intl'
import { ChefHat, Clock, CheckCircle, Users, RefreshCw, Loader2 } from 'lucide-react'
import { OrderTypeIcon } from '@/components/pos/OrderTypeIcon'
import { useRealtimeData } from '@/hooks'
import { useEffectivePermissions } from '@/hooks/useEffectivePermissions'
import { hasPermission } from '@/lib/auth/roles'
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
  stationPortionId?: string | null
}

interface KitchenPortion {
  id: string
  stationId: string
  stationName: string
  stationNameAr: string
  leftScreenAt?: string | null
  departureReason?: string | null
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
  routingVersion?: number
  portions?: KitchenPortion[]
  leftScreenAt?: string | null
}

type BulkAction = 'all_ready' | 'mark_served'
type ConfirmAction = BulkAction | 'bump'

type PendingConfirm = {
  order: KitchenOrder
  action: ConfirmAction
  stations: string
}

type StationDiscovery = {
  branchId: string
  revision: number
  status: 'loaded' | 'failed'
  enabled: boolean
  stations: OperationalStation[]
}

type StationChoice = {
  branchId: string
  selection: StationSelection | null
  unavailable: boolean
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function readErrorCode(response: Response): Promise<string | null> {
  try {
    const data: unknown = await response.json()
    if (data && typeof data === 'object' && typeof (data as { code?: unknown }).code === 'string') {
      return (data as { code: string }).code
    }
  } catch {
    // Some refusals carry no JSON body.
  }
  return null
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
  const { data } = useSession()
  const user = data?.user
  const accountId = (user as { accountId?: string } | undefined)?.accountId
  const customRoleId = (user as { customRoleId?: string } | undefined)?.customRoleId
  const sessionVersion = (user as { sessionVersion?: number } | undefined)?.sessionVersion
  return (
    <KitchenPrintBaseline>
      <KitchenBoard
        key={JSON.stringify([user?.tenantId, user?.id, user?.role, customRoleId, accountId, sessionVersion])}
      />
    </KitchenPrintBaseline>
  )
}

function KitchenBoard() {
  const company=useCompanyOptional()
  const t = useTranslations('restaurant')
  const tNav = useTranslations('nav')
  const tPos = useTranslations('pos')
  const tStations = useTranslations('restaurant.kitchen.stations')
  const locale = useLocale()
  const { data: sessionData, status: sessionStatus } = useSession()
  const effective = useEffectivePermissions(false)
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

  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine)
  useEffect(() => {
    const up = () => setOnline(true)
    const down = () => setOnline(false)
    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    return () => {
      window.removeEventListener('online', up)
      window.removeEventListener('offline', down)
    }
  }, [])

  const role = sessionData?.user?.role
  const customRoleId = (sessionData?.user as { customRoleId?: string | null } | undefined)?.customRoleId
  const hasEffectiveMap = effective.permissions !== null
  const permissionsUnavailable = effective.stale || (effective.failed && !hasEffectiveMap && !!customRoleId)
  const canFallbackRole = !effective.loading && !permissionsUnavailable && !customRoleId && sessionStatus === 'authenticated' && !!role
  const canTake = hasEffectiveMap
    ? effective.permissions!.takeRestaurantOrders === true
    : (canFallbackRole && hasPermission(role, 'takeRestaurantOrders'))
  const canManage = hasEffectiveMap
    ? effective.permissions!.manageRestaurantOrders === true
    : (canFallbackRole && hasPermission(role, 'manageRestaurantOrders'))
  const canRead = canTake || canManage
  const stationLocked = !canManage || permissionsUnavailable
  const permissionsDenied = sessionStatus === 'authenticated' && !effective.loading && !permissionsUnavailable && !canRead

  const [outputRead,setOutputRead] = useState<{
    status: 'unknown' | 'loaded' | 'failed'
    branches: OutputBranch[] | null
  }>({status:'unknown',branches:null})
  const outputs = outputRead.branches ?? []
  const readOnly = outputRead.branches === null
  const printable = (id:string) => boardMode(outputRead.branches,id)==='kitchen_pc'
  const [selected,setSelected] = useState('')
  useEffect(()=>{
    if (!canRead || permissionsUnavailable) return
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
  },[canRead, permissionsUnavailable])
  const [orders, setOrders] = useState<KitchenOrder[]>([])
  const [loadedScope, setLoadedScope] = useState<string | null>(null)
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
  const contextEpoch=useRef(0)
  const observed=useRef(new Set<string>())
  const reading=useRef(new Set<string>())
  const attempts=useRef(new Map<string,string>())
  const [accessLost,setAccessLost]=useState(false)
  const [boardError,setBoardError]=useState(false)
  const [refreshing,setRefreshing]=useState(false)
  const [retry,setRetry]=useState<Record<string,BulkAction|undefined>>({})
  const [pendingConfirm,setPendingConfirm]=useState<PendingConfirm|null>(null)
  const [stationRevision,setStationRevision]=useState(0)
  const [stationDiscovery,setStationDiscovery]=useState<StationDiscovery|null>(null)
  const [stationChoice,setStationChoice]=useState<StationChoice|null>(null)
  const stationChoiceRef=useRef<StationChoice|null>(null)
  const prevDiscoveryEnabledRef=useRef<Record<string, boolean>>({})
  const setChoice=useCallback((next:StationChoice|null)=>{
    stationChoiceRef.current=next
    setStationChoice(next)
  },[])
  const clearContext=useCallback(()=>{
    generation.current++
    contextEpoch.current++
    cursor.current=''
    scope.current=null
    observed.current.clear()
    reading.current.clear()
    attempts.current.clear()
    setOrders([])
    setRetry({})
    setPendingConfirm(null)
    setBoardError(false)
    setScopeKey(null)
    setDeliveryEnabled(false)
    setAccessLost(false)
    setUpdatingItem(null)
    setUpdatingOrder(null)
    setObservationEpoch(n=>n+1)
  },[])
  const clearBoard=useCallback(()=>{
    generation.current++
    contextEpoch.current++
    cursor.current=''
    scope.current=null
    observed.current.clear()
    reading.current.clear()
    attempts.current.clear()
    setAccessLost(true)
    setOrders([])
    setRetry({})
    setPendingConfirm(null)
    setScopeKey(null)
    setDeliveryEnabled(false)
    setUpdatingItem(null)
    setUpdatingOrder(null)
  },[])
  useEffect(() => () => { contextEpoch.current++ }, [])

  const tenantId = sessionData?.user?.tenantId ?? ''
  const userId = sessionData?.user?.id ?? ''
  const targetBranchId = selected || (outputs.length === 1 ? outputs[0].id : '')
  const targetBranchIdRef = useRef(targetBranchId)
  useEffect(() => { targetBranchIdRef.current = targetBranchId }, [targetBranchId])
  const stationKey = tenantId && userId && targetBranchId
    ? stationStorageKey(tenantId, userId, targetBranchId)
    : ''
  const stationKeyRef = useRef(stationKey)
  useEffect(() => { stationKeyRef.current = stationKey }, [stationKey])
  const shouldDiscoverStations = canRead && !accessLost && !permissionsDenied && !permissionsUnavailable && UUID_RE.test(targetBranchId)
  const currentDiscovery = stationDiscovery && stationDiscovery.branchId === targetBranchId ? stationDiscovery : null
  const stationsStatus: 'idle' | 'loading' | 'loaded' | 'failed' = !shouldDiscoverStations
    ? 'idle'
    : !currentDiscovery
      ? 'loading'
      : currentDiscovery.status
  const routingEnabled = shouldDiscoverStations && currentDiscovery?.status === 'loaded' && currentDiscovery.enabled === true
  const availableStations = routingEnabled && currentDiscovery ? currentDiscovery.stations : []
  const stationSelection = routingEnabled && stationChoice?.branchId === targetBranchId ? stationChoice.selection : null
  const selectionUnavailable = routingEnabled && stationChoice?.branchId === targetBranchId && stationChoice.unavailable === true
  const selectedStationId = stationSelection?.mode === 'station' ? stationSelection.stationId : null
  const activeStation = selectedStationId
    ? availableStations.find(station => station.id.toLowerCase() === selectedStationId.toLowerCase())
    : undefined
  const activeStationName = activeStation
    ? stationDisplayName(activeStation, locale, tStations('general'))
    : ''

  const handleStationInactive = useCallback(() => {
    const branchId = targetBranchIdRef.current
    if (stationKeyRef.current) writeStoredStationSelection(stationKeyRef.current, null)
    clearContext()
    setChoice({ branchId, selection: null, unavailable: true })
    setStationRevision(n => n + 1)
    toast.error(tStations('selectionUnavailable'))
  }, [clearContext, setChoice, tStations])

  const scopeParams = routingEnabled && targetBranchId
    ? stationSelection?.mode === 'station'
      ? 'branchId=' + encodeURIComponent(targetBranchId) + '&stationId=' + encodeURIComponent(stationSelection.stationId)
      : stationSelection?.mode === 'all'
        ? 'branchId=' + encodeURIComponent(targetBranchId)
        : ''
    : ''
  const withScope = useCallback((base: string) => {
    if (!scopeParams) return base
    return base + (base.includes('?') ? '&' : '?') + scopeParams
  }, [scopeParams])

  const selectionScopeKey = routingEnabled
    ? targetBranchId + ':' + (stationSelection?.mode === 'station'
      ? stationSelection.stationId
      : stationSelection?.mode === 'all'
        ? 'all'
        : 'none')
    : 'legacy:' + selected

  const fetchOrders = useCallback(async () => {
    const read=++generation.current
    const loadedForScope=selectionScopeKey
    const previous=cursor.current
    try {
      const res = await fetch(withScope('/api/kitchen-orders?activeOnly=true&sortOrder=asc'))
      if(read!==generation.current)return
      if(res.status===401||res.status===403){clearBoard();return}
      if (!res.ok) {
        if (res.status === 409) {
          const code = await readErrorCode(res)
          if (read !== generation.current) return
          if (code === 'KITCHEN_STATION_INACTIVE') { handleStationInactive(); return }
        }
        throw new Error(t('kitchen.fetchFailed'))
      }
      const data = await res.json()
      if(read!==generation.current)return
      if (!Array.isArray(data)) throw new Error()
      scope.current=res.headers?.get?.('X-Kitchen-Scope')??null
      setScopeKey(scope.current)
      setDeliveryEnabled(!!scope.current && res.headers?.get?.('X-Kitchen-Offline-Delivery')==='1')
      setObservationEpoch(n=>n+1)
      setAccessLost(false)
      setBoardError(false)
      setOrders(data)
      observed.current=new Set(data.map((row:KitchenOrder)=>row.id))
      baseline.current=Date.now()
      const time=res.headers?.get?.('X-Server-Time')
      if(!time)return
      cursor.current=new Date(Date.parse(time)-30000).toISOString()
      let query='departedSince='+encodeURIComponent(previous||cursor.current)
      while(read===generation.current){
        const response=await fetch(withScope('/api/kitchen-orders?'+query))
        if(read!==generation.current)return
        if(response.status===401||response.status===403){clearBoard();return}
        if (!response.ok) {
          if (response.status === 409) {
            const code = await readErrorCode(response)
            if (read !== generation.current) return
            if (code === 'KITCHEN_STATION_INACTIVE') { handleStationInactive(); return }
          }
          throw new Error('Departure read failed')
        }
        if(scope.current && scope.current!==response.headers?.get?.('X-Kitchen-Scope')){clearBoard();return}
        const page=await response.json()
        if(read!==generation.current)return
        const rows: KitchenOrder[] = Array.isArray(page?.data) ? page.data : []
        for(const row of rows)observed.current.add(row.id)
        const departedIds=new Set(
          rows
            .filter(row=>
              row?.active === false ||
              row?.leftScreenAt != null ||
              (Array.isArray(row?.portions) && row.portions.length > 0 &&
                row.portions.every(portion=>portion.leftScreenAt != null)))
            .map(row=>row.id)
        )
        if (departedIds.size > 0) {
          setOrders(old=>{
            const next=old.filter(item=>!departedIds.has(item.id))
            return next.length===old.length ? old : next
          })
        }
        if(!page.hasMore)break
        if(!page.cursor?.id)throw new Error('Missing departure boundary')
        query='departedSince='+encodeURIComponent(previous||cursor.current)+'&afterId='+page.cursor.id+'&afterUpdatedAt='+encodeURIComponent(page.cursor.updatedAt)
      }
      setRefreshing(false)
    } catch (error) {
      if (read !== generation.current) return
      console.error('Error fetching kitchen orders:', error)
      setBoardError(true)
    } finally {
      if (read === generation.current) setLoadedScope(loadedForScope)
    }
  }, [t,clearBoard,withScope,handleStationInactive,selectionScopeKey])

  useEffect(()=>{
    if (!shouldDiscoverStations) return
    void stationRevision
    let disposed = false
    let sequence = 0
    async function refresh() {
      const current = ++sequence
      try {
        const res = await fetch('/api/kitchen-orders/stations?branchId=' + encodeURIComponent(targetBranchId))
        if (disposed || current !== sequence) return
        if (res.status === 401 || res.status === 403) {
          clearBoard()
          return
        }
        if (!res.ok) throw new Error()
        const data = await res.json()
        if (disposed || current !== sequence) return
        const rawStations: unknown = data?.stations
        if (!Array.isArray(rawStations)) throw new Error()
        const parsedStations: OperationalStation[] = rawStations
          .filter((row: unknown): row is { id: string; name: string; nameAr?: unknown; isGeneral?: unknown } => {
            if (!row || typeof row !== 'object') return false
            const record = row as { id?: unknown; name?: unknown }
            return typeof record.id === 'string' && typeof record.name === 'string'
          })
          .map(row => ({
            id: row.id,
            name: row.name,
            nameAr: typeof row.nameAr === 'string' ? row.nameAr : '',
            ...(typeof row.isGeneral === 'boolean' ? { isGeneral: row.isGeneral } : {}),
          }))
        const enabled = data?.enabled === true
        const wasEnabled = prevDiscoveryEnabledRef.current[targetBranchId] === true
        prevDiscoveryEnabledRef.current[targetBranchId] = enabled
        const revision = typeof data?.revision === 'number' ? data.revision : 0
        setStationDiscovery({ branchId: targetBranchId, revision, status: 'loaded', enabled, stations: parsedStations })
        if (!enabled) {
          const prevChoice = stationChoiceRef.current?.branchId === targetBranchId ? stationChoiceRef.current : null
          if (wasEnabled || prevChoice?.selection || prevChoice?.unavailable) clearContext()
          setChoice({ branchId: targetBranchId, selection: null, unavailable: false })
          return
        }
        const previous = stationChoiceRef.current?.branchId === targetBranchId ? stationChoiceRef.current : null
        const requested = previous
          ? previous.selection
          : stationKey
            ? readStoredStationSelection(stationKey)
            : null
        const reconciled = reconcileStationSelection(parsedStations, requested)
        if (requested?.mode === 'station' && reconciled.selection) {
          if (!previous) clearContext()
          setChoice({ branchId: targetBranchId, selection: reconciled.selection, unavailable: false })
        } else if (requested?.mode === 'station' && reconciled.unavailable) {
          if (stationKey) writeStoredStationSelection(stationKey, null)
          clearContext()
          setChoice({ branchId: targetBranchId, selection: null, unavailable: true })
        } else if (requested?.mode === 'all') {
          if (!previous) clearContext()
          setChoice({ branchId: targetBranchId, selection: { mode: 'all' }, unavailable: false })
        } else {
          setChoice({ branchId: targetBranchId, selection: null, unavailable: previous?.unavailable === true })
        }
      } catch {
        if (disposed || current !== sequence) return
        setStationDiscovery({ branchId: targetBranchId, revision: 0, status: 'failed', enabled: false, stations: [] })
      }
    }
    void refresh()
    const timer = setInterval(refresh, 15000)
    window.addEventListener('focus', refresh)
    return () => {
      disposed = true
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [shouldDiscoverStations,targetBranchId,stationRevision,stationKey,clearBoard,clearContext,setChoice])

  const gateReady = canRead && !permissionsDenied &&
    stationsStatus !== 'loading' && stationsStatus !== 'failed' &&
    (!routingEnabled || (stationSelection !== null && !selectionUnavailable))
  const boardReady = gateReady && !accessLost
  const boardLoading = boardReady && loadedScope !== selectionScopeKey
  const actionsPaused = readOnly || stationLocked || !online || permissionsUnavailable || boardError || selectionUnavailable || !boardReady
  const readyScope = gateReady ? selectionScopeKey : ''

  useEffect(() => {
    if (!readyScope) return
    void fetchOrders()
  }, [readyScope, fetchOrders])

  // Real-time updates
  const { isRealtime } = useRealtimeData(async()=>{
    // Leave one reconciliation interval for the full read before the 60s deadline.
    if(!cursor.current || Date.now()-baseline.current>=45000)return fetchOrders()
    const read=++generation.current
    const query='updatedSince='+encodeURIComponent(cursor.current)
    let tail=''
    try{
      for(let i=0;i<10;i++){
        const res=await fetch(withScope('/api/kitchen-orders?'+query+tail))
        if(read!==generation.current)return
        if(res.status===401||res.status===403){clearBoard();return}
        if(!res.ok){
          if(res.status===409){
            const code=await readErrorCode(res)
            if(read!==generation.current)return
            if(code==='KITCHEN_STATION_INACTIVE'){handleStationInactive();return}
          }
          throw new Error()
        }
        if(scope.current && scope.current!==res.headers?.get?.('X-Kitchen-Scope')){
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
    coalesceKey:'kitchen-board-'+selectionScopeKey+'-'+observationEpoch,
    onKitchenCreation:async ({id})=>{
      if(accessLost||observed.current.has(id)||reading.current.has(id))return
      const read=generation.current
      reading.current.add(id)
      try {
        const response=await fetch(withScope('/api/kitchen-orders/'+encodeURIComponent(id)))
        if(read!==generation.current)return
        if(response.status===401||response.status===403){clearBoard();return}
        if(!response.ok){
          if(response.status===409){
            const code=await readErrorCode(response)
            if(read!==generation.current)return
            if(code==='KITCHEN_STATION_INACTIVE'){handleStationInactive();return}
          }
          return
        }
        if(scope.current && scope.current!==response.headers?.get?.('X-Kitchen-Scope')){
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
    enabled: boardReady && online && !permissionsUnavailable,
  })

  function writeScopeBody(order: KitchenOrder): { stationId?: string; allStations?: boolean } {
    if (routingEnabled && stationSelection?.mode === 'station') return { stationId: stationSelection.stationId }
    if (order.routingVersion === 1) return { allStations: true }
    return {}
  }

  function needsAllStationsConfirm(order: KitchenOrder) {
    return !selectedStationId && order.routingVersion === 1
  }

  function activeStationsLabel(order: KitchenOrder, action: ConfirmAction) {
    const active = (order.portions ?? []).filter(portion => portion.leftScreenAt == null)
    const relevant = action === 'all_ready'
      ? active.filter(portion => order.items.some(item =>
          item.stationPortionId === portion.id && (item.status === 'pending' || item.status === 'preparing')))
      : action === 'mark_served'
        ? active.filter(portion => order.items.some(item =>
            item.stationPortionId === portion.id && item.status === 'ready'))
        : active
    const target = relevant.length > 0 ? relevant : active
    const names = target
      .map(portion => historicalStationLabel(portion, locale, tStations('general')))
      .filter(Boolean)
    return names.length > 0 ? names.join(', ') : tStations('allStations')
  }

  const handleSelectBranch = useCallback((branchId: string) => {
    clearContext()
    setStationDiscovery(null)
    setChoice(null)
    setSelected(branchId)
  }, [clearContext, setChoice])

  const handleSelectStation = useCallback((next: StationSelection) => {
    clearContext()
    if (stationKey) writeStoredStationSelection(stationKey, next)
    setChoice({ branchId: targetBranchId, selection: next, unavailable: false })
  }, [clearContext, setChoice, stationKey, targetBranchId])

  const handleRetryStations = useCallback(() => {
    setStationDiscovery(null)
    setStationRevision(n => n + 1)
  }, [])

  const handleRefresh = useCallback(() => {
    if (permissionsDenied) return
    if (accessLost) { void fetchOrders(); return }
    if (!gateReady) {
      if (shouldDiscoverStations) setStationRevision(n => n + 1)
      return
    }
    void fetchOrders()
  }, [permissionsDenied, accessLost, gateReady, shouldDiscoverStations, fetchOrders])

  // Update individual item status
  async function handleUpdateItemStatus(order: KitchenOrder, itemId: string, currentStatus: string, quantity: number) {
    const nextStatus = getNextStatus(currentStatus)
    if (!nextStatus || actionsPaused) return
    const startedEpoch = contextEpoch.current
    setUpdatingItem(itemId)
    try {
      const res = await fetch(`/api/kitchen-orders/${order.id}/items/${itemId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({ status: nextStatus, expectedStatus:currentStatus, expectedRemainingQuantity:quantity, ...writeScopeBody(order) }),
      })
      if (contextEpoch.current !== startedEpoch) return
      if (!res.ok) {
        const code = await readErrorCode(res)
        if (contextEpoch.current !== startedEpoch) return
        if (code === 'KITCHEN_STATION_INACTIVE') {
          handleStationInactive()
          return
        }
        if (code === 'KITCHEN_STATION_MISMATCH') toast.error(tStations('mismatch'))
        else if (res.status === 409) toast.error(t('drawer.preparationConflict'))
        else throw new Error()
      } else {
        const result = await res.json()
        if (contextEpoch.current !== startedEpoch) return
        if (result?.item?.id !== itemId || result.item.status !== nextStatus) throw new Error(t('kitchen.updateFailed'))
      }
    } catch {
      if (contextEpoch.current !== startedEpoch) return
      toast.error(t('kitchen.updateFailed'))
    } finally {
      if (contextEpoch.current === startedEpoch) {
        await fetchOrders()
        setUpdatingItem(null)
      }
    }
  }

  async function executeBump(order:KitchenOrder) {
    if (actionsPaused) return
    const startedEpoch = contextEpoch.current
    const key=order.id+'bump'
    const token=attempts.current.get(key)??crypto.randomUUID()
    attempts.current.set(key,token)
    setUpdatingOrder(order.id)
    try {
      const response=await fetch('/api/kitchen-orders/'+order.id,{method:'PUT',
        headers:{'Content-Type':'application/json','Idempotency-Key':token},
        body:JSON.stringify({action:'bump',...writeScopeBody(order)})})
      if (contextEpoch.current !== startedEpoch) return
      if (!response.ok) {
        if (response.status === 409) attempts.current.delete(key)
        const code = await readErrorCode(response)
        if (contextEpoch.current !== startedEpoch) return
        if (code === 'KITCHEN_STATION_INACTIVE') {
          handleStationInactive()
          return
        }
        if (code === 'KITCHEN_STATION_MISMATCH') toast.error(tStations('mismatch'))
        else if (response.status === 409) toast.error(t('drawer.preparationConflict'))
        else toast.error(t('commandFailed'))
        return
      }
      const result=await response.json()
      if (contextEpoch.current !== startedEpoch) return
      if(result.id!==order.id || !restaurantCommandSucceeded('bump',result)) throw new Error()
      attempts.current.delete(key)
    } catch {
      if (contextEpoch.current !== startedEpoch) return
      toast.error(t('commandFailed'))
    } finally {
      if (contextEpoch.current === startedEpoch) {
        setUpdatingOrder(null)
        await fetchOrders()
      }
    }
  }

  function requestBump(order: KitchenOrder) {
    if (needsAllStationsConfirm(order)) {
      setPendingConfirm({ order, action: 'bump', stations: activeStationsLabel(order, 'bump') })
      return
    }
    void executeBump(order)
  }

  async function executeBulk(order:KitchenOrder,action:BulkAction){
    if (actionsPaused) return
    const startedEpoch = contextEpoch.current
    const key=order.id+action
    const token=attempts.current.get(key)??crypto.randomUUID()
    attempts.current.set(key,token)
    setUpdatingOrder(order.id)
    try {
      const response=await fetch('/api/kitchen-orders/'+order.id,{
        method:'PUT',headers:{'Content-Type':'application/json','Idempotency-Key':token},
        body:JSON.stringify({action,...writeScopeBody(order)})})
      if (contextEpoch.current !== startedEpoch) return
      if(!response.ok){
        if(response.status===409)attempts.current.delete(key)
        const code=await readErrorCode(response)
        if (contextEpoch.current !== startedEpoch) return
        if(code==='KITCHEN_STATION_INACTIVE'){
          handleStationInactive()
          return
        }
        if(code==='KITCHEN_STATION_MISMATCH'){
          toast.error(tStations('mismatch'))
          return
        }
        if(response.status===409){
          toast.error(t('drawer.preparationConflict'))
          return
        }
        throw new Error()
      }
      const data=await response.json()
      if (contextEpoch.current !== startedEpoch) return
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
      if (contextEpoch.current !== startedEpoch) return
      setRetry(prev=>({...prev,[order.id]:action}))
      toast.error(t('commandFailed'))
    }finally{
      if (contextEpoch.current === startedEpoch) {
        await fetchOrders()
        setUpdatingOrder(null)
      }
    }
  }

  function requestBulk(order: KitchenOrder, action: BulkAction) {
    if (needsAllStationsConfirm(order)) {
      setPendingConfirm({ order, action, stations: activeStationsLabel(order, action) })
      return
    }
    void executeBulk(order, action)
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
  const confirmActionLabel = pendingConfirm
    ? pendingConfirm.action === 'all_ready'
      ? t('kitchen.allReady')
      : pendingConfirm.action === 'mark_served'
        ? t('kitchen.markServed')
        : t('paidBump')
    : ''

  function renderOrderItem(order: KitchenOrder, item: KitchenItem, interactive: boolean) {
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
    if (actionsPaused || !interactive) return <div key={item.id} className={className}>{content}</div>
    const finished = item.status === 'served' || item.status === 'cancelled'
    return (
      <Action
        key={item.id}
        onClick={() => handleUpdateItemStatus(order, item.id, item.status, item.quantity)}
        disabled={updatingItem === item.id || finished}
        className={`${className} h-auto transition-all disabled:opacity-60 ${finished ? 'cursor-default' : 'hover:opacity-80 cursor-pointer'}`}
      >
        {content}
      </Action>
    )
  }

  if ((sessionStatus === 'loading' || effective.loading) && !permissionsUnavailable) {
    return <PageLoading text={t('kitchen.loading')} />
  }
  if (loadedScope === null && boardReady && !routingEnabled) {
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
          onClick={handleRefresh}
          className="min-h-[44px] xl:min-h-0 flex items-center gap-2 px-3 py-1.5 text-sm bg-pp-surface-2 hover:bg-pp-surface-3 text-pp-fg border border-pp-border rounded transition-colors"
        >
          <RefreshCw size={16} />
          {t('kitchen.refresh')}
        </Action>
      </div>

      {!accessLost && readOnly && (
        <p role="status" className="shrink-0 bg-pp-warning-soft px-4 py-2 text-pp-fg">{t('kitchen.outputsUnknown')}</p>
      )}
      {accessLost && !permissionsDenied && (
        <p role="alert" className="shrink-0 bg-pp-danger-soft px-4 py-2 text-pp-danger">{t('kitchen.accessDenied')}</p>
      )}
      {permissionsDenied ? (
        <p role="alert" className="shrink-0 bg-pp-danger-soft px-4 py-2 text-pp-danger">{t('kitchen.accessDenied')}</p>
      ) : (
        <>
          {!accessLost && permissionsUnavailable && (
            <p role="alert" className="shrink-0 bg-pp-warning-soft px-4 py-2 text-pp-fg">{t('kitchen.permissionsUnavailable')}</p>
          )}
          {!accessLost && !online && (
            <p role="alert" className="shrink-0 bg-pp-warning-soft px-4 py-2 text-pp-fg">{t('kitchen.offline')}</p>
          )}
          {!accessLost && !stationLocked && boardReady && (
            <Retractions
              key={routingEnabled ? 'retractions:'+scopeKey+':'+selectionScopeKey : 'retractions:'+scopeKey}
              visible={visible}
              printable={printable}
              readOnly={actionsPaused}
              branchId={routingEnabled ? targetBranchId : undefined}
              stationId={routingEnabled && stationSelection?.mode === 'station' ? stationSelection.stationId : undefined}
              allStations={routingEnabled && stationSelection?.mode === 'all'}
              expectedScope={scopeKey}
            />
          )}
          <section className="min-w-0 max-h-[40dvh] shrink-0 overflow-y-auto bg-pp-surface-2">
            <KitchenStationSelector
              branches={outputs}
              selectedBranchId={selected}
              onSelectBranch={handleSelectBranch}
              routingEnabled={routingEnabled}
              stationsStatus={stationsStatus}
              stations={availableStations}
              selection={stationSelection}
              selectionUnavailable={selectionUnavailable}
              onSelectStation={handleSelectStation}
              onRetryStations={handleRetryStations}
            />
            {!accessLost && !readOnly && !stationLocked && online && !permissionsUnavailable && outputs.filter(row=>row.outputMode.kitchen==='kitchen_pc').map(row=>
              <div key={row.id}>
                {visible(row.id) && <div className="px-2 pt-2 font-medium [overflow-wrap:anywhere]">{row.name}</div>}
                {company && <KitchenAutoPrintToggle tenantId={company.tenantId} branchId={row.id}
                  screen="kds" mode={row.outputMode.kitchen} showControls={visible(row.id)}/>}
                {visible(row.id) && <KitchenHistory key={scopeKey} branchId={row.id}
                  records={displayed.filter(order=>order.branchId===row.id)}/>}
              </div>)}
          </section>

          {deliveryEnabled && !routingEnabled && !accessLost && !actionsPaused && <OfflineDelivery key={'delivery:'+scopeKey} scope={scopeKey} visible={visible} printable={printable}/>}
          {/* Orders Grid */}
          <div className="flex-1 overflow-auto p-4 bg-pp-bg">
            {refreshing && !accessLost && <p role="status">{t("refreshingKitchen")}</p>}
            {boardError && (
              <div role="alert" className="flex flex-wrap items-center gap-2 p-2 text-sm text-pp-danger">
                <span>{t('kitchen.fetchFailed')}</span>
                <Action
                  className="min-h-[44px] min-w-[44px] xl:min-h-0 px-3 py-1.5 text-sm bg-pp-surface-2 text-pp-fg border border-pp-border rounded"
                  onClick={() => { void fetchOrders() }}
                >
                  {tStations('retry')}
                </Action>
              </div>
            )}
            {!boardReady ? null : boardLoading && displayed.length === 0 && !boardError ? (
              <p role="status" className="p-4 text-sm text-pp-fg-soft">{t('kitchen.loading')}</p>
            ) : displayed.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {displayed.map((order) => {
                  const groupedPortions = !selectedStationId &&
                    order.routingVersion === 1 && (order.portions?.length ?? 0) > 0
                    ? [...(order.portions ?? [])].sort((a, b) =>
                        a.stationName.localeCompare(b.stationName, 'en') || a.id.localeCompare(b.id))
                    : []
                  const stationBadge = order.routingVersion === 1
                    ? historicalStationLabel(
                        order.portions?.find(p => p.stationId.toLowerCase() === selectedStationId?.toLowerCase()) ?? order.portions?.[0],
                        locale,
                        activeStationName || tStations('general'),
                      )
                    : activeStationName || tStations('general')
                  return (
                    <div
                      key={order.id} data-batch-id={order.id}
                      className={`min-w-0 break-words rounded border-2 overflow-hidden shadow-pp-xs ${statusColors[order.status]}`}
                    >
                      {printable(order.branchId) && !actionsPaused &&
                        <KitchenPrintActions batch={order} screen="kds" branchId={order.branchId} mode="kitchen_pc"/>}
                      {!actionsPaused && order.paid && order.orderType==='dine_in' && (
                        <Action className="h-auto min-h-[44px] min-w-[44px] max-w-full px-3" disabled={updatingOrder===order.id}
                          onClick={()=>requestBump(order)}>{t('paidBump')}</Action>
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
                            {routingEnabled && stationSelection?.mode === 'station' && activeStationName && (
                              <span className="rounded-full bg-pp-surface-2 px-2 py-0.5 text-xs font-medium text-pp-fg-soft">
                                <bdi>{stationBadge}</bdi>
                              </span>
                            )}
                            {routingEnabled && stationSelection?.mode === 'all' && order.routingVersion === 0 && (
                              <span className="rounded-full bg-pp-surface-2 px-2 py-0.5 text-xs font-medium text-pp-fg-soft">
                                <bdi>{tStations('general')}</bdi>
                              </span>
                            )}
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
                        {groupedPortions.length > 0 ? groupedPortions.map(portion => {
                          const label = historicalStationLabel(portion, locale, tStations('general'))
                          const portionItems = order.items.filter(item => item.stationPortionId === portion.id)
                          const departed = portion.leftScreenAt != null
                          return (
                            <div key={portion.id} className="space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <h3 className="text-sm font-semibold text-pp-fg"><bdi>{label}</bdi></h3>
                                {departed && (
                                  <span className="text-xs font-medium text-pp-fg-muted">{tStations('departed')}</span>
                                )}
                              </div>
                              {portionItems.map(item => renderOrderItem(order, item, !departed))}
                            </div>
                          )
                        }) : order.items.map(item => renderOrderItem(order, item, true))}
                      </div>

                      <p className="px-3 text-sm">{t('portions',{served:order.servedItems,total:order.totalItems})}</p>
                      {!actionsPaused && retry[order.id] && <Action className="h-auto min-h-[44px] min-w-[44px] max-w-full px-3" disabled={updatingOrder===order.id}
                        onClick={()=>requestBulk(order,retry[order.id]!)}>{t('retryKitchen')}</Action>}
                      {/* Card Footer - Actions */}
                      {!actionsPaused && <div className="p-3 bg-pp-surface/70 border-t border-pp-border flex gap-2">
                        {(order.pendingItems > 0 || order.preparingItems > 0) && (
                          <Action
                            onClick={() => requestBulk(order,'all_ready')}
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
                            onClick={() => requestBulk(order,'mark_served')}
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
                  )
                })}
              </div>
            ) : boardError ? null : disabled ? (
              <p className="p-4">{t('output.disabled')}</p>
            ) : outputRead.status !== 'loaded' ? (
              <p role="status">{t(outputRead.status==='failed'?'kitchen.fetchFailed':'kitchen.loading')}</p>
            ) : routingEnabled && selectionUnavailable ? null : routingEnabled && stationSelection === null ? null : routingEnabled && stationSelection?.mode === 'station' ? (
              <div className="flex flex-col items-center justify-center h-full text-pp-fg-muted">
                <ChefHat size={64} className="mb-4 opacity-50" />
                <p className="text-xl font-medium">{tStations('emptyForStation', { station: activeStationName || tStations('general') })}</p>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center h-full text-pp-fg-muted">
                <ChefHat size={64} className="mb-4 opacity-50" />
                <p className="text-xl font-medium">{t('kitchen.empty')}</p>
                <p className="text-sm">{t('kitchen.emptyHint')}</p>
              </div>
            )}
          </div>
        </>
      )}

      {(routingEnabled || pendingConfirm !== null || orders.some(order => order.routingVersion === 1)) && (
        <AlertDialog
          open={pendingConfirm !== null}
          onOpenChange={(next, details) => {
            if (next) return
            const pending = pendingConfirm
            setPendingConfirm(null)
            if (details.returnValue === 'confirm' && pending) {
              if (pending.action === 'bump') void executeBump(pending.order)
              else void executeBulk(pending.order, pending.action)
            }
          }}
        >
          <AlertDialogBackdrop />
          <AlertDialogContent dir={locale === 'ar' ? 'rtl' : 'ltr'}>
            <AlertDialogTitle>{tStations('confirmAllTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingConfirm
                ? tStations('confirmAllDescription', {
                    action: confirmActionLabel,
                    orderNo: publicNumber(pendingConfirm.order.orderNo),
                    stations: pendingConfirm.stations,
                  })
                : ''}
            </AlertDialogDescription>
            <AlertDialogClose className="h-auto min-h-[44px] min-w-[44px] max-w-full px-3">{tStations('confirmCancel')}</AlertDialogClose>
            <AlertDialogClose className="h-auto min-h-[44px] min-w-[44px] max-w-full px-3" value="confirm">{tStations('confirmApply')}</AlertDialogClose>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </div>
  )
}
