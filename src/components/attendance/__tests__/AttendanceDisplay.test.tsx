import { act, screen, fireEvent } from '@testing-library/react'
import { toCanvas } from 'bwip-js/browser'
import { mount, branch, reply } from '../test-support'
import { AttendanceDisplay } from '../AttendanceDisplay'
import { existsSync, readFileSync } from 'node:fs'

jest.mock('bwip-js/browser', () => ({ toCanvas: jest.fn() }))
const data = { branch, token: 'private-challenge', serverNow: '2026-12-12T00:00:28Z', window: { seconds: 30, end: '2026-12-12T00:00:30Z' } }
beforeEach(() => { jest.useFakeTimers(); jest.clearAllMocks() })
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks() })

test('company navigation strips account and chat UI only for display', () => {
  const group = 'src/app/c/(presentation)/[slug]/attendance/display'
  expect(existsSync(group + '/page.tsx')).toBe(true)
  expect(existsSync('src/app/c/[slug]/attendance/display/page.tsx')).toBe(false)
  const layout = readFileSync(group + '/layout.tsx', 'utf8')
  expect(layout).toContain('SessionValidator')
  expect(layout).toContain('requireCompanySession')
  expect(layout).not.toMatch(/ChatHub|Navbar|TenantShell|AttendanceShell/)
  const company = readFileSync('src/app/c/[slug]/layout.tsx', 'utf8')
  expect(company).toContain('<ChatHub')
  expect(company).toContain('<Navbar')
  expect(company).not.toContain('AttendanceShell')
})

test('expired canvas disappears even if the next response never arrives', async () => {
  global.fetch = jest.fn().mockResolvedValueOnce(reply(data)).mockImplementation(() => new Promise(() => { }))
  const view = mount(<AttendanceDisplay branchId="shop" onExit={jest.fn()} />)
  await act(async () => { })
  expect(view.container.querySelector('canvas')).toBeVisible()
  await act(async () => jest.advanceTimersByTimeAsync(2000))
  expect(view.container.querySelector('canvas')).toBeNull()
})

test('local canvas, conservative countdown and rotation, authorization loss clears immediately', async () => {
  global.fetch = jest.fn().mockResolvedValueOnce(reply(data)).mockResolvedValueOnce(reply({ ...data, token: 'next' }))
    .mockResolvedValue(reply({}, 403))
  const view = mount(<AttendanceDisplay branchId="shop" onExit={jest.fn()} />)
  await act(async () => { })
  expect(toCanvas).toHaveBeenCalledTimes(1)
  expect(view.container.textContent).not.toContain('private-challenge')
  expect(view.container.querySelector('canvas')).toBeVisible()
  expect(screen.getByText(/2 seconds/)).toBeTruthy()
  await act(async () => jest.advanceTimersByTimeAsync(2000))
  expect(toCanvas).toHaveBeenCalledTimes(2)
  await act(async () => jest.advanceTimersByTimeAsync(2000))
  expect(view.container.querySelector('canvas')).toBeNull()
  expect(screen.getByRole('alert')).toBeTruthy()
})

test('hidden screen drops QR and ignores old request after visibility restoration', async () => {
  let finish!: (response: Response) => void
  global.fetch = jest.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve })).mockResolvedValue(reply(data))
  const view = mount(<AttendanceDisplay branchId="shop" onExit={jest.fn()} />)
  const visibility = jest.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  fireEvent(document, new Event('visibilitychange'))
  await act(async () => finish(reply(data)))
  expect(toCanvas).not.toHaveBeenCalled()
  visibility.mockReturnValue(false)
  await act(async () => { fireEvent(document, new Event('visibilitychange')) })
  expect(toCanvas).toHaveBeenCalledTimes(1)
  view.unmount()
})

test('switching branch discards delayed previous response', async () => {
  let finish!: (response: Response) => void
  global.fetch = jest.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve })).mockResolvedValue(reply({}, 403))
  const view = mount(<AttendanceDisplay branchId="shop" onExit={jest.fn()} />)
  view.unmount()
  mount(<AttendanceDisplay branchId="other" onExit={jest.fn()} />)
  await act(async () => finish(reply(data)))
  expect(toCanvas).not.toHaveBeenCalled()
})

const advance = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms))
const reconnect = () => act(async () => { fireEvent(window, new Event('online')) })

test('5xx hides the expired QR, backs off to 30s and resets after recovery', async () => {
  const fetch = global.fetch = jest.fn().mockResolvedValueOnce(reply(data))
  const delays = [1000, 2000, 4000, 8000, 16000, 30000, 30000]
  delays.forEach(() => fetch.mockResolvedValueOnce(reply({ code: 'SIGNING_UNAVAILABLE' }, 503)))
  fetch.mockResolvedValueOnce(reply(data)).mockResolvedValueOnce(reply({}, 502)).mockResolvedValue(reply(data))
  const view = mount(<AttendanceDisplay branchId="shop" onExit={jest.fn()} />)
  const qr = () => view.container.querySelector('canvas')
  await advance(0)
  expect(qr()).toBeVisible()
  await advance(2000)
  for (const [index, delay] of delays.entries()) {
    expect(qr()).toBeNull()
    expect(screen.getByRole('alert')).toHaveTextContent('Reconnecting')
    await advance(delay - 1)
    expect(fetch).toHaveBeenCalledTimes(index + 2)
    expect(qr()).toBeNull()
    await advance(1)
  }
  expect(qr()).toBeVisible()
  expect(screen.queryByRole('alert')).toBeNull()
  await advance(2000)
  expect(qr()).toBeNull()
  await advance(1000)
  expect(qr()).toBeVisible()
})

