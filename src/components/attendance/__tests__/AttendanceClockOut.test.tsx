import { fireEvent, screen } from '@testing-library/react'
import { camera, mount, branch, reply, fix } from '../test-support'
import Page from '@/app/c/[slug]/attendance/page'

test('only original branch and explicit clock out can submit, then show server confirmation', async () => {
  const { detect, getUserMedia } = camera()
  detect.mockResolvedValue([{ rawValue: 'end' }])
  const status = {
    status: 'clocked_in', allowedActions: ['clock_out'], openAttendance: { id: 'expected', branch },
    eligibleBranches: [branch, { ...branch, id: 'other', name: 'Other' }]
  }
  global.fetch = jest.fn().mockResolvedValueOnce(reply(status)).mockResolvedValueOnce(reply({
    id: 'expected', action: 'clock_out', branch, localDate: '2026-12-14', localTime: '13:17:00.000', timeZone: 'Asia/Dubai',
  })).mockResolvedValue(reply({ ...status, status: 'clocked_out', allowedActions: ['clock_in'], openAttendance: null }))
  mount(<Page />)
  fireEvent.click(await screen.findByRole('button', { name: /Shop/ }))
  expect(screen.queryByRole('button', { name: /Other/ })).toBeNull()
  expect(getUserMedia).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Clock out' }))
  await screen.findByText(/Asia\/Dubai/)
  expect(screen.getByText(/Asia\/Dubai/).textContent).toContain('17')
  const writes = jest.mocked(fetch).mock.calls.filter(([url]) => url === '/api/attendance/clock')
  expect(writes).toHaveLength(1)
  expect(navigator.geolocation.watchPosition).toHaveBeenCalledTimes(1)
  expect(navigator.geolocation.clearWatch).toHaveBeenCalledWith(42)
  expect(JSON.parse(String(writes[0][1]?.body))).toEqual({ action: 'clock_out', expectedAttendanceId: 'expected',
    branchId: 'shop', token: 'end', reading: fix })
  jest.restoreAllMocks()
})
