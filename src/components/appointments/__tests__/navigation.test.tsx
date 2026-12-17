import { act, renderHook, waitFor } from '@testing-library/react'
import type { CompanyContext } from '@/components/providers/CompanyContextProvider'
import { SCOPE_DISCONNECTED_EVENT, SCOPE_RECONNECTED_EVENT } from '@/lib/websocket/client'
import { invalidateServiceAppointmentNavigation, useServiceAppointmentNavigation } from '../navigation'

jest.mock('next/navigation', () => ({ usePathname: () => '/service-appointments' }))
jest.mock('@/hooks/useWebSocket', () => ({ useDataChange: jest.fn() }))

const company = { tenantId: 'shop', userId: 'staff' } as CompanyContext
const scope = { mode: 'scoped', branchIds: ['west', 'east'] } as const
const answer = (canOpenServiceAppointments: boolean) => ({
  ok: true, json: async () => ({ canOpenServiceAppointments }),
} as Response)

it('shares the in-flight read across shells and discards late evidence after invalidation and disconnect', async () => {
  let resolveOld!: (response: Response) => void
  let resolveNew!: (response: Response) => void
  const requests = jest.fn()
    .mockReturnValueOnce(new Promise<Response>(resolve => { resolveOld = resolve }))
    .mockReturnValueOnce(new Promise<Response>(resolve => { resolveNew = resolve }))
    .mockResolvedValue(answer(true))
  global.fetch = requests
  const render = () => useServiceAppointmentNavigation(company, { ...scope, branchIds: [...scope.branchIds] })
  const first = renderHook(render)
  const second = renderHook(render)
  const third = renderHook(render)
  expect(requests).toHaveBeenCalledTimes(1)
  act(() => invalidateServiceAppointmentNavigation())
  expect(requests).toHaveBeenCalledTimes(2)
  await act(async () => resolveOld(answer(true)))
  for (const hook of [first, second, third]) expect(hook.result.current).toBe(false)
  await act(async () => resolveNew(answer(true)))
  for (const hook of [first, second, third]) expect(hook.result.current).toBe(true)
  act(() => window.dispatchEvent(new Event(SCOPE_DISCONNECTED_EVENT)))
  for (const hook of [first, second, third]) expect(hook.result.current).toBe(false)
  expect(requests).toHaveBeenCalledTimes(2)
  act(() => window.dispatchEvent(new Event(SCOPE_RECONNECTED_EVENT)))
  await waitFor(() => expect(third.result.current).toBe(true))
  expect(requests).toHaveBeenCalledTimes(3)
})
