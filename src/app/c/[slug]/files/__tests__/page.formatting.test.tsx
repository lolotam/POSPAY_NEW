import type { ComponentProps, ReactNode } from 'react'
import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { useFormatting } from '@/hooks/useFormatting'
import FilesPage from '../page'

const mockFiles = Array.from({ length: 100 }, (_, index) => ({
  id: String(index),
  fileName: `file-${index}.pdf`,
  fileSize: 1536,
  fileType: 'application/pdf',
  createdAt: '2024-01-14T21:01:00Z',
}))

jest.mock('@/components/pospay/CompanyScopeGuard', () => ({
  CompanyScopeGuard: ({ children }: { children: ReactNode }) => children,
}))
jest.mock('@/components/providers/CompanyContextProvider', () => ({
  useCompany: () => ({ tenantSlug: 'acme' }),
  useCompanyOptional: () => ({ timezone: 'Asia/Kuwait' }),
}))
jest.mock('@/components/files/CollectionSidebar', () => ({ CollectionSidebar: () => null }))
jest.mock('@/components/ui/pagination', () => ({ Pagination: () => null }))
jest.mock('@/components/ui/context-menu', () => ({ ContextMenu: () => null }))
jest.mock('next/dynamic', () => () => () => null)
jest.mock('@/components/layout/ListPageLayout', () => ({
  ListPageLayout: ({ children }: { children: ReactNode }) => children,
}))
jest.mock('@/components/ui/button', () => ({
  Button: ({ children }: ComponentProps<'button'>) => <button type="button">{children}</button>,
}))
jest.mock('@/hooks', () => ({
  usePaginatedData: () => ({
    data: mockFiles,
    pagination: { total: 100, page: 1, pageSize: 100, totalPages: 1 },
    loading: false,
    search: '',
    refresh: jest.fn(),
  }),
}))
jest.mock('@/hooks/useFormatting', () => {
  const actual = jest.requireActual<typeof import('@/hooks/useFormatting')>('@/hooks/useFormatting')
  return { useFormatting: jest.fn(actual.useFormatting) }
})

it('formats a hundred cards with one formatting context', () => {
  jest.useFakeTimers({ now: new Date('2024-01-15T12:00:00Z') })
  localStorage.setItem('files-view-mode', 'grid')
  try {
    renderWithIntl(<FilesPage />, { locale: 'ar' })

    expect(screen.getByText('file-99.pdf')).toBeInTheDocument()
    expect(screen.getAllByText(/1\.5 KB/)).toHaveLength(100)
    expect(screen.getAllByText(/15 يناير 2024/)).toHaveLength(100)
    expect(useFormatting).toHaveBeenCalledTimes(1)
  } finally {
    localStorage.removeItem('files-view-mode')
    jest.useRealTimers()
  }
})
