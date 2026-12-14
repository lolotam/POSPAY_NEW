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
