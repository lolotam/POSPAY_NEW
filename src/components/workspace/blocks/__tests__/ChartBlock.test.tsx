import { act, fireEvent, render, screen } from '@testing-library/react'
import { ChartBlock } from '../ChartBlock'
import type { ChartBlock as ChartBlockType } from '@/lib/workspace/types'

let mockLocale = 'en'
jest.mock('next-intl', () => ({
  useLocale: () => mockLocale,
  useTranslations: () => (key: string) => key,
}))
jest.mock('../../charts/BarChart', () => ({
  __esModule: true,
  default: ({ labels }: { labels: string[] }) => <div>{labels.join(', ')}</div>,
}))

it.each(['pie', 'doughnut'] as const)('shows all three KWD decimals in the %s chart', async (chartType) => {
  const originalFetch = global.fetch
  global.fetch = jest.fn(async () => ({
    ok: true,
    json: async () => ({
      labels: ['Cash'],
      datasets: [{ label: 'Sales', data: [0.04] }],
    }),
  }) as Response)
  try {
    render(<ChartBlock block={{
      id: 'sales',
      type: 'chart',
      data: { chartKey: 'sales_by_payment_method', chartType, title: 'Sales' },
    }} />)

    const legendLabel = await screen.findByText('Cash')
    if (chartType === 'pie') fireEvent.mouseEnter(legendLabel.parentElement!)
    expect(screen.getByText(chartType === 'pie' ? /\(0\.040\)/ : '0.040')).toBeInTheDocument()
  } finally {
    global.fetch = originalFetch
  }
})

it('ignores an English response that arrives after the Arabic response', async () => {
  const originalFetch = global.fetch
  const pending: Array<(response: Response) => void> = []
  global.fetch = jest.fn(() => new Promise<Response>((resolve) => pending.push(resolve)))
  try {
    const block: ChartBlockType = {
      id: 'sales',
      type: 'chart',
      data: { chartKey: 'sales_last_7_days', chartType: 'bar', title: 'Sales' },
    }
    const { rerender } = render(<ChartBlock block={block} />)
    mockLocale = 'ar'
    rerender(<ChartBlock block={block} />)

    const response = (label: string) => ({
      ok: true,
      json: async () => ({ labels: [label], datasets: [{ label, data: [1] }] }),
    }) as Response

    expect(pending).toHaveLength(2)
    await act(async () => pending[1](response('المبيعات')))
    expect(screen.getByText('المبيعات')).toBeInTheDocument()
    await act(async () => pending[0](response('English sales')))
    expect(screen.getByText('المبيعات')).toBeInTheDocument()
    expect(screen.queryByText('English sales')).toBeNull()
  } finally {
    global.fetch = originalFetch
    mockLocale = 'en'
  }
})
