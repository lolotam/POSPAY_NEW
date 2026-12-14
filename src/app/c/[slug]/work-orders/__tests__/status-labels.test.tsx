import type { ReactNode } from 'react'
import { screen, within } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import WorkOrdersPage from '../page'

jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: jest.fn() }),
  useParams: () => ({ slug: 'acme' }),
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('@/hooks/useCurrency', () => ({ useCurrency: () => ({ currency: 'KWD' }) }))
jest.mock('@/components/import-export/ExportDialog', () => ({ ExportDialog: () => null }))
jest.mock('@/components/layout/ListPageLayout', () => ({
  ListPageLayout: ({ children, filterContent }: { children: ReactNode; filterContent: ReactNode }) => (
    <>{filterContent}{children}</>
  ),
}))

const statuses = ['confirmed', 'in_progress', 'completed', 'awaiting_parts', 'constructor'] as const

jest.mock('@/hooks', () => ({
  usePaginatedData: () => ({
    data: statuses.map((status, index) => ({
      id: status,
      status,
      orderNo: `WO-00${index + 1}`,
      total: '1.000',
      paymentStatus: status === 'awaiting_parts' ? 'awaiting_deposit' : null,
      createdAt: '2026-02-12T09:00:00.000Z',
    })),
    pagination: { total: 5, page: 1, pageSize: 20, totalPages: 1 },
    search: '',
  }),
}))

it.each([
  { locale: 'en', labels: ['Confirmed', 'In Progress', 'Completed'] },
  { locale: 'ar', labels: ['مؤكد', 'قيد التنفيذ', 'مكتمل'] },
] as const)('shows status labels in the $locale badges and filter, with a raw fallback', ({ locale, labels }) => {
  renderWithIntl(<WorkOrdersPage />, { locale })

  const filter = screen.getByRole('combobox')
  for (const [index, label] of labels.entries()) {
    const status = statuses[index]
    const row = screen.getByRole('row', { name: new RegExp(`WO-00${index + 1}`) })
    expect(within(row).getByText(label)).toBeVisible()
    expect(within(filter).getByRole('option', { name: label })).toHaveValue(status)
  }
  const unknownStatusRow = within(screen.getByRole('row', { name: /WO-004/ }))
  expect(unknownStatusRow.getByText('awaiting_parts')).toBeVisible()
  expect(unknownStatusRow.getByText('awaiting_deposit')).toBeVisible()
  expect(within(screen.getByRole('row', { name: /WO-005/ })).getByText('constructor')).toBeVisible()
})
