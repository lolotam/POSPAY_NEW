import { fireEvent, render, screen } from '@testing-library/react'
import BulkStockAdjustmentPage from '../page'

jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
jest.mock('next/link', () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
jest.mock('@/components/providers/CompanyContextProvider', () => ({ useCompany: () => ({ tenantSlug: 'test' }) }))
jest.mock('@/components/ui/toast', () => ({ toast: { error: jest.fn(), success: jest.fn() } }))
jest.mock('@/components/ui/async-creatable-select', () => ({
  AsyncCreatableSelect: ({ onChange }: { onChange: (value: string, option: { label: string }) => void }) =>
    <button onClick={() => onChange('item', { label: 'Item' })}>Select item</button>,
}))

test('removing an applied row clears the result for the old selection', async () => {
  const originalFetch = global.fetch
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true)
  global.fetch = jest.fn((url: string | URL | Request) => {
    if (String(url).startsWith('/api/warehouses')) return Promise.resolve({ json: async () => [{ id: 'a', name: 'A' }] })
    if (String(url) === '/api/stock-adjustments/bulk') return Promise.resolve({ ok: true, json: async () => ({ adjusted: 1, total: 1, errors: ['Old batch error'] }) })
    throw new Error('Unexpected request')
  }) as jest.Mock
  try {
    const { container } = render(<BulkStockAdjustmentPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'Select item' }))
    fireEvent.change(container.querySelector('input[type="number"]')!, { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: 'common.add' }))
    fireEvent.click(screen.getByRole('button', { name: 'stock.bulkAdjustment.apply' }))
    expect(await screen.findByText('Old batch error')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'stock.bulkAdjustment.removeItem' }))
    expect(screen.queryByText('Old batch error')).not.toBeInTheDocument()
  } finally {
    global.fetch = originalFetch
    confirm.mockRestore()
  }
})
