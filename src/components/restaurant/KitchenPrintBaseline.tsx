'use client'

import { createContext, useEffect, useState, type ReactNode } from 'react'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'

export const PrintBoundary=createContext<number|undefined>(undefined)

// Manual COPY evidence belongs to this screen instance, even with automation off.
export function KitchenPrintBaseline({children,register=false,mayRead=true,branchId,stationId}:{children:ReactNode,register?:boolean,mayRead?:boolean,branchId?:string,stationId?:string}) {
  const company=useCompanyOptional()
  const eligible=!!company?.tenantId && (!register || company.businessType==='restaurant') && mayRead
  const identity=JSON.stringify([company?.tenantId,company?.userId,company?.role,branchId??null,stationId??null,eligible])
  return <ScreenBoundary key={identity} eligible={eligible} branchId={branchId} stationId={stationId}>{children}</ScreenBoundary>
}

function ScreenBoundary({eligible,children,branchId,stationId}:{eligible:boolean,children:ReactNode,branchId?:string,stationId?:string}) {
  const [time,setTime]=useState<number>()
  useEffect(()=>{
    if (!eligible) return
    let current=true
    const url='/api/kitchen-orders?activeOnly=true&sortOrder=asc'+(branchId
      ? '&branchId='+encodeURIComponent(branchId)+(stationId?'&stationId='+encodeURIComponent(stationId):'')
      : '')
    void fetch(url,{cache:'no-store'}).then(response=>{
      const stamp=Date.parse(response.headers?.get('X-Server-Time')??'')
      if (current && response.ok && Number.isFinite(stamp)) setTime(stamp)
    }).catch(()=>{ /* Missing evidence conservatively marks manual tickets COPY. */ })
    return ()=>{current=false}
  },[eligible,branchId,stationId])
  return <PrintBoundary.Provider value={eligible?time:undefined}>
    {children}
  </PrintBoundary.Provider>
}
