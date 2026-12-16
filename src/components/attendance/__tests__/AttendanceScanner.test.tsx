import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { createAgent } from '@ui-sdk/react/agent'
import { raw } from 'bwip-js/browser'
import { camera, mount, branch, reply, fix, position } from '../test-support'
import Page from '@/app/c/[slug]/attendance/page'
import { AttendanceScanner } from '../AttendanceScanner'
import { AttendanceDisplay } from '../AttendanceDisplay'

afterEach(() => jest.restoreAllMocks())

test('the installed fallback reads a real QR from camera pixels without a native detector', async () => {
  camera()
  Object.assign(window, { BarcodeDetector: undefined })
  const [qr] = raw({ bcid: 'qrcode', text: 'local-test-challenge' })
  if (!('pixs' in qr)) throw new Error('Missing matrix')
  const width = (qr.pixx + 8) * 4
  const data = new Uint8ClampedArray(width * width * 4).fill(255)
  for (let y = 0; y < qr.pixy * 4; y++) for (let x = 0; x < qr.pixx * 4; x++) {
    const i = ((y + 16) * width + x + 16) * 4
    if (qr.pixs[(y >> 2) * qr.pixx + (x >> 2)]) data.fill(0, i, i + 3)
  }
  jest.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(width)
  jest.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(width)
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: jest.fn(), getImageData: () => ({ data }),
  } as unknown as CanvasRenderingContext2D)
  const submit = jest.fn()
  mount(<AttendanceScanner onScan={submit} onCancel={jest.fn()} onRefresh={jest.fn()} />)
  await waitFor(() => expect(submit).toHaveBeenCalledWith('local-test-challenge'))
})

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
  expect(JSON.parse(String(writes[0][1]?.body))).toEqual({ action: 'clock_in', branchId: 'shop', token: 'first', reading: fix })
  expect(navigator.geolocation.watchPosition).toHaveBeenCalledTimes(1)
  expect(navigator.geolocation.clearWatch).toHaveBeenCalledWith(42)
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

test('display never requests location', async () => {
  const { watchPosition } = camera()
  global.fetch = jest.fn().mockResolvedValue(reply({}, 403))
  mount(<AttendanceDisplay branchId="shop" onExit={jest.fn()} />)
  await screen.findByRole('alert')
  expect(watchPosition).not.toHaveBeenCalled()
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

async function awaitingLocation() {
  const { watchPosition, clearWatch, detect } = camera()
  watchPosition.mockImplementation(() => 12)
  detect.mockResolvedValue([{ rawValue: 'new' }])
  global.fetch = jest.fn().mockResolvedValue(reply({ status: 'clocked_out', allowedActions: ['clock_in'], eligibleBranches: [branch] }))
  const view = mount(<Page />)
  fireEvent.click(await screen.findByRole('button', { name: /Shop/ }))
  expect(screen.getByText(/one location reading/i)).toBeTruthy()
  expect(watchPosition).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Clock in' }))
  await waitFor(() => expect(watchPosition).toHaveBeenCalledWith(expect.any(Function), expect.any(Function),
    expect.objectContaining({ maximumAge: 0, enableHighAccuracy: true })))
  return { view, clearWatch, watchPosition, callbacks: jest.mocked(navigator.geolocation.watchPosition).mock.calls[0] }
}

test.each(['cancel', 'hidden', 'unmount', 'denied', 'timeout'])('stop and ignore a late fix after %s', async reason => {
  const { view, clearWatch, callbacks, watchPosition } = await awaitingLocation()
  if (reason === 'cancel') fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  else if (reason === 'unmount') view.unmount()
  else if (reason === 'hidden') {
    jest.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    fireEvent(document, new Event('visibilitychange'))
  } else {
    await act(async () => callbacks[1]?.({ code: reason === 'denied' ? 1 : 3 } as GeolocationPositionError))
    expect((await screen.findByRole('alert')).textContent).toMatch(/manager/i)
    fireEvent.click(screen.getByRole('button', { name: 'Clock in' }))
    await waitFor(() => expect(watchPosition).toHaveBeenCalledTimes(2))
  }
  expect(clearWatch).toHaveBeenCalledWith(12)
  callbacks[0](position as GeolocationPosition)
  expect(fetch).toHaveBeenCalledTimes(1)
})

test('outside guidance takes precedence over generic 403', async () => {
  const { callbacks } = await awaitingLocation()
  jest.mocked(fetch).mockResolvedValueOnce({ ...reply({ code: 'OUTSIDE_AREA' }, 403), headers: new Headers() })
  await act(async () => callbacks[0](position as GeolocationPosition))
  expect((await screen.findByRole('alert')).textContent).toMatch(/outside/i)
})

test('offline never starts camera', async () => {
  const { getUserMedia } = camera()
  Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
  mount(<AttendanceScanner onScan={jest.fn()} onCancel={jest.fn()} onRefresh={jest.fn()} />)
  await screen.findByText(/offline/i)
  expect(getUserMedia).not.toHaveBeenCalled()
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
})