test('network failure retries without showing a QR while the new request is pending', async () => {
  let finish!: (response: Response) => void
  global.fetch = jest.fn().mockRejectedValueOnce(new TypeError('offline'))
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const view = mount(<AttendanceDisplay branchId="shop" onExit={jest.fn()} />)
  await advance(999)
  expect(global.fetch).toHaveBeenCalledTimes(1)
  await advance(1)
  expect(global.fetch).toHaveBeenCalledTimes(2)
  expect(screen.getByRole('alert')).toHaveTextContent('Reconnecting')
  expect(view.container.querySelector('canvas')).toBeNull()
  await act(async () => finish(reply(data)))
  expect(view.container.querySelector('canvas')).toBeVisible()
})

test('hiding the tab during backoff pauses retries until it becomes visible', async () => {
  global.fetch = jest.fn().mockResolvedValueOnce(reply({}, 503)).mockResolvedValue(reply(data))
  const view = mount(<AttendanceDisplay branchId="shop" onExit={jest.fn()} />, 'ar')
  await advance(500)
  expect(screen.getByRole('alert')).toHaveTextContent('إعادة الاتصال')
  const hidden = jest.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  fireEvent(document, new Event('visibilitychange'))
  await advance(60000)
  expect(global.fetch).toHaveBeenCalledTimes(1)
  expect(view.container.querySelector('canvas')).toBeNull()
  hidden.mockReturnValue(false)
  await act(async () => { fireEvent(document, new Event('visibilitychange')) })
  expect(global.fetch).toHaveBeenCalledTimes(2)
  expect(view.container.querySelector('canvas')).toBeVisible()
  expect(screen.queryByRole('alert')).toBeNull()
})

test.each([null, 'invalid', '1e1', '0'])('429 defaults to 60 seconds for Retry-After %p', async header => {
  const limited = { ...reply({}, 429), headers: { get: () => header } }
  global.fetch = jest.fn().mockResolvedValueOnce(limited).mockResolvedValue(reply(data))
  const view = mount(<AttendanceDisplay branchId="shop" onExit={jest.fn()} />)
  await advance(59999)
  expect(screen.getByRole('alert')).toHaveTextContent('60 seconds')
  expect(global.fetch).toHaveBeenCalledTimes(1)
  expect(view.container.querySelector('canvas')).toBeNull()
  await advance(1)
  expect(global.fetch).toHaveBeenCalledTimes(2)
  expect(view.container.querySelector('canvas')).toBeVisible()
})

test('429 respects Retry-After seconds across reconnect and visibility changes', async () => {
  const limited = { ...reply({}, 429), headers: { get: (name: string) => name === 'Retry-After' ? '7' : null } }
  global.fetch = jest.fn().mockResolvedValueOnce(limited).mockResolvedValue(reply(data))
  const view = mount(<AttendanceDisplay branchId="shop" onExit={jest.fn()} />)
  await advance(1000)
  expect(screen.getByRole('alert')).toHaveTextContent('7 seconds')
  await reconnect()
  fireEvent(document, new Event('visibilitychange'))
  await advance(5999)
  expect(global.fetch).toHaveBeenCalledTimes(1)
  expect(view.container.querySelector('canvas')).toBeNull()
  await advance(1)
  expect(global.fetch).toHaveBeenCalledTimes(2)
  expect(view.container.querySelector('canvas')).toBeVisible()
})

test('online cancels pending backoff and resumes immediately after offline', async () => {
  global.fetch = jest.fn().mockRejectedValueOnce(new TypeError('offline')).mockResolvedValue(reply(data))
  const view = mount(<AttendanceDisplay branchId="shop" onExit={jest.fn()} />)
  await advance(100)
  await reconnect()
  expect(view.container.querySelector('canvas')).toBeVisible()
  await advance(1000)
  expect(global.fetch).toHaveBeenCalledTimes(2)
  fireEvent(window, new Event('offline'))
  expect(view.container.querySelector('canvas')).toBeNull()
  await reconnect()
  expect(global.fetch).toHaveBeenCalledTimes(3)
  expect(view.container.querySelector('canvas')).toBeVisible()
})

test.each([401, 403, 404])('%i stops presentation even after reconnect or tab restore', async status => {
  global.fetch = jest.fn().mockResolvedValueOnce(reply({}, status)).mockResolvedValue(reply(data))
  const view = mount(<AttendanceDisplay branchId="shop" onExit={jest.fn()} />)
  await advance(0)
  fireEvent(window, new Event('offline'))
  await reconnect()
  fireEvent(document, new Event('visibilitychange'))
  await advance(60000)
  expect(global.fetch).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('alert')).toHaveTextContent('Presentation stopped')
  expect(view.container.querySelector('canvas')).toBeNull()
})

test('unmount removes the online listener and cancels the pending retry', async () => {
  global.fetch = jest.fn().mockResolvedValue(reply({}, 500))
  const view = mount(<AttendanceDisplay branchId="shop" onExit={jest.fn()} />)
  await advance(0)
  view.unmount()
  await reconnect()
  await advance(60000)
  expect(global.fetch).toHaveBeenCalledTimes(1)
})
