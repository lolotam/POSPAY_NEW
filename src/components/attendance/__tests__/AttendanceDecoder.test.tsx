import { screen, waitFor } from '@testing-library/react'
import { camera, mount } from '../test-support'
import { AttendanceScanner } from '../AttendanceScanner'

afterEach(() => jest.restoreAllMocks())

test('native QR detection releases the camera after first result', async () => {
  const { detect, stop } = camera()
  detect.mockResolvedValue([{ rawValue: 'challenge' }])
  const submit = jest.fn()
  mount(<AttendanceScanner onScan={submit} onCancel={jest.fn()} onRefresh={jest.fn()} />)
  await waitFor(() => expect(submit).toHaveBeenCalledWith('challenge'))
  expect(stop).toHaveBeenCalled()
})

test.each(['absent', 'unsupported', 'error'])('decoder %s fails safely with no employee input', async mode => {
  const { detect } = camera()
  if (mode === 'error') detect.mockRejectedValue(new Error())
  else Object.assign(window, { BarcodeDetector: mode === 'absent' ? undefined : class { static getSupportedFormats = async () => ['code_128'] } })
  const submit = jest.fn()
  const view = mount(<AttendanceScanner onScan={submit} onCancel={jest.fn()} onRefresh={jest.fn()} />)
  await screen.findByText(/decoder/i)
  expect(view.container.querySelector('input,textarea,[contenteditable]')).toBeNull()
  expect(submit).not.toHaveBeenCalled()
})
