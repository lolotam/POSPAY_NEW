import { fireEvent, screen } from '@testing-library/react'
import { camera, mount, branch, reply, fix } from '../test-support'
import Page from '@/app/c/[slug]/attendance/page'

afterEach(() => jest.restoreAllMocks())

async function interrupted() {
  const { detect } = camera()
  detect.mockResolvedValue([{ rawValue: 'original' }, { rawValue: 'duplicate' }])
  const status = { status: 'clocked_out', allowedActions: ['clock_in'], eligibleBranches: [branch] }
  global.fetch = jest.fn().mockResolvedValueOnce(reply(status)).mockRejectedValueOnce(new Error()).mockResolvedValue(reply(status))
  const view = mount(<Page />)
  fireEvent.click(await screen.findByRole('button', { name: /Shop/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Clock in' }))
  await screen.findByRole('alert')
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(screen.queryByText('Clock out')).toBeNull()
  expect(document.body.textContent).not.toContain('original')
  return view
}

test('lost response only retries identical intent and key, then refreshes authenticated status', async () => {
  await interrupted()
  jest.mocked(fetch).mockResolvedValueOnce({
    ...reply({ action: 'clock_in', branch, localDate: '2026-12-12', localTime: '15:05:00', timeZone: 'UTC' }),
    headers: new Headers({ 'Idempotent-Replay': 'true' }),
  } as Response)
  fireEvent.click(screen.getByRole('button', { name: /Retry same/i }))
  await screen.findByText(/recovered/i)
  const calls = jest.mocked(fetch).mock.calls
  expect(navigator.geolocation.watchPosition).toHaveBeenCalledTimes(1)
  const { reading, ...intent } = JSON.parse(String(calls[1][1]?.body))
  expect(reading).toEqual(fix)
  expect(intent).toEqual({ branchId: 'shop', action: 'clock_in', token: 'original' })
  expect(JSON.parse(String(calls[2][1]?.body))).toEqual(intent)
  expect(calls[2][1]?.headers).toEqual(calls[1][1]?.headers)
  expect(calls[3][0]).toBe('/api/my/attendance')
})

test('offline never queues, explicit refresh and unmount discard retry', async () => {
  const view = await interrupted()
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: false })
  fireEvent.click(screen.getByRole('button', { name: /Retry same/i }))
  expect(fetch).toHaveBeenCalledTimes(2)
  Object.defineProperty(navigator, 'onLine', { configurable: true, value: true })
  fireEvent(window, new Event('online'))
  expect(fetch).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByRole('button', { name: 'Refresh status' }))
  await screen.findByRole('button', { name: /Shop/ })
  expect(screen.queryByText(/Retry same/i)).toBeNull()
  view.unmount()
  const next = await interrupted()
  next.unmount()
  mount(<Page />)
  await screen.findByRole('button', { name: /Shop/ })
  expect(screen.queryByText(/Retry same/i)).toBeNull()
})
