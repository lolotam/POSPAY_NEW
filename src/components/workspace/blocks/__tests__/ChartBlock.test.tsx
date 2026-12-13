import { act, render, screen } from '@testing-library/react'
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
