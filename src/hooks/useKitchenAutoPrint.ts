'use client'

import { useEffect, useRef } from 'react'
import { useRealtimeData } from './useRealtimeData'

export const snapshotUrl='/api/kitchen-orders?activeOnly=true&sortOrder=asc'
export const creationEvent='pospay:kitchen-created'
type Candidate = (id:string,boundary:number,scope:string,current:()=>boolean)=>Promise<void>
type Row = {id:string,branchId:string,createdAt:string,active:boolean}

// Full 5.0 active reconciliation catches missed creations, including settlement
// batches and late commits. Its cursor can reset without moving this boundary.
export function startObservation(branchId:string, print:Candidate, failed:(error?:unknown)=>void, refreshed:()=>void=()=>{}) {
  let stopped=false
  let scope=''
  let boundary=0
  let reading=false
  let generation=0
  const initial=new Set<string>()
  const buffered=new Set<string>()
  const pending=new Set<string>()

  async function created(id:string) {
    if (stopped || !id || initial.has(id) || pending.has(id)) return
    if (!boundary) {
      // A full active reconciliation will also recover any overflow.
      if (buffered.size<1024) buffered.add(id)
      return
    }
    const version=generation
    pending.add(id)
    try {
      await print(id,boundary,scope,()=>!stopped && version===generation)
    } catch (error) {
      if (!stopped && version===generation) failed(error ?? Error())
    } finally { pending.delete(id) }
  }

  async function poll() {
    if (reading || stopped) return
    reading=true
    try {
      const response=await fetch(snapshotUrl,{cache:'no-store'})
      if (response.status===401 || response.status===403) {
        generation++
        boundary=0
        buffered.clear()
        initial.clear()
      }
      if (!response.ok) throw Error()
      const rows:Row[]=await response.json()
      if (stopped) return
      const stamp=Date.parse(response.headers.get('X-Server-Time')??'')
      const nextScope=response.headers.get('X-Kitchen-Scope')
      if (!nextScope || (scope && nextScope!==scope)) {
        generation++
        boundary=0
        buffered.clear()
        initial.clear()
      }
      if (!nextScope || !Array.isArray(rows) || !Number.isFinite(stamp)) throw Error()
      const active=rows.filter(row=>row.active && row.branchId===branchId)
      refreshed()
      if (!boundary || scope!==nextScope) {
        if (scope && scope!==nextScope) buffered.clear()
        generation++
        boundary=stamp
        scope=nextScope
        initial.clear()
        for (const row of active) initial.add(row.id)
        const ids=Array.from(buffered)
        buffered.clear()
        for (const id of ids) await created(id)
      } else {
        const live=new Set(active.map(row=>row.id))
        for (const id of initial) if (!live.has(id)) initial.delete(id)
        for (const row of active) if (Date.parse(row.createdAt)>boundary) await created(row.id)
      }
    } catch {
      if (!stopped) failed()
    } finally { reading=false }
  }
  return {poll,created,stop(){stopped=true;buffered.clear()}}
}

export function useKitchenAutoPrint(identity:string,branchId:string,enabled:boolean,print:Candidate,failed:(error?:unknown)=>void,refreshed:()=>void) {
  const observer=useRef<ReturnType<typeof startObservation>|null>(null)
  const handlers=useRef({print,failed,refreshed})
  useEffect(()=>{handlers.current={print,failed,refreshed}})
  useRealtimeData(async()=>{await observer.current?.poll()},{
    entityType:'kitchen-order',reconcile:true,requiresCompanyScope:false,enabled,
    refreshOnMount:false,coalesceKey:'kitchen-print-'+identity,
    onKitchenCreation:({id})=>{void observer.current?.created(id)},
  })
  useEffect(()=>{
    if (!enabled) return
    const active=startObservation(branchId,(...args)=>handlers.current.print(...args),error=>handlers.current.failed(error),()=>handlers.current.refreshed())
    observer.current=active
    const onSend=(event:Event)=>{void active.created((event as CustomEvent<string>).detail)}
    window.addEventListener(creationEvent,onSend)
    void active.poll()
    return ()=>{
      active.stop()
      observer.current=null
      window.removeEventListener(creationEvent,onSend)
    }
  },[branchId,enabled,identity])
}
