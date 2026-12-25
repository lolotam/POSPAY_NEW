import { act, renderHook, waitFor } from '@testing-library/react'
import { useKitchenStationPermissions } from '../useKitchenStationPermissions'
import { sharedRead } from '@/lib/client/shared-read'

let mockUser = { id: 'owner', tenantId: 'a', role: 'owner' }
jest.mock('next-auth/react', () => ({
  useSession: () => ({ status: 'authenticated', data: { user: mockUser } }),
}))
jest.mock('@/lib/client/shared-read', () => ({ sharedRead: jest.fn() }))
jest.mock('../useRealtimeData', () => ({ useRealtimeData: jest.fn() }))

const read = sharedRead as jest.Mock
const success = { ok: true, startedAt: 1, data: { permissions: {
  manageKitchenStations: true, takeRestaurantOrders: true, manageRestaurantOrders: false,
} } }

it('withholds role defaults while loading, stale or unavailable and drops old identities', async () => {
  let complete!: (value: typeof success) => void
  read.mockReturnValueOnce(new Promise(resolve => { complete = resolve }))
  const { result, rerender } = renderHook(useKitchenStationPermissions)
  expect(result.current).toMatchObject({ pending: true, configure: false, read: false })
  await act(async () => { complete(success) })
  expect(result.current).toMatchObject({ pending: false, configure: true, read: true, manage: false })
  read.mockResolvedValueOnce({ ok: false, status: 503, startedAt: 2 })
  await act(async () => { await result.current.refresh({ source: 'poll', fresh: false }) })
  expect(result.current.configure).toBe(false)
  read.mockResolvedValueOnce({ ...success, startedAt: 3 })
  await act(async () => { await result.current.refresh() })
  expect(result.current.configure).toBe(true)
  read.mockResolvedValueOnce({ ok: false, status: 500, startedAt: 4 })
  await act(async () => { await result.current.refresh({ source: 'event', fresh: true, since: 4 }) })
  expect(result.current).toMatchObject({ pending: true, configure: false, read: false })
  read.mockReturnValueOnce(new Promise(resolve => { complete = resolve }))
  mockUser = { ...mockUser, tenantId: 'b' }
  rerender()
  expect(result.current.configure).toBe(false)
  read.mockResolvedValueOnce({ ok: true, startedAt: 6, data: { permissions: {} } })
  mockUser = { ...mockUser, id: 'other' }
  rerender()
  await waitFor(() => expect(result.current.pending).toBe(false))
  await act(async () => { complete({ ...success, startedAt: 7 }) })
  expect(result.current).toMatchObject({ configure: false, read: false, manage: false })
})
