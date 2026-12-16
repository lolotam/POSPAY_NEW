import { fireEvent, screen } from '@testing-library/react'
import { createAgent } from '@ui-sdk/react/agent'
import { mount, reply, branch } from '../test-support'
import { AttendanceArea } from '../AttendanceArea'
import Page from '@/app/c/[slug]/attendance/settings/page'

jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => ({ scope: { mode: 'scoped', branchIds: ['shop'] } }) }))
jest.mock('@/components/providers/CompanyContextProvider', () => ({ useCompany: () => ({ tenantId: 'a', userId: 'manager' }) }))

test('a scoped manager sees the Arabic area editor without querying company policy', async () => {
  global.fetch = jest.fn().mockResolvedValueOnce(reply({ branches: [branch] }))
    .mockResolvedValue(reply({ branchId: 'shop', version: 1, latitude: 0, longitude: 0, radiusM: 100 }))
  mount(<Page />, 'ar')
  fireEvent.click(await screen.findByRole('button', { name: /متجر/ }))
  expect(await screen.findByLabelText('خط العرض')).toHaveValue('0')
  expect(screen.getByRole('button', { name: 'حفظ النطاق' })).toBeEnabled()
  expect(jest.mocked(fetch).mock.calls.map(([url]) => url)).toEqual([
    '/api/attendance/manager-correction', '/api/attendance/area?branchId=shop',
  ])
})

test('manager selects an enabled branch, validates coordinates and reloads stale settings', async () => {
  global.fetch = jest.fn().mockResolvedValueOnce(reply({ branches: [branch] }))
    .mockResolvedValueOnce(reply({ branchId: 'shop', version: 0, radiusM: 100 }))
    .mockResolvedValueOnce(reply({ code: 'STALE_VERSION' }, 409))
    .mockResolvedValue(reply({ branchId: 'shop', latitude: 3, longitude: 4, radiusM: 25, version: 1 }))
  mount(<AttendanceArea />)
  fireEvent.click(await screen.findByRole('button', { name: /Shop/ }))
  expect(await screen.findByLabelText('Radius (m)')).toHaveValue('100')
  expect(createAgent().snapshot().map(c => c.label)).toEqual(expect.arrayContaining(['Latitude', 'Longitude', 'Save area']))
  const save = screen.getByRole('button', { name: 'Save area' })
  expect(save).toBeDisabled()
  const change = (name: string, value: string) => fireEvent.input(screen.getByLabelText(name), { target: { value } })
  change('Latitude', '-91')
  change('Longitude', '180')
  expect(save).toBeDisabled()
  change('Latitude', '-90')
  change('Radius (m)', '500.01')
  expect(save).toBeDisabled()
  change('Radius (m)', '500')
  fireEvent.click(save)
  await screen.findByText(/changed/i)
  expect(await screen.findByDisplayValue('25')).toBeTruthy()
  const [url, options] = jest.mocked(fetch).mock.calls[2]
  expect(url).toBe('/api/attendance/area')
  expect(options?.headers).toMatchObject({ 'Idempotency-Key': expect.any(String) })
  expect(JSON.parse(String(options?.body))).toEqual({ latitude: -90, longitude: 180, radiusM: 500, expectedVersion: 0, branchId: 'shop' })
})

test('display-only operator cannot open an editor', async () => {
  global.fetch = jest.fn().mockResolvedValue(reply({}, 403))
  mount(<AttendanceArea />)
  await screen.findByText(/access denied/i)
  expect(screen.queryByLabelText('Latitude')).toBeNull()
})
