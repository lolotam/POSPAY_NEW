import { act, fireEvent, screen, within } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import StaffFile from '../StaffFile'

jest.mock('@/components/ui/toast', () => ({ toast: { success: jest.fn() } }))

const a = { userId: 'download-a', fullName: 'Synthetic Download A', isActive: true }
const b = { userId: 'download-b', fullName: 'Synthetic Download B', isActive: true }
const base = '/api/hr/staff-documents'
const response = (body: object, status = 200) => ({ ok: status < 400, status, json: async () => body } as Response)

it('lets the new employee download while an old download is pending and keeps the new request locked', async () => {
  const originalFetch = global.fetch
  const oldRequest = Promise.withResolvers<Response>()
  const newRequest = Promise.withResolvers<Response>()
  global.fetch = jest.fn(async (input: RequestInfo | URL) => {
    const path = String(input)
    if (path.startsWith(`${base}?`)) return response({ data: [a, b] })
    if (path === `${base}/${a.userId}` || path === `${base}/${b.userId}`) {
      const staff = path.endsWith(a.userId) ? a : b
      return response({ staff, asOfDate: '2026-12-30', timeZone: 'Asia/Kuwait', documents: [{
        documentType: 'residence_permit', status: 'valid', document: {
          id: `doc-${staff.userId}`, expiresOn: '2027-07-14', uploadedAt: '2026-12-01T10:00:00Z', fileSize: 1, mimeType: 'application/pdf',
        },
      }] })
    }
    if (path === `${base}/${a.userId}/doc-${a.userId}/download`) return oldRequest.promise
    if (path === `${base}/${b.userId}/doc-${b.userId}/download`) return newRequest.promise
    throw new Error(`Unexpected request: ${path}`)
  }) as jest.Mock
  try {
    renderWithIntl(<StaffFile />)
    fireEvent.click(await screen.findByRole('button', { name: /Synthetic Download A/ }))
    const aRegion = await screen.findByRole('region', { name: a.fullName })
    fireEvent.click(within(aRegion).getByRole('button', { name: 'Download the document' }))
    fireEvent.click(screen.getByRole('button', { name: /Synthetic Download B/ }))
    const bRegion = await screen.findByRole('region', { name: b.fullName })
    const downloadB = within(bRegion).getByRole('button', { name: 'Download the document' })
    expect(downloadB).toBeEnabled()
    fireEvent.click(downloadB)
    expect(downloadB).toBeDisabled()
    await act(async () => { oldRequest.resolve(response({ code: 'INTERNAL_ERROR' }, 500)); await oldRequest.promise })
    expect(downloadB).toBeDisabled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await act(async () => { newRequest.resolve(response({ code: 'INTERNAL_ERROR' }, 500)); await newRequest.promise })
    expect(downloadB).toBeEnabled()
    expect(screen.getByRole('alert')).toBeInTheDocument()
  } finally {
    global.fetch = originalFetch
  }
})
