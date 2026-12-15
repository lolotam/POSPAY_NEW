import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AIInsightsWidget } from '@/components/dashboard/AIInsightsWidget'
import { IntlTestProvider, renderWithIntl as render } from '@/test-utils/intl'
import { render as renderPlain } from '@testing-library/react'

const ENABLED_INSIGHTS_RESPONSE = {
  enabled: true,
  insights: [
    {
      title: 'Revenue Up 18%',
      description: 'Weekly sales are trending higher than last week.',
      type: 'trend' as const,
      trend: 'up' as const,
    },
    {
      title: 'Low Stock Alert',
      description: '3 items are below reorder point.',
      type: 'alert' as const,
      trend: 'down' as const,
    },
    {
      title: 'Bundle Opportunity',
      description: 'Customers frequently buy filters with motor oil.',
      type: 'opportunity' as const,
      trend: 'stable' as const,
    },
    {
      title: 'Peak Hours',
      description: 'Most orders arrive between 4 PM and 7 PM.',
      type: 'info' as const,
    },
  ],
  generatedAt: '2026-12-05T10:30:00Z',
}

describe('AIInsightsWidget', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = jest.fn()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('shows loading state on mount, fetches /api/ai/insights, and renders insights with timestamp', async () => {
    let resolveFetch!: (value: Response) => void
    ;(global.fetch as jest.Mock).mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve
        }),
    )

    render(<AIInsightsWidget />)

    expect(screen.getByRole('heading', { level: 3, name: 'AI Insights' })).toBeInTheDocument()
    expect(screen.getByText('Analyzing your business data...')).toBeInTheDocument()
    expect(global.fetch).toHaveBeenCalledTimes(1)
    expect(global.fetch).toHaveBeenCalledWith('/api/ai/insights')

    resolveFetch({
      ok: true,
      status: 200,
      json: async () => ENABLED_INSIGHTS_RESPONSE,
    } as Response)

    expect(await screen.findByText('Revenue Up 18%')).toBeInTheDocument()
    expect(screen.queryByText('Analyzing your business data...')).not.toBeInTheDocument()
    expect(screen.getByText('AI')).toBeInTheDocument()
    expect(screen.getByText('Weekly sales are trending higher than last week.')).toBeInTheDocument()
    expect(screen.getByText('Low Stock Alert')).toBeInTheDocument()
    expect(screen.getByText('3 items are below reorder point.')).toBeInTheDocument()
    expect(screen.getByText('Bundle Opportunity')).toBeInTheDocument()
    expect(screen.getByText('Customers frequently buy filters with motor oil.')).toBeInTheDocument()
    expect(screen.getByText('Peak Hours')).toBeInTheDocument()
    expect(screen.getByText('Most orders arrive between 4 PM and 7 PM.')).toBeInTheDocument()
    expect(
      screen.getByText('Updated 1:30:00 PM'),
    ).toBeInTheDocument()
    expect(screen.getByText('Powered by AI')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Refresh insights' })).toBeEnabled()
  })

  it('renders Arabic widget text and the refresh control', async () => {
    ;(global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: true,
      json: async () => ENABLED_INSIGHTS_RESPONSE,
    } as Response)

    render(<AIInsightsWidget />, { locale: 'ar' })

    expect(screen.getByRole('heading', { name: 'تحليلات الذكاء الاصطناعي' })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'تحديث التحليلات' })).toBeEnabled()
    expect(screen.getByText('مدعوم بالذكاء الاصطناعي')).toBeInTheDocument()
  })

  it('renders the unconfigured state of a disabled answer, never the sentence of the server', async () => {
    ;(global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        enabled: false,
        insights: [],
        message: 'Configure AI provider in settings to unlock insights.',
      }),
    } as Response)

    const { unmount } = render(<AIInsightsWidget />)

    expect(await screen.findByText('AI features are not configured.')).toBeInTheDocument()
    expect(
      screen.queryByText('Configure AI provider in settings to unlock insights.'),
    ).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 3, name: 'AI Insights' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Refresh insights' })).not.toBeInTheDocument()
    unmount()
    ;(global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        enabled: false,
        insights: [],
      }),
    } as Response)

    render(<AIInsightsWidget />)

    expect(await screen.findByText('AI features are not configured.')).toBeInTheDocument()
  })

  it('renders empty state when AI is enabled but insights array is empty', async () => {
    ;(global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        enabled: true,
        insights: [],
      }),
    } as Response)

    render(<AIInsightsWidget />)

    expect(
      await screen.findByText('Not enough data yet for insights. Keep using the system!'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Refresh insights' })).toBeEnabled()
    expect(screen.queryByText('Powered by AI')).not.toBeInTheDocument()
  })

  it('handles non-OK API responses and network errors on initial load gracefully', async () => {
    ;(global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({ error: 'Internal Server Error' }),
    } as Response)

    const { unmount } = render(<AIInsightsWidget />)

    expect(await screen.findByText('AI features are not configured.')).toBeInTheDocument()
    expect(screen.queryByText('Analyzing your business data...')).not.toBeInTheDocument()
    unmount()
    ;(global.fetch as jest.Mock).mockRejectedValueOnce(new Error('Network down'))

    render(<AIInsightsWidget />)

    expect(await screen.findByText('AI features are not configured.')).toBeInTheDocument()
    expect(screen.queryByText('Analyzing your business data...')).not.toBeInTheDocument()
  })

  it('refreshes insights on button click, disables while in flight, and keeps prior insights on refresh failure', async () => {
    const user = userEvent.setup({ delay: null })
    let resolveRefresh!: (value: Response) => void

    ;(global.fetch as jest.Mock)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          enabled: true,
          insights: [
            {
              title: 'Initial Insight',
              description: 'First pass summary.',
              type: 'info',
            },
          ],
        }),
      } as Response)
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveRefresh = resolve
          }),
      )
      .mockRejectedValueOnce(new Error('Refresh failed'))

    render(<AIInsightsWidget />)

    expect(await screen.findByText('Initial Insight')).toBeInTheDocument()
    const refreshBtn = screen.getByRole('button', { name: 'Refresh insights' })
    expect(refreshBtn).toBeEnabled()

    await user.click(refreshBtn)

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledTimes(2)
    })
    expect(global.fetch).toHaveBeenNthCalledWith(2, '/api/ai/insights')
    expect(refreshBtn).toBeDisabled()

    resolveRefresh({
      ok: true,
      status: 200,
      json: async () => ({
        enabled: true,
        insights: [
          {
            title: 'Refreshed Insight',
            description: 'Updated sales guidance.',
            type: 'opportunity',
            trend: 'up',
          },
        ],
      }),
    } as Response)

    expect(await screen.findByText('Refreshed Insight')).toBeInTheDocument()
    expect(screen.queryByText('Initial Insight')).not.toBeInTheDocument()
    expect(refreshBtn).toBeEnabled()

    // Failing a subsequent refresh preserves already-loaded insights and re-enables the button
    await user.click(refreshBtn)

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledTimes(3)
      expect(refreshBtn).toBeEnabled()
    })
    expect(screen.getByText('Refreshed Insight')).toBeInTheDocument()
  })

  it('reads the disabled state from the code of the answer, not from its English sentence (2.7-gap item 3)', async () => {
    ;(global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ enabled: false, code: 'AI_DISABLED', message: 'Any server wording' }),
    } as Response)

    render(<AIInsightsWidget />, { locale: 'ar' })

    expect(
      await screen.findByText('ميزات الذكاء الاصطناعي غير مفعّلة لهذه الشركة. يمكن للمسؤول تفعيلها من الإعدادات.'),
    ).toBeInTheDocument()
    expect(screen.queryByText('Any server wording')).not.toBeInTheDocument()
  })

  it('reads the disabled state of a server that does not know the code yet (2.7-gap review round 1)', async () => {
    ;(global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        enabled: false,
        insights: [],
        message: 'AI features are not enabled for this company. An admin can enable AI in Settings.',
      }),
    } as Response)

    render(<AIInsightsWidget />, { locale: 'ar' })

    expect(
      await screen.findByText('ميزات الذكاء الاصطناعي غير مفعّلة لهذه الشركة. يمكن للمسؤول تفعيلها من الإعدادات.'),
    ).toBeInTheDocument()
  })

  it('never shows an English server sentence on the Arabic screen (2.7-gap item 3)', async () => {
    ;(global.fetch as jest.Mock).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ enabled: false, message: 'AI provider key is missing' }),
    } as Response)

    render(<AIInsightsWidget />, { locale: 'ar' })

    expect(await screen.findByText('لم تُضبط ميزات الذكاء الاصطناعي.')).toBeInTheDocument()
    expect(screen.queryByText('AI provider key is missing')).not.toBeInTheDocument()
  })

  it('lets each AI sentence take its own direction, so its punctuation stays in place', async () => {
    ;(global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ENABLED_INSIGHTS_RESPONSE })
    render(<AIInsightsWidget />, { locale: 'ar' })
    expect(await screen.findByText('Revenue Up 18%')).toHaveAttribute('dir', 'auto')
    expect(screen.getByText('Weekly sales are trending higher than last week.')).toHaveAttribute('dir', 'auto')
  })

  it('reads the insights again when the language of the screen changes', async () => {
    ;(global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ENABLED_INSIGHTS_RESPONSE })
    const view = renderPlain(<IntlTestProvider locale="ar"><AIInsightsWidget /></IntlTestProvider>)
    await screen.findByText('Revenue Up 18%')
    expect(global.fetch).toHaveBeenCalledTimes(1)
    view.rerender(<IntlTestProvider locale="en"><AIInsightsWidget /></IntlTestProvider>)
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2))
  })

  it('keeps the answer of the new language when the answer of the old one arrives later', async () => {
    const answers: Array<(value: unknown) => void> = []
    ;(global.fetch as jest.Mock).mockImplementation(() => new Promise(resolve => answers.push(resolve)))
    const reply = (title: string) => ({ ok: true, json: async () => ({ ...ENABLED_INSIGHTS_RESPONSE, insights: [{ title, description: 'about ' + title, type: 'info' }] }) })
    const view = renderPlain(<IntlTestProvider locale="ar"><AIInsightsWidget /></IntlTestProvider>)
    view.rerender(<IntlTestProvider locale="en"><AIInsightsWidget /></IntlTestProvider>)
    await waitFor(() => expect(answers).toHaveLength(2))
    await act(async () => { answers[1](reply('English answer')) })
    await screen.findByText('English answer')
    await act(async () => { answers[0](reply('جواب عربي')) })
    expect(screen.getByText('English answer')).toBeInTheDocument()
    expect(screen.queryByText('جواب عربي')).not.toBeInTheDocument()
  })
})
