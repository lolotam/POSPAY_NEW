import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import StaffFile from '../StaffFile'

jest.mock('@/components/ui/toast', () => ({ toast: { success: jest.fn() } }))

const originalFetch = global.fetch
const response = (data: object, status = 200) => ({ ok: status < 400, status, json: async () => data } as Response)
const alpha = { userId: 'renew-a', fullName: 'Synthetic renewal employee', isActive: true }
const beta = { userId: 'renew-b', fullName: 'Synthetic control employee', isActive: true }
const base = '/api/hr/staff-documents'

beforeEach(() => {
  jest.replaceProperty(globalThis, 'CSS', { ...globalThis.CSS, supports: () => false })
})
afterEach(() => {
  global.fetch = originalFetch
  jest.restoreAllMocks()
})

it('S043 keeps a late failed replacement attached to the original employee and reads their original revision on return', async () => {
  const failedRenewal = Promise.withResolvers<Response>()
  const original = { id: 'phase06-original-a', expiresOn: '2027-07-14', uploadedAt: '2026-12-01T10:00:00Z', fileSize: 1, mimeType: 'application/pdf' }
  const forms: FormData[] = []
  const read = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input)
    if (path === `${base}/${alpha.userId}/upload` && init?.method === 'POST' && init.body instanceof FormData) {
      forms.push(init.body)
      return failedRenewal.promise
    }
    if (path.startsWith(`${base}?`)) return response({ data: [alpha, beta], pagination: { page: 1, total: 2, totalPages: 1, pageSize: 25 } })
    if (path === `${base}/${alpha.userId}`) return response({ staff: alpha, timeZone: 'Asia/Kuwait', asOfDate: '2026-12-30',
      documents: [{ documentType: 'residence_permit', status: 'valid', document: original }] })
    if (path === `${base}/${beta.userId}`) return response({ staff: beta, timeZone: 'Asia/Kuwait', asOfDate: '2026-12-30', documents: [] })
    throw new Error('Unexpected fixture request')
  })
  global.fetch = read
  renderWithIntl(<StaffFile />)
  const a = await screen.findByRole('button', { name: /Synthetic renewal employee/ })
  fireEvent.click(a)
  const alphaFile = await screen.findByRole('region', { name: alpha.fullName })
  expect(within(alphaFile).getByText(original.expiresOn)).toBeInTheDocument()
  fireEvent.change(within(alphaFile).getByLabelText('Choose a file'), { target: {
    files: [new File(['synthetic fixture bytes'], 'phase06-fixture.pdf', { type: 'application/pdf' })],
  } })
  fireEvent.click(within(alphaFile).getByRole('button', { name: 'Replace the document' }))
  const confirm = await screen.findByRole('dialog')
  fireEvent.click(within(confirm).getByRole('button', { name: 'Confirm' }))
  await waitFor(() => expect(forms).toHaveLength(1))
  expect(forms[0].get('expectedDocumentId')).toBe(original.id)
  expect(forms[0].get('confirmReplacement')).toBe('true')

  fireEvent.click(screen.getByRole('button', { name: /Synthetic control employee/ }))
  const betaFile = await screen.findByRole('region', { name: beta.fullName })
  await act(async () => { failedRenewal.resolve(response({ code: 'INTERNAL_ERROR' }, 500)); await failedRenewal.promise })
  expect(betaFile).toBeInTheDocument()
  expect(within(betaFile).queryByText(original.expiresOn)).not.toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(read.mock.calls.filter(([url]) => url === `${base}/${alpha.userId}`)).toHaveLength(1)

  fireEvent.click(a)
  const restored = await screen.findByRole('region', { name: alpha.fullName })
  expect(within(restored).getByText(original.expiresOn)).toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(forms).toHaveLength(1)
})
