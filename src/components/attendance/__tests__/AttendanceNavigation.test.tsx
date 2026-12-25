import { renderHook,waitFor } from '@testing-library/react'
import type { CompanyContext } from '@/components/providers/CompanyContextProvider'
import { useAttendanceNavigation } from '../navigation'

test('HR and dashboard share a lazy request and clear stale capabilities on company change', async () => {
  const original = global.fetch
  const fetcher = jest.fn().mockResolvedValueOnce({ok:true,json:async()=>({settings:true,past:true})}).mockResolvedValue({ok:false})
  global.fetch = fetcher
  try {
    const {result,rerender} = renderHook(({tenantId,visible})=>{
      const company = {tenantId,userId:'actor'} as CompanyContext
      return [useAttendanceNavigation(company,visible),useAttendanceNavigation(company,visible)]
    },{initialProps:{tenantId:'a',visible:false}})
    expect(fetcher).not.toHaveBeenCalled()
    rerender({tenantId:'a',visible:true})
    await waitFor(()=>expect(result.current[1]).toMatchObject({settings:true,past:true,personal:false,leavePeriod:false}))
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher).toHaveBeenCalledWith('/api/my/attendance/navigation',{cache:'no-store'})
    rerender({tenantId:'b',visible:true})
    expect(result.current[0]).toBeUndefined()
    await waitFor(()=>expect(result.current[0]).toBeNull())
  } finally { global.fetch = original }
})

test('forwards leavePeriod flag when explicitly enabled', async () => {
  const original = global.fetch
  const fetcher = jest.fn().mockResolvedValueOnce({ok:true,json:async()=>({leavePeriod:true})})
  global.fetch = fetcher
  try {
    const company = {tenantId:'period-only',userId:'reviewer'} as CompanyContext
    const {result} = renderHook(()=>useAttendanceNavigation(company,true))
    await waitFor(()=>expect(result.current).toMatchObject({leavePeriod:true,leaveRequests:false,personal:false}))
  } finally { global.fetch = original }
})
