import { act, renderHook } from '@testing-library/react'

let mockListener:((event:object)=>void)|undefined
let mockIsConnected = false

jest.mock('@/hooks/useWebSocket', () => ({
  useWebSocket: () => ({ isConnected: mockIsConnected }),
  wsClient: {onDataChange:(_type:string,fn:typeof mockListener)=>{mockListener=fn;return ()=>{mockListener=undefined}}},
}))

import { useRealtimeData, useRealtimeDataMultiple } from '@/hooks/useRealtimeData'

describe('useRealtimeDataMultiple polling fallback', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['performance'] })
    jest.spyOn(Math, 'random').mockReturnValue(0)
    mockIsConnected = false
  })

  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  it('calls fetch functions after initial delay and again every 15000 ms when WebSocket is disconnected', () => {
    const fn = jest.fn()

    renderHook(() =>
      useRealtimeDataMultiple([fn], {
        entityType: 'work-order',
        refreshOnMount: false,
      }),
    )

    expect(fn).not.toHaveBeenCalled()

    act(() => {
      jest.advanceTimersByTime(0)
    })
    expect(fn).toHaveBeenCalledTimes(1)

    act(() => {
      jest.advanceTimersByTime(14999)
    })
    expect(fn).toHaveBeenCalledTimes(1)

    act(() => {
      jest.advanceTimersByTime(1)
    })
    expect(fn).toHaveBeenCalledTimes(2)

    act(() => {
      jest.advanceTimersByTime(15000)
    })
    expect(fn).toHaveBeenCalledTimes(3)
  })
})

describe('the polling fallback of a surface that read its data', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['performance'] })
    jest.spyOn(Math, 'random').mockReturnValue(0)
    mockIsConnected = false
  })

  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  it('waits one polling interval after a successful mount', () => {
    const fn = jest.fn()

    renderHook(() => useRealtimeData(fn, { entityType: 'work-order' }))

    // The mount read of the surface.
    expect(fn).toHaveBeenCalledTimes(1)

    act(() => {
      jest.advanceTimersByTime(14999)
    })
    expect(fn).toHaveBeenCalledTimes(1)

    act(() => {
      jest.advanceTimersByTime(1)
    })
    expect(fn).toHaveBeenCalledTimes(2)
  })

  it('stops polling when the realtime connection comes back', () => {
    const fn = jest.fn()

    const { rerender } = renderHook(() => useRealtimeData(fn, { entityType: 'work-order' }))

    act(() => {
      jest.advanceTimersByTime(15000)
    })
    expect(fn).toHaveBeenCalledTimes(2)

    mockIsConnected = true
    rerender()

    act(() => {
      jest.advanceTimersByTime(30000)
    })
    expect(fn).toHaveBeenCalledTimes(2)
  })
})

it('reconciles kitchen identities every 15 seconds even while connected',()=>{
 jest.useFakeTimers()
 mockIsConnected=true
 const refresh=jest.fn()
 const hook=renderHook(()=>useRealtimeData(refresh,{entityType:'kitchen-order',refreshOnMount:false,reconcile:true}))
 try{
   refresh.mockClear()
   act(()=>jest.advanceTimersByTime(15000))
   expect(refresh).toHaveBeenCalledTimes(1)
 }finally{hook.unmount();jest.useRealTimers()}
})

it('captures unique creations before debounce and reconciles on visibility and reconnect',()=>{
 jest.useFakeTimers()
 mockIsConnected=true
 const capture=jest.fn(),refresh=jest.fn()
 const hook=renderHook(()=>useRealtimeData(refresh,{entityType:'kitchen-order',onKitchenCreation:capture,reconcile:true,refreshOnMount:false}))
 try{
  refresh.mockClear()
  const event={id:'1',tenantId:'a',action:'created',type:'kitchen-order'}
  act(()=>{mockListener?.(event);mockListener?.(event);mockListener?.({...event,id:'2'})})
  expect(capture).toHaveBeenCalledTimes(2)
  expect(refresh).not.toHaveBeenCalled()
  act(()=>document.dispatchEvent(new Event('visibilitychange')))
  expect(refresh).toHaveBeenCalledTimes(1)
  mockIsConnected=false
  hook.rerender()
  refresh.mockClear()
  mockIsConnected=true
  hook.rerender()
  expect(refresh).toHaveBeenCalledTimes(1)
 }finally{hook.unmount();jest.useRealTimers()}
})

it('bounds creation coalescing while allowing redelivery for the durable print check',()=>{
 jest.useFakeTimers()
 mockIsConnected=true
 const capture=jest.fn()
 const hook=renderHook(()=>useRealtimeData(jest.fn(),{entityType:'kitchen-order',onKitchenCreation:capture,reconcile:true,refreshOnMount:false}))
 try {
  act(()=>{
    for (let i=0;i<=1024;i++) mockListener?.({id:String(i),tenantId:'a',action:'created',type:'kitchen-order'})
    mockListener?.({id:'0',tenantId:'a',action:'created',type:'kitchen-order'})
  })
  expect(capture).toHaveBeenCalledTimes(1026)
 } finally {hook.unmount();jest.useRealTimers()}
})
