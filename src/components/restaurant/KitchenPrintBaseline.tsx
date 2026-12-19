'use client'

import { createContext, useEffect, useState, type ReactNode } from 'react'
import { useCompanyOptional } from '@/components/providers/CompanyContextProvider'

export const PrintBoundary=createContext<number|undefined>(undefined)

// Manual COPY evidence belongs to this screen instance, even with automation off.
export function KitchenPrintBaseline({children,register=false,mayRead=true}:{children:ReactNode,register?:boolean,mayRead?:boolean}) {
  const company=useCompanyOptional()
  const identity=JSON.stringify([company?.tenantId,company?.userId,company?.role])
  const eligible=!!company?.tenantId && (!register || company.businessType==='restaurant') && mayRead
  return <ScreenBoundary key={identity} eligible={eligible}>{children}</ScreenBoundary>
}

function ScreenBoundary({eligible,children}:{eligible:boolean,children:ReactNode}) {
  const [time,setTime]=useState<number>()
  useEffect(()=>{
    if (!eligible) return
    let current=true
    void fetch('/api/kitchen-orders?activeOnly=true&sortOrder=asc',{cache:'no-store'}).then(response=>{
      const stamp=Date.parse(response.headers?.get('X-Server-Time')??'')
      if (current && response.ok && Number.isFinite(stamp)) setTime(stamp)
    }).catch(()=>{ /* Missing evidence conservatively marks manual tickets COPY. */ })
    return ()=>{current=false}
  },[eligible])
  return <PrintBoundary.Provider value={eligible?time:undefined}>
    {children}
  </PrintBoundary.Provider>
}
