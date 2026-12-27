import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import SupportPage from '../support/page'

// Exercise the saved phone fallback independently of the host environment.
jest.mock('@/lib/config/contact', () => ({
  ...jest.requireActual('@/lib/config/contact'),
  CONTACT_PHONE: '',
}))

// Behavioral tests of the support screen: the FAQ search and expansion and the
// ticket form validation and reset. English captions are the `en` message
// values the test provider pins on purpose.

function installFetch(settings: unknown = {}) {
  const fetchMock = jest.fn<Promise<Response>, [RequestInfo | URL, RequestInit?]>(async (input) => {
    if (String(input) === '/api/public/settings') {
      return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => settings } as unknown as Response
    }
    return { ok: false, status: 404, headers: { get: () => 'application/json' }, json: async () => ({}) } as unknown as Response
  })
  global.fetch = fetchMock as unknown as typeof fetch
  return fetchMock
}

describe('Account support page', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    // The ticket submit waits on a timer before it reports success.
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
    global.fetch = originalFetch
  })

  function renderPage(settings: unknown = {}) {
    installFetch(settings)
    renderWithIntl(<SupportPage />)
  }

  it('narrows the FAQ list by search and shows the empty state', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
    renderPage()

    const search = await screen.findByRole('textbox', { name: 'Search FAQs...' })
    await user.type(search, 'billing')
    expect(screen.getByRole('button', { name: /How does billing work with multiple sites\?/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /How do I add a new site/ })).not.toBeInTheDocument()

    await user.type(search, 'zzz')
    expect(screen.getByText('No FAQs match your search.')).toBeInTheDocument()
  })

  it('expands a question to show its answer and collapses it again', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
    renderPage()

    const trigger = await screen.findByRole('button', { name: /How do I add a new site/ })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await user.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText(/Go to the Sites page and click/)).toBeInTheDocument()
    await user.click(trigger)
    expect(screen.queryByText(/Go to the Sites page and click/)).not.toBeInTheDocument()
  })

  it('shows the saved platform contact details with a dialler link', async () => {
    renderPage({
      contactInfo: {
        email: 'care@example.com',
        phone: '+965 5000 0000',
        businessHours: 'Sun-Thu 9 AM - 5 PM',
      },
    })

    // The dialler link carries the digits only; the reader keeps the spacing.
    const tel = await screen.findByRole('link', { name: '+965 5000 0000' })
    expect(tel).toHaveAttribute('href', 'tel:+96550000000')
    expect(screen.getByText('care@example.com')).toBeInTheDocument()
    expect(screen.getByText('Sun-Thu 9 AM - 5 PM')).toBeInTheDocument()
  })

  it('requires the ticket fields before submitting and resets them after success', async () => {
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
    renderPage()

    const submit = await screen.findByRole('button', { name: 'Submit Ticket' })
    // The required fields hold the form back: no submission yet.
    await user.click(submit)
    expect(screen.queryByText('Ticket Submitted!')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Subject')).toBeInTheDocument()

    await user.type(screen.getByLabelText('Subject'), 'Printer offline')
    await user.type(screen.getByLabelText('Message'), 'The receipt printer does not respond.')
    await user.click(screen.getByRole('button', { name: 'Submit Ticket' }))

    await act(async () => {
      jest.advanceTimersByTime(1600)
    })
    expect(screen.getByText('Ticket Submitted!')).toBeInTheDocument()

    // When the banner settles, the next ticket starts from an empty form.
    await act(async () => {
      jest.advanceTimersByTime(5200)
    })
    expect(screen.getByLabelText('Subject')).toHaveValue('')
    expect(screen.getByLabelText('Message')).toHaveValue('')
  })
})
