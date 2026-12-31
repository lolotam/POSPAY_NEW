import { act, renderHook, waitFor } from '@testing-library/react'
import { NextIntlClientProvider, useLocale } from 'next-intl'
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

describe('pending attendance navigation in English', () => {
  const originalFetch = global.fetch
  const navigationGet = ['/api/my/attendance/navigation', { cache: 'no-store' }]

  afterEach(() => {
    global.fetch = originalFetch
    jest.restoreAllMocks()
  })

  function renderPendingNavigation() {
    const error = jest.spyOn(console, 'error')
    const warn = jest.spyOn(console, 'warn')
    const pending = Promise.withResolvers<{ ok: true; json: () => Promise<Record<string, boolean>> }>()
    const fetcher = jest.fn().mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ ok: false })
    global.fetch = fetcher

    const hook = renderHook(({ tenantId, visible }) => {
      const company = { tenantId, userId: 'actor' } as CompanyContext
      return { locale: useLocale(), links: useAttendanceNavigation(company, visible) }
    }, {
      initialProps: { tenantId: 'a', visible: true },
      wrapper: ({ children }) => (
        <NextIntlClientProvider locale="en" messages={{}} timeZone="UTC">
          {children}
        </NextIntlClientProvider>
      ),
    })
    expect(hook.result.current).toStrictEqual({ locale: 'en', links: undefined })
    expect(fetcher.mock.calls).toEqual([navigationGet])

    async function resolveLate(flags: Record<string, boolean>) {
      const json = jest.fn(async () => flags)
      await act(async () => {
        pending.resolve({ ok: true, json })
      })
      expect(json).toHaveBeenCalledTimes(1)
      expect(error).not.toHaveBeenCalled()
      expect(warn).not.toHaveBeenCalled()
    }

    return { ...hook, fetcher, resolveLate }
  }

  test('collapse keeps capabilities hidden after a late success', async () => {
    const { result, rerender, fetcher, resolveLate } = renderPendingNavigation()
    rerender({ tenantId: 'a', visible: false })
    expect(result.current.links).toBeUndefined()

    await resolveLate({ settings: true, past: true, personal: true, leavePeriod: true })
    expect(result.current.links).toBeUndefined()
    expect(fetcher.mock.calls).toEqual([navigationGet])
  })

  test('company switch keeps a failed tenant b closed after tenant a succeeds late', async () => {
    const { result, rerender, fetcher, resolveLate } = renderPendingNavigation()
    rerender({ tenantId: 'b', visible: true })
    await waitFor(() => expect(result.current.links).toBeNull())

    await resolveLate({ settings: true, past: true })
    expect(result.current.links).toBeNull()
    expect(fetcher.mock.calls).toEqual([navigationGet, navigationGet])
  })

  test('unmount ignores a late success without warnings or additional requests', async () => {
    const { unmount, fetcher, resolveLate } = renderPendingNavigation()
    unmount()

    await resolveLate({ settings: true, past: true })
    expect(fetcher.mock.calls).toEqual([navigationGet])
  })
})
