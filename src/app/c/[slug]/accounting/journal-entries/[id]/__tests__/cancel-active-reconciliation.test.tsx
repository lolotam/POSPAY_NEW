import { fireEvent, screen, waitFor } from '@testing-library/react'
import { useEffect } from 'react'
import { renderWithIntl } from '@/test-utils/intl'
import { toast } from '@/components/ui/toast'
import ar from '../../../../../../../../messages/ar/accountingDocs.json'
import en from '../../../../../../../../messages/en/accountingDocs.json'
import JournalEntryDetailPage from '../page'

jest.mock('next/navigation', () => ({
  useParams: () => ({ id: 'test-journal', slug: 'test-shop' }),
  useRouter: () => ({ push: jest.fn() }),
}))
jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompany: () => ({ tenantSlug: 'test-shop' }),
}))
jest.mock('@/components/pospay/CompanyScopeGuard', () => ({
  CompanyScopeGuard: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))
jest.mock('@/hooks/useMoneyLocale', () => ({ useMoneyLocale: () => 'en-KW' }))
jest.mock('@/hooks', () => ({
  useRealtimeData: (load: () => Promise<void>) => {
    useEffect(() => { void load() }, [load])
  },
  useDateFormat: () => ({ fDate: String, fDateTime: String }),
  useCurrency: () => ({ currency: 'KWD' }),
}))
jest.mock('@/components/ui/toast', () => ({ toast: { error: jest.fn(), success: jest.fn() } }))
jest.mock('@/components/ui/loading-spinner', () => ({ PageLoading: () => null }))
jest.mock('@/components/ui/document-comments', () => ({ DocumentCommentsAndActivity: () => null }))
jest.mock('@/components/ui/detail-page-actions', () => ({
  DetailPageActions: ({ actions }: { actions: Array<{ key: string; label: string; onClick: () => void }> }) =>
    actions.map(({ key, label, onClick }) => <button key={key} onClick={onClick}>{label}</button>),
}))
jest.mock('@/components/modals', () => ({
  CancellationReasonModal: ({ isOpen, onConfirm, processing }: {
    isOpen: boolean; onConfirm: (reason: string) => void; processing: boolean
  }) => isOpen ? (
    <button disabled={processing} onClick={() => onConfirm('Test cancellation')}>Confirm cancellation action</button>
  ) : null,
}))

const entry = {
  id: 'test-journal', entryNumber: 'JE-TEST', status: 'submitted', entryType: 'journal',
  postingDate: '2026-12-16', totalDebit: '10.000', totalCredit: '10.000', items: [],
}
const backendError = 'Server fallback that should not replace the local refusal.'
const originalFetch = global.fetch

afterEach(() => {
  global.fetch = originalFetch
  jest.clearAllMocks()
})

it.each([{ locale: 'ar', messages: ar }, { locale: 'en', messages: en }] as const)(
  'uses the $locale journal-specific translation when cancellation is refused for active allocations',
  async ({ locale, messages }) => {
    const fetchMock = jest.fn(async (_url: string, init?: RequestInit) => init?.method === 'POST'
      ? { ok: false, status: 409, json: async () => ({ code: 'JOURNAL_HAS_ACCOUNTING_ALLOCATIONS', error: backendError }) }
      : { ok: true, status: 200, json: async () => entry })
    global.fetch = fetchMock as unknown as typeof fetch

    renderWithIntl(<JournalEntryDetailPage />, { locale })
    fireEvent.click(await screen.findByRole('button', { name: messages.common.cancel }))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm cancellation action' }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    const expected = (messages.journalEntryDetail as Record<string, string>).hasAccountingAllocations
    expect({
      message: expected,
      toast: jest.mocked(toast.error).mock.calls[0]?.[0],
    }).toEqual({
      message: expect.stringMatching(locale === 'ar' ? /تخصيصات محاسبية نشطة/ : /active accounting allocations/i),
      toast: expected,
    })
    expect(expected).not.toBe(messages.journalEntryDetail.cancelFailed)
    expect(toast.success).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenLastCalledWith('/api/accounting/journal-entries/test-journal/cancel', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cancellationReason: 'Test cancellation' }),
    })
    expect(screen.getByRole('button', { name: 'Confirm cancellation action' })).toBeEnabled()
  },
)
