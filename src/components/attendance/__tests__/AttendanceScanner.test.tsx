import { fireEvent, screen, waitFor } from '@testing-library/react'
import { createAgent } from '@ui-sdk/react/agent'
import { camera, mount, branch, reply } from '../test-support'
import Page from '@/app/c/[slug]/attendance/page'
import { AttendanceScanner } from '../AttendanceScanner'

afterEach(() => jest.restoreAllMocks())

test('branch and explicit intent precede capture, repeated codes submit once', async () => {
  const { getUserMedia, stop, detect } = camera()
  detect.mockResolvedValue([{ rawValue: 'first' }, { rawValue: 'second' }])
  const status = { status: 'clocked_out', allowedActions: ['clock_in'], eligibleBranches: [branch] }
  global.fetch = jest.fn().mockResolvedValue(reply(status)).mockResolvedValueOnce(reply(status))
    .mockResolvedValueOnce(reply({ action: 'clock_in', branch, localDate: '2026-12-13', localTime: '00:05:00.000', timeZone: 'Asia/Dubai' }))
  mount(<Page />)
  fireEvent.click(await screen.findByRole('button', { name: /Shop/ }))
  expect(getUserMedia).not.toHaveBeenCalled()
  expect(createAgent().snapshot().some(c => c.label === 'Clock in')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Clock in' }))
  await waitFor(() => expect(stop).toHaveBeenCalled())
  const writes = jest.mocked(fetch).mock.calls.filter(([url]) => url === '/api/attendance/clock')
  expect(writes).toHaveLength(1)
  expect(JSON.parse(String(writes[0][1]?.body))).toEqual({ action: 'clock_in', branchId: 'shop', token: 'first' })
  expect(writes[0][1]?.headers).toMatchObject({ 'Idempotency-Key': expect.stringMatching(/^[a-f0-9-]{36}$/) })
})

test.each(['ar', 'en'] as const)('denial and unavailable offer localized manager assistance with no manual input in %s', async locale => {
  for (const name of ['NotAllowedError', 'NotFoundError']) {
    const { getUserMedia } = camera()
    getUserMedia.mockRejectedValue(new DOMException('', name))
    const submit = jest.fn()
    global.fetch = jest.fn()
    const view = mount(<AttendanceScanner onScan={submit} onCancel={jest.fn()} onRefresh={jest.fn()} />, locale)
    expect(await screen.findByText(locale === 'ar' ? /مديرك/ : /ask your manager/i)).toBeTruthy()
    expect(view.container.querySelector('input,textarea')).toBeNull()
    expect(submit).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
    view.unmount()
  }
})

test('visibility loss cancels capture and releases tracks', async () => {
  const { detect, stop } = camera()
  const cancel = jest.fn()
  mount(<AttendanceScanner onScan={jest.fn()} onCancel={cancel} onRefresh={jest.fn()} />)
  await waitFor(() => expect(detect).toHaveBeenCalled())
  jest.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  fireEvent(document, new Event('visibilitychange'))
  expect(cancel).toHaveBeenCalled()
  expect(stop).toHaveBeenCalled()
})

test('offline never starts camera', async () => {
  const { getUserMedia } = camera()
  Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
  mount(<AttendanceScanner onScan={jest.fn()} onCancel={jest.fn()} onRefresh={jest.fn()} />)
  await screen.findByText(/offline/i)
  expect(getUserMedia).not.toHaveBeenCalled()
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
})
