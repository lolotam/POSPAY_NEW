import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import BulkStockAdjustmentPage from '../page'

jest.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }))
jest.mock('next/link', () => ({ __esModule: true, default: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
jest.mock('@/components/providers/CompanyContextProvider', () => ({ useCompany: () => ({ tenantSlug: 'test' }) }))
jest.mock('@/components/ui/toast', () => ({ toast: { error: jest.fn(), success: jest.fn() } }))
jest.mock('@/components/ui/async-creatable-select', () => ({
  AsyncCreatableSelect: ({ onChange }: { onChange: (value: string, option: { label: string }) => void }) =>
    <button onClick={() => onChange('item', { label: 'Item' })}>Select item</button>,
}))

test('a late preview from the previous warehouse never appears after switching', async () => {
  let resolvePreview!: (value: unknown) => void
  global.fetch = jest.fn((url: string | URL | Request) => {
    if (String(url).startsWith('/api/warehouses')) return Promise.resolve({ json: async () => [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] })
    if (String(url).includes('/preview')) return new Promise(resolve => { resolvePreview = resolve })
    throw new Error('Unexpected request')
  }) as jest.Mock
  const { container } = render(<BulkStockAdjustmentPage />)
  const select = await screen.findByRole('combobox')
  await screen.findByRole('option', { name: 'A' })
  fireEvent.change(select, { target: { value: 'a' } })
  fireEvent.click(screen.getByRole('button', { name: 'Select item' }))
  fireEvent.change(container.querySelector('input[type="number"]')!, { target: { value: '5' } })
  fireEvent.click(screen.getByRole('button', { name: 'common.add' }))
  fireEvent.click(screen.getByRole('button', { name: 'stock.bulkAdjustment.preview' }))
  fireEvent.change(select, { target: { value: 'b' } })
  await act(async () => resolvePreview({ ok: true, json: async () => [{ itemId: 'item', name: 'Old warehouse preview', currentQuantity: 9 }] }))
  await waitFor(() => expect(screen.queryByText('Old warehouse preview')).not.toBeInTheDocument())
})

test('the warehouse and rows stay fixed while an adjustment is being applied', async () => {
  let finish!: (value: unknown) => void
  const originalFetch = global.fetch
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true)
  global.fetch = jest.fn((url: string | URL | Request) => {
    if (String(url).startsWith('/api/warehouses')) return Promise.resolve({ json: async () => [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] })
    if (String(url) === '/api/stock-adjustments/bulk') return new Promise(resolve => { finish = resolve })
    throw new Error('Unexpected request')
  }) as jest.Mock
  try {
    const { container } = render(<BulkStockAdjustmentPage />)
    const select = await screen.findByRole('combobox')
    await screen.findByRole('option', { name: 'A' })
    fireEvent.change(select, { target: { value: 'a' } })
    fireEvent.click(screen.getByRole('button', { name: 'Select item' }))
    fireEvent.change(container.querySelector('input[type="number"]')!, { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: 'common.add' }))
    fireEvent.click(screen.getByRole('button', { name: 'stock.bulkAdjustment.apply' }))
    expect(select).toBeDisabled()
    expect(screen.getByRole('button', { name: 'stock.bulkAdjustment.removeItem' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'stock.bulkAdjustment.preview' })).toBeDisabled()
    const apply = screen.getByRole('button', { name: 'stock.bulkAdjustment.apply' })
    expect(apply).toBeDisabled()
    fireEvent.click(apply)
    expect(jest.mocked(fetch).mock.calls.filter(([url]) => String(url) === '/api/stock-adjustments/bulk')).toHaveLength(1)
    await act(async () => finish({ ok: true, json: async () => ({ adjusted: 1, total: 1, errors: [] }) }))
    expect(select).toBeEnabled()
  } finally {
    global.fetch = originalFetch
    confirm.mockRestore()
  }
})

test('a preview started before applying cannot reappear during the stock adjustment', async () => {
  let finishPreview!: (value: unknown) => void
  let finishApply!: (value: unknown) => void
  const originalFetch = global.fetch
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true)
  global.fetch = jest.fn((url: string | URL | Request) => {
    if (String(url).startsWith('/api/warehouses')) return Promise.resolve({ json: async () => [{ id: 'a', name: 'A' }] })
    if (String(url).endsWith('/preview')) return new Promise(resolve => { finishPreview = resolve })
    if (String(url) === '/api/stock-adjustments/bulk') return new Promise(resolve => { finishApply = resolve })
    throw new Error('Unexpected request')
  }) as jest.Mock
  try {
    const { container } = render(<BulkStockAdjustmentPage />)
    await screen.findByRole('button', { name: 'Select item' })
    fireEvent.click(screen.getByRole('button', { name: 'Select item' }))
    fireEvent.change(container.querySelector('input[type="number"]')!, { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: 'common.add' }))
    fireEvent.click(screen.getByRole('button', { name: 'stock.bulkAdjustment.preview' }))
    fireEvent.click(screen.getByRole('button', { name: 'stock.bulkAdjustment.apply' }))
    await act(async () => finishPreview({ ok: true, json: async () => [{ itemId: 'item', name: 'Stale preview', currentQuantity: 9 }] }))
    expect(screen.queryByText('Stale preview')).not.toBeInTheDocument()
    await act(async () => finishApply({ ok: true, json: async () => ({ adjusted: 1, total: 1, errors: [] }) }))
  } finally {
    global.fetch = originalFetch
    confirm.mockRestore()
  }
})

