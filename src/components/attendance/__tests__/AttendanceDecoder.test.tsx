import { screen, waitFor } from '@testing-library/react'
import { camera, mount } from '../test-support'
import { AttendanceScanner } from '../AttendanceScanner'

const mockDecode = jest.fn()
const mockLoad = jest.fn()
jest.mock('jsqr', () => {
  mockLoad()
  return { __esModule: true, default: mockDecode }
}, { virtual: true })
afterEach(() => { jest.restoreAllMocks(); jest.clearAllMocks() })

test('native QR detection releases the camera after first result', async () => {
  const { detect, stop } = camera()
  detect.mockResolvedValue([{ rawValue: 'challenge' }])
  const submit = jest.fn()
  mount(<AttendanceScanner onScan={submit} onCancel={jest.fn()} onRefresh={jest.fn()} />)
  await waitFor(() => expect(submit).toHaveBeenCalledWith('challenge'))
  expect(stop).toHaveBeenCalled()
  expect(mockLoad).not.toHaveBeenCalled()
})

test.each(['absent', 'unsupported', 'error'])('active %s fallback decodes the first camera result once', async mode => {
  const { detect, stop } = camera()
  if (mode === 'error') detect.mockRejectedValue(new Error())
  else Object.assign(window, { BarcodeDetector: mode === 'absent' ? undefined : class { static getSupportedFormats = async () => [] } })
  jest.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(4)
  jest.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(3)
  const pixels = new Uint8ClampedArray(48)
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: jest.fn(), getImageData: () => ({ data: pixels }),
  } as unknown as CanvasRenderingContext2D)
  mockDecode.mockReturnValueOnce(null).mockReturnValueOnce({ data: 'fallback' })
  const submit = jest.fn()
  mount(<AttendanceScanner onScan={submit} onCancel={jest.fn()} onRefresh={jest.fn()} />)
  await waitFor(() => expect(submit).toHaveBeenCalledWith('fallback'))
  expect(mockDecode).toHaveBeenCalledWith(pixels, 4, 3)
  expect(submit).toHaveBeenCalledTimes(1)
  expect(stop).toHaveBeenCalledTimes(1)
})

test.each(['absent', 'unsupported', 'error'])('decoder %s fails safely with no employee input', async mode => {
  const { detect } = camera()
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  if (mode === 'error') detect.mockRejectedValue(new Error())
  else Object.assign(window, { BarcodeDetector: mode === 'absent' ? undefined : class { static getSupportedFormats = async () => ['code_128'] } })
  const submit = jest.fn()
  const view = mount(<AttendanceScanner onScan={submit} onCancel={jest.fn()} onRefresh={jest.fn()} />)
  await screen.findByText(/decoder/i)
  expect(view.container.querySelector('input,textarea,[contenteditable]')).toBeNull()
  expect(submit).not.toHaveBeenCalled()
})
