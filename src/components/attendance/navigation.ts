'use client'

import { useEffect, useState } from 'react'
import type { CompanyContext } from '@/components/providers/CompanyContextProvider'
import type { AttendanceNavigation } from '@/lib/navigation/module-sidebar'

// Navbar and ModuleSidebar mount together. Share only the pending request.
const pending = new Map<string, Promise<AttendanceNavigation | null>>()

async function load() {
  const response = await fetch('/api/my/attendance/navigation', { cache: 'no-store' })
  if (!response.ok) return null
  const flags = await response.json()
  return { personal: flags.personal === true, display: flags.display === true, correction: flags.correction === true,
    settings: flags.settings === true, personalRoster: flags.personalRoster === true,
    leaveAllowances: flags.leaveAllowances === true,
    myLeave: flags.myLeave === true,
    leaveRequests: flags.leaveRequests === true,
    leavePeriod: flags.leavePeriod === true,
    management: flags.management === true, past: flags.past === true }
}

export function useAttendanceNavigation(company: CompanyContext | null, visible: boolean) {
  const key = visible && company?.userId ? company.tenantId + ':' + company.userId : null
  const [result, setResult] = useState<{ key: string; links: AttendanceNavigation | null }>()
  if (result && result.key !== key) setResult(undefined)
  useEffect(() => {
    if (!key) return
    let active = true
    const request = pending.get(key) ?? load().catch(() => null).finally(() => pending.delete(key))
    pending.set(key, request)
    request.then(links => { if (active) setResult({ key, links }) })
    return () => { active = false }
  }, [key])
  return result?.key === key ? result.links : undefined
}