test('a lost adjustment response remains unconfirmed and prevents another apply', async () => {
  const originalFetch = global.fetch
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true)
  global.fetch = jest.fn((url: string | URL | Request) => {
    if (String(url).startsWith('/api/warehouses')) return Promise.resolve({ json: async () => [{ id: 'a', name: 'A' }] })
    if (String(url) === '/api/stock-adjustments/bulk') return Promise.reject(new TypeError('Network unavailable'))
    throw new Error('Unexpected request')
  }) as jest.Mock
  try {
    const { container } = render(<BulkStockAdjustmentPage />)
    await screen.findByRole('button', { name: 'Select item' })
    fireEvent.click(screen.getByRole('button', { name: 'Select item' }))
    fireEvent.change(container.querySelector('input[type="number"]')!, { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: 'common.add' }))
    fireEvent.click(screen.getByRole('button', { name: 'stock.bulkAdjustment.apply' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('stock.bulkAdjustment.applyUnconfirmed')
    expect(screen.getByRole('button', { name: 'stock.bulkAdjustment.apply' })).toBeDisabled()
    expect(jest.mocked(fetch).mock.calls.filter(([url]) => String(url) === '/api/stock-adjustments/bulk')).toHaveLength(1)
  } finally {
    global.fetch = originalFetch
    confirm.mockRestore()
  }
})

test.each([
  { label: 'server failure', result: { ok: false, status: 503 } },
  { label: 'timeout', result: { ok: false, status: 408 } },
  { label: 'unreadable success', result: { ok: true, json: async () => { throw new Error('Invalid JSON') } } },
  { label: 'invalid acknowledgement', result: { ok: true, json: async () => ({ adjusted: 1, total: 1, errors: null }) } },
])('an $label response does not confirm an adjustment', async ({ result }) => {
  const originalFetch = global.fetch
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true)
  global.fetch = jest.fn((url: string | URL | Request) => {
    if (String(url).startsWith('/api/warehouses')) return Promise.resolve({ json: async () => [{ id: 'a', name: 'A' }] })
    if (String(url) === '/api/stock-adjustments/bulk') return Promise.resolve(result)
    throw new Error('Unexpected request')
  }) as jest.Mock
  try {
    const { container } = render(<BulkStockAdjustmentPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'Select item' }))
    fireEvent.change(container.querySelector('input[type="number"]')!, { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: 'common.add' }))
    fireEvent.click(screen.getByRole('button', { name: 'stock.bulkAdjustment.apply' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('stock.bulkAdjustment.applyUnconfirmed')
    expect(screen.getByRole('button', { name: 'stock.bulkAdjustment.apply' })).toBeDisabled()
  } finally {
    global.fetch = originalFetch
    confirm.mockRestore()
  }
})

test('a definitive validation rejection permits correcting and retrying the adjustment', async () => {
  const originalFetch = global.fetch
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true)
  global.fetch = jest.fn((url: string | URL | Request) => {
    if (String(url).startsWith('/api/warehouses')) return Promise.resolve({ json: async () => [{ id: 'a', name: 'A' }] })
    if (String(url) === '/api/stock-adjustments/bulk') return Promise.resolve({ ok: false, status: 400 })
    throw new Error('Unexpected request')
  }) as jest.Mock
  try {
    const { container } = render(<BulkStockAdjustmentPage />)
    fireEvent.click(await screen.findByRole('button', { name: 'Select item' }))
    fireEvent.change(container.querySelector('input[type="number"]')!, { target: { value: '5' } })
    fireEvent.click(screen.getByRole('button', { name: 'common.add' }))
    fireEvent.click(screen.getByRole('button', { name: 'stock.bulkAdjustment.apply' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'stock.bulkAdjustment.apply' })).toBeEnabled())
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  } finally {
    global.fetch = originalFetch
    confirm.mockRestore()
  }
})
