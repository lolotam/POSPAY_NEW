import { fireEvent, screen } from '@testing-library/react'
import ar from '../../../../messages/ar/staff.json'
import en from '../../../../messages/en/staff.json'
import { AttendanceArea } from '../AttendanceArea'
import { branch, mount, reply } from '../test-support'

const originalFetch = global.fetch
const area = { branchId: branch.id, version: 3, latitude: 0, longitude: 0, radiusM: 100 }

afterEach(() => { global.fetch = originalFetch })

it.each([
  { locale: 'ar', labels: ar.attendance, name: /متجر/ },
  { locale: 'en', labels: en.attendance, name: /Shop/ },
] as const)('$locale accepts a matching same-version acknowledgement when saving an unchanged area', async ({ locale, labels, name }) => {
  const fetchMock = jest.fn()
    .mockResolvedValueOnce(reply({ branches: [branch] }))
    .mockResolvedValueOnce(reply(area))
    .mockResolvedValueOnce(reply({ branchId: branch.id, version: area.version }))
    .mockResolvedValueOnce(reply(area))
  global.fetch = fetchMock
  mount(<AttendanceArea />, locale)

  fireEvent.click(await screen.findByRole('button', { name }))
  expect(await screen.findByLabelText(labels.radiusM)).toHaveValue('100')
  fireEvent.click(screen.getByRole('button', { name: labels.saveArea }))
  expect(await screen.findByText(labels.policySaved)).toBeVisible()
  expect(await screen.findByLabelText(labels.radiusM)).toHaveValue('100')
  expect(screen.queryByRole('button', { name: labels.retrySame })).toBeNull()
  expect(fetchMock).toHaveBeenCalledTimes(4)
  const [url, options] = fetchMock.mock.calls[2] as [string, RequestInit]
  expect(url).toBe('/api/attendance/area')
  expect(options.method).toBe('PUT')
  expect(JSON.parse(String(options.body))).toEqual({ branchId: branch.id, expectedVersion: 3, latitude: 0, longitude: 0, radiusM: 100 })
  expect(fetchMock).toHaveBeenNthCalledWith(4, `/api/attendance/area?branchId=${branch.id}`, expect.anything())
})
