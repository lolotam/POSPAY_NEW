import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import TemplatesPage from '@/app/c/[slug]/settings/notifications/templates/page'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import type { AppLocale } from '@/i18n/config'
import { renderWithIntl } from '@/test-utils/intl'
import ar from '../../../../messages/ar/notificationSettings.json'
import en from '../../../../messages/en/notificationSettings.json'
import commonEn from '../../../../messages/en/common.json'

jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'phase03-04' }),
  usePathname: () => '/c/phase03-04/settings/notifications/templates',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
}))
jest.mock('@/hooks', () => ({
  usePaginatedData: jest.requireActual('@/hooks/usePaginatedData').usePaginatedData,
}))
jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ isRealtime: false }),
}))

const company: CompanyContext = {
  tenantId: 'company-test-03',
  tenantSlug: 'phase03-04',
  tenantName: 'QA Salon',
  businessType: 'salon',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

const endpoint = '/api/notification-templates'
const listing = {
  id: '1fa61ad6-a6d4-4f84-a9ef-045c069c2ca8',
  name: 'QA two-channel template',
  channel: 'both',
  smsContent: 'Reminder {{appointment_datetime}}',
  emailSubject: 'Appointment reminder',
  isAutoTrigger: false,
  isActive: false,
  createdAt: '2027-01-01T09:00:00Z',
  updatedAt: '2027-01-01T09:00:00Z',
}
const emailBody = '<p>Reminder for {{customer_name}} at {{appointment_datetime}}.</p>'
const originalFetch = global.fetch
const originalCss = global.CSS

beforeAll(() => {
  global.CSS = { ...originalCss, supports: () => false } as typeof CSS
})
afterAll(() => { global.CSS = originalCss })

afterEach(() => { global.fetch = originalFetch })

function ok(data: unknown): Response {
  return { ok: true, status: 200, json: async () => data } as Response
}

function renderWithTemplates(
  locale: AppLocale,
  rows: Array<typeof listing>,
  readDetail: (id: string) => Promise<Response>,
) {
  const requests: Array<{ path: string; method: string }> = []
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    const method = init?.method ?? 'GET'
    requests.push({ path: url.pathname, method })
    if (method !== 'GET') throw new Error('Opening a saved template must be read-only')
    if (url.pathname === endpoint) {
      return ok({
        data: rows,
        pagination: { page: 1, pageSize: 50, total: rows.length, totalPages: 1 },
      })
    }
    const target = rows.find((row) => url.pathname === endpoint + '/' + row.id)
    if (target) return readDetail(target.id)
    throw new Error('Unexpected request to ' + url.pathname)
  }) as typeof fetch

  renderWithIntl(
    <CompanyContextProvider value={company}>
      <TemplatesPage />
    </CompanyContextProvider>,
    { locale },
  )
  return requests
}

it.each([{ locale: 'ar', labels: ar }, { locale: 'en', labels: en }] as const)(
  'opens the saved email body in the $locale editor from a paginated list row',
  async ({ locale, labels }) => {
    const requests = renderWithTemplates(locale, [listing], async () => ok({ ...listing, emailBody }))
    fireEvent.click(await screen.findByRole('button', { name: labels.templates.edit }))

    const body = await screen.findByRole('textbox', { name: labels.editor.emailBody })
    expect(body).toHaveValue(emailBody)
    const detailPath = endpoint + '/' + listing.id
    expect(requests.filter(({ path }) => path === detailPath)).toEqual([
      { path: detailPath, method: 'GET' },
    ])
    expect(requests.every(({ method }) => method === 'GET')).toBe(true)
  },
)

it('keeps the latest selected template when a late detail response arrives', async () => {
  const second = {
    ...listing,
    id: '3497dd96-6d9e-4794-baa5-844d21fc187b',
    name: 'QA second template',
  }
  const secondEmailBody = '<p>Saved body of the second template.</p>'
  let settleFirst!: (response: Response) => void
  const firstReply = new Promise<Response>((resolve) => { settleFirst = resolve })
  const readDetail = jest.fn(async (id: string) =>
    id === listing.id ? firstReply : ok({ ...second, emailBody: secondEmailBody }),
  )
  renderWithTemplates('en', [listing, second], readDetail)
  const [firstEdit, secondEdit] = await screen.findAllByRole('button', { name: en.templates.edit })

  fireEvent.click(firstEdit)
  await waitFor(() => expect(readDetail).toHaveBeenCalledWith(listing.id))
  fireEvent.click(secondEdit)
  const body = await screen.findByRole('textbox', { name: en.editor.emailBody })
  expect(body).toHaveValue(secondEmailBody)

  await act(async () => { settleFirst(ok({ ...listing, emailBody })) })
  expect(screen.getByRole('textbox', { name: en.editor.emailBody })).toHaveValue(secondEmailBody)
})

it('keeps the editor unavailable after a failed detail read and recovers on retry', async () => {
  const readDetail = jest.fn<Promise<Response>, [string]>()
    .mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) } as Response)
    .mockResolvedValueOnce(ok({ ...listing, emailBody }))
  renderWithTemplates('en', [listing], readDetail)

  fireEvent.click(await screen.findByRole('button', { name: en.templates.edit }))
  expect(await screen.findByRole('alert')).toBeVisible()
  expect(screen.queryByRole('textbox', { name: en.editor.emailBody })).not.toBeInTheDocument()

  const retry = screen.queryByRole('button', { name: commonEn.errorCaptureProvider.retry })
    ?? screen.getByRole('button', { name: en.templates.edit })
  fireEvent.click(retry)
  expect(await screen.findByRole('textbox', { name: en.editor.emailBody })).toHaveValue(emailBody)
  expect(readDetail.mock.calls).toEqual([[listing.id], [listing.id]])
})
