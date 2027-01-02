import { act, fireEvent, screen } from '@testing-library/react'
import AttendanceSettingsPage from '@/app/c/[slug]/attendance/settings/page'
import { renderWithIntl } from '@/test-utils/intl'
import ar from '../../../../messages/ar/staff.json'
import en from '../../../../messages/en/staff.json'
import { AttendanceArea } from '../AttendanceArea'
import { branch, reply } from '../test-support'

const otherBranch = { id: 'other-shop', name: 'Other branch', nameAr: 'الفرع الآخر', code: 'R2' }
const mockScope = jest.fn()
const mockCompany = jest.fn()
jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => mockScope() }))
jest.mock('@/components/providers/CompanyContextProvider', () => ({ useCompany: () => mockCompany() }))

const area = { branchId: branch.id, version: 1, latitude: 0, longitude: 0, radiusM: 100 }
const originalFetch = global.fetch

afterEach(() => {
  global.fetch = originalFetch
})

function deferredReply() {
  let release!: (response: Response) => void
  const response = new Promise<Response>((resolve) => { release = resolve })
  return { response, release }
}

describe.each([
  { locale: 'ar', labels: ar.attendance, name: /متجر/, other: /الفرع الآخر/ },
  { locale: 'en', labels: en.attendance, name: /Shop/, other: /Other branch/ },
] as const)('$locale attendance save response correlation', ({ locale, labels, name, other }) => {
  async function editRadius() {
    fireEvent.click(await screen.findByRole('button', { name }))
    const radius = await screen.findByLabelText(labels.radiusM)
    expect(radius).toHaveValue('100')
    fireEvent.input(radius, { target: { value: '125' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: labels.saveArea })) })
  }

  it.each([
    { description: 'missing version', body: { branchId: branch.id } },
    { description: 'an unchanged version for a changed area', body: { branchId: branch.id, version: 1 } },
    { description: 'wrong branch', body: { branchId: otherBranch.id, version: 2 } },
  ])('does not confirm a readable 200 with $description', async ({ body }) => {
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(reply({ branches: [branch] }))
      .mockResolvedValueOnce(reply(area))
      .mockResolvedValueOnce(reply(body))
      .mockResolvedValueOnce(reply({ branchId: branch.id, version: 2 }))
      .mockResolvedValueOnce(reply({ ...area, version: 2, radiusM: 125 }))
    global.fetch = fetchMock
    renderWithIntl(<AttendanceArea />, { locale })

    await editRadius()
    expect(screen.queryByText(labels.policySaved)).not.toBeInTheDocument()
    expect(screen.getByText(labels.policyUnconfirmed)).toBeVisible()
    expect(fetchMock).toHaveBeenCalledTimes(3)
    const [, initial] = fetchMock.mock.calls[2] as [string, RequestInit]
    expect(JSON.parse(String(initial.body))).toMatchObject({ branchId: branch.id, expectedVersion: 1, radiusM: 125 })

    fireEvent.click(screen.getByRole('button', { name: labels.retrySame }))
    expect(await screen.findByText(labels.policySaved)).toBeVisible()
    expect(await screen.findByLabelText(labels.radiusM)).toHaveValue('125')
    expect(fetchMock).toHaveBeenNthCalledWith(4, '/api/attendance/area', expect.objectContaining({
      method: 'PUT', body: initial.body, headers: initial.headers,
    }))
    expect(fetchMock).toHaveBeenNthCalledWith(5, `/api/attendance/area?branchId=${branch.id}`, expect.anything())
  })

  it('ignores a pending save reply after the old branch scope is retired', async () => {
    const old = deferredReply()
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(reply({ branches: [branch] }))
      .mockResolvedValueOnce(reply(area))
      .mockReturnValueOnce(old.response)
      .mockResolvedValueOnce(reply({ branches: [otherBranch] }))
      .mockResolvedValueOnce(reply({ ...area, branchId: otherBranch.id, radiusM: 200 }))
    global.fetch = fetchMock
    mockCompany.mockReturnValue({ tenantId: 'company-a', userId: 'manager-a' })
    mockScope.mockReturnValue({ scope: { mode: 'scoped', branchIds: [branch.id] }, loading: false })
    const view = renderWithIntl(<AttendanceSettingsPage />, { locale })

    await editRadius()
    expect(fetchMock).toHaveBeenCalledTimes(3)
    mockScope.mockReturnValue({ scope: null, loading: true })
    view.rerender(<AttendanceSettingsPage />)
    expect(screen.queryByLabelText(labels.radiusM)).toBeNull()
    mockScope.mockReturnValue({ scope: { mode: 'scoped', branchIds: [otherBranch.id] }, loading: false })
    view.rerender(<AttendanceSettingsPage />)
    fireEvent.click(await screen.findByRole('button', { name: other }))
    expect(await screen.findByLabelText(labels.radiusM)).toHaveValue('200')

    await act(async () => { old.release(reply({ branchId: branch.id, version: 2 })) })
    expect(screen.getByLabelText(labels.radiusM)).toHaveValue('200')
    expect(screen.queryByText(labels.policySaved)).toBeNull()
    expect(screen.queryByRole('button', { name: labels.retrySame })).toBeNull()
    expect(screen.queryByRole('button', { name })).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(5)
  })
})
