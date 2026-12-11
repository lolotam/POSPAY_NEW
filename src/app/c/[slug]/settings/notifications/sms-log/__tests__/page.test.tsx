/**
 * The log of the text messages.
 *
 * The record of a send keeps what it kept, but the dialog of the details
 * shows the sentence of the public outcome: the answer of a provider never
 * becomes a display path for its diagnostics.
 */
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'

jest.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'test-shop' }),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { role: 'owner' } }, status: 'authenticated' }),
}))

jest.mock('@/components/ui/modal', () => ({
  Modal: ({ isOpen, children }: { isOpen: boolean; children: React.ReactNode }) =>
    isOpen ? <div data-testid="modal">{children}</div> : null,
}))

jest.mock('@/components/layout/ListPageLayout', () => ({
  ListPageLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))

jest.mock('@/hooks/useMyScope', () => ({
  useMyScope: () => ({ scope: { mode: 'company' }, loading: false, error: null }),
}))

import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import SmsLogPage from '../page'

const COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

const FAILED_LOG = {
  id: 'log-1',
  status: 'failed',
  recipientContact: '+96550000001',
  recipientName: 'Ali',
  content: 'Hello',
  segments: 1,
  providerMessageId: null,
  errorMessage: 'resend_api_error: the provider said no (internal marker)',
  sentAt: '2026-01-01T00:00:00.000Z',
  createdAt: '2026-01-01T00:00:00.000Z',
  sentBy: null,
  senderName: null,
}

describe('the log of the text messages', () => {
  beforeEach(() => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        data: [FAILED_LOG],
        pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
      }),
    })) as unknown as typeof global.fetch
  })

  it('shows the sentence of the public outcome in the details, never the answer of the provider', async () => {
    const user = userEvent.setup()
    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <SmsLogPage />
      </CompanyContextProvider>,
    )

    const row = await screen.findByRole('row', { name: /Ali/ })
    await user.click(row)

    await waitFor(() =>
      expect(screen.getByText('The message could not be sent.')).toBeInTheDocument(),
    )
    expect(screen.queryByText(/internal marker/)).toBeNull()
  })
})
