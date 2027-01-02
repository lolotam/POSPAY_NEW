import { act, fireEvent, screen } from '@testing-library/react'
import { createAgent } from '@ui-sdk/react/agent'
import { mount, reply, branch } from '../test-support'
import { AttendanceArea } from '../AttendanceArea'
import Page from '@/app/c/[slug]/attendance/settings/page'
import ar from '../../../../messages/ar/staff.json'
import en from '../../../../messages/en/staff.json'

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

describe.each([
  { locale: 'ar', labels: ar.attendance, branchName: /متجر/ },
  { locale: 'en', labels: en.attendance, branchName: /Shop/ },
] as const)('$locale manager access to a loaded attendance area', ({ locale, labels, branchName }) => {
  const area = { branchId: branch.id, version: 1, latitude: 29.3759, longitude: 47.9774, radiusM: 100 }

  async function openArea(next: Response) {
    global.fetch = jest.fn().mockResolvedValueOnce(reply({ branches: [branch] }))
      .mockResolvedValueOnce(reply(area))
      .mockResolvedValueOnce(next)
    mount(<AttendanceArea />, locale)
    fireEvent.click(await screen.findByRole('button', { name: branchName }))
    expect(await screen.findByLabelText(labels.latitude)).toHaveValue('29.3759')
    expect(screen.getByLabelText(labels.longitude)).toHaveValue('47.9774')
    expect(screen.getByLabelText(labels.radiusM)).toHaveValue('100')
  }

  function reloadArea() {
    fireEvent.click(screen.getByRole('button', { name: branchName }))
    const [url, options] = jest.mocked(fetch).mock.calls[2]
    expect(url).toBe('/api/attendance/area?branchId=shop')
    expect(options?.method ?? 'GET').toBe('GET')
  }

  function saveRadius() {
    fireEvent.input(screen.getByLabelText(labels.radiusM), { target: { value: '125' } })
    fireEvent.click(screen.getByRole('button', { name: labels.saveArea }))
    const [url, options] = jest.mocked(fetch).mock.calls[2]
    expect(url).toBe('/api/attendance/area')
    expect(options?.method).toBe('PUT')
    expect(JSON.parse(String(options?.body))).toMatchObject({ branchId: branch.id, radiusM: 125 })
  }

  async function retryPending() {
    const notice = await screen.findByText(text => [labels.policyUnconfirmed, labels.policySaved].includes(text))
    expect(notice).toHaveTextContent(labels.policyUnconfirmed)
    expect(notice).toBeVisible()
    expect(screen.queryByText(labels.policySaved)).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(3)
    const [, original] = jest.mocked(fetch).mock.calls[2]
    const key = new Headers(original?.headers).get('Idempotency-Key')
    expect(key).toMatch(/\S/)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: labels.retrySame }))
    })
    const [url, retry] = jest.mocked(fetch).mock.calls[3]
    expect(url).toBe('/api/attendance/area')
    expect(retry).toMatchObject({ method: 'PUT', body: original?.body })
    expect(new Headers(retry?.headers).get('Idempotency-Key')).toBe(key)
  }

  async function expectAccessDenied(requestCount = 3) {
    const notice = await screen.findByText(text => [labels.access, labels.policyUnconfirmed, labels.service].includes(text))
    expect(notice).toHaveTextContent(labels.access)
    expect(notice).toBeVisible()
    expect(screen.queryByRole('button', { name: labels.retrySame })).toBeNull()
    for (const label of [labels.latitude, labels.longitude, labels.radiusM]) {
      expect(screen.queryByLabelText(label)).toBeNull()
    }
    expect(screen.queryByRole('button', { name: branchName })).toBeNull()
    expect(screen.queryByText(branchName)).toBeNull()
    expect(screen.queryByRole('button', { name: labels.saveArea })).toBeNull()
    expect(screen.queryByText(labels.policyUnconfirmed)).toBeNull()
    for (const value of [area.latitude, area.longitude, area.radiusM, 125]) {
      expect(screen.queryByDisplayValue(String(value))).toBeNull()
    }
    expect(fetch).toHaveBeenCalledTimes(requestCount)
  }

  test('unreadable PUT 200 stays unconfirmed until the same request succeeds on retry', async () => {
    const response = reply({}, 200)
    response.json = async () => { throw new SyntaxError('Unexpected end of JSON input') }
    await openArea(response)
    jest.mocked(fetch).mockResolvedValueOnce(reply({ branchId: branch.id, version: 2 }))
      .mockResolvedValueOnce(reply({ ...area, version: 2, radiusM: 125 }))
    saveRadius()
    await retryPending()
    expect(await screen.findByText(labels.policySaved)).toBeVisible()
    expect(await screen.findByLabelText(labels.radiusM)).toHaveValue('125')
    expect(screen.queryByRole('button', { name: labels.retrySame })).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(5)
    const [url, options] = jest.mocked(fetch).mock.calls[4]
    expect(url).toBe('/api/attendance/area?branchId=shop')
    expect(options?.method ?? 'GET').toBe('GET')
  })

  test.each([{}, { branchId: 'other', version: 2 }, { branchId: branch.id, version: '2' }, { branchId: branch.id, version: 1 }])(
    'PUT with invalid acknowledgement %j keeps the change unconfirmed', async acknowledgement => {
      await openArea(reply(acknowledgement))
      saveRadius()
      expect(await screen.findByText(labels.policyUnconfirmed)).toBeVisible()
      expect(screen.queryByText(labels.policySaved)).toBeNull()
      expect(screen.getByLabelText(labels.radiusM)).toHaveValue('125')
      expect(screen.getByRole('button', { name: labels.retrySame })).toBeEnabled()
    },
  )

  test.each([401, 403, 404])('PUT retry %i clears the pending change and branch without a reload', async status => {
    await openArea(reply({}, 500))
    jest.mocked(fetch).mockResolvedValueOnce(reply({}, status))
    saveRadius()
    await retryPending()
    await expectAccessDenied(4)
  })

  test.each([401, 403, 404])('GET %i removes the branch and area on reload', async status => {
    await openArea(reply({}, status))
    reloadArea()
    await expectAccessDenied()
  })

  describe.each(['JSON', 'empty'])('PUT with %s response body', body => {
    test.each([401, 403, 404])('status %i removes the branch and area without retry', async status => {
      const response = reply({}, status)
      if (body === 'empty') response.json = async () => { throw new SyntaxError('Unexpected end of JSON input') }
      await openArea(response)
      saveRadius()
      await expectAccessDenied()
    })
  })

  test('GET 500 reports a service error and keeps the branch available', async () => {
    await openArea(reply({}, 500))
    reloadArea()
    expect(await screen.findByText(labels.service)).toBeVisible()
    expect(screen.getByRole('button', { name: branchName })).toBeEnabled()
  })

  test('PUT 500 lets the manager retry the same change with the same idempotency key', async () => {
    await openArea(reply({}, 500))
    jest.mocked(fetch).mockResolvedValueOnce(reply({ branchId: branch.id, version: 2 }))
      .mockResolvedValueOnce(reply({ ...area, version: 2, radiusM: 125 }))
    saveRadius()
    expect(await screen.findByText(labels.policyUnconfirmed)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: labels.retrySame }))
    expect(await screen.findByText(labels.policySaved)).toBeVisible()
    expect(await screen.findByLabelText(labels.radiusM)).toHaveValue('125')
    const [, original] = jest.mocked(fetch).mock.calls[2]
    expect(original?.headers).toMatchObject({ 'Idempotency-Key': expect.any(String) })
    expect(fetch).toHaveBeenNthCalledWith(4, '/api/attendance/area', expect.objectContaining({
      method: 'PUT', body: original?.body, headers: original?.headers,
    }))
  })
})
