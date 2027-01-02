import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { renderWithIntl } from '@/test-utils/intl'
import BulkStockAdjustmentPage from '../page'

jest.mock('@/components/ui/async-creatable-select', () => ({
  AsyncCreatableSelect: ({ onChange }: { onChange: (id: string, option: { value: string; label: string }) => void }) => (
    <>{['valid', 'invalid'].map(id => <button key={id} type="button" onClick={() => onChange(id, { value: id, label: id + ' fixture item' })}>
      Pick {id} fixture item
    </button>)}</>
  ),
}))
jest.mock('@/components/ui/toast', () => ({ toast: { success: jest.fn(), error: jest.fn() } }))

const company: CompanyContext = {
  tenantId: 'company', tenantSlug: 'phase05', tenantName: 'Synthetic salon', businessType: 'salon',
  role: 'stock_manager', isOwner: false, currency: 'KWD', dateFormat: 'YYYY-MM-DD', timeFormat: '24h',
}
const warehouses = [{ id: 'a', name: 'Synthetic warehouse A' }, { id: 'b', name: 'Synthetic warehouse B' }]
const response = (data: unknown) => ({ ok: true, json: async () => data } as Response)
const validPreview = { itemId: 'valid', name: 'valid fixture item', currentQuantity: 18, newQuantity: 8, variance: -10 }
const missing = 'No stock record for the invalid fixture item'
const originalFetch = global.fetch
beforeEach(() => {
  jest.spyOn(XMLHttpRequest.prototype, 'open').mockImplementation(() => { throw new Error('Network disabled for this test') })
})
afterEach(() => { global.fetch = originalFetch; jest.restoreAllMocks() })

async function enterRows(ids: string[]) {
  renderWithIntl(<CompanyContextProvider value={company}><BulkStockAdjustmentPage /></CompanyContextProvider>)
  const warehouse = (await screen.findByRole('option', { name: warehouses[0].name })).closest('select')!
  fireEvent.change(warehouse, { target: { value: 'a' } })
  for (const id of ids) {
    fireEvent.click(screen.getByRole('button', { name: `Pick ${id} fixture item` }))
    fireEvent.input(screen.getByRole('spinbutton'), { target: { value: '8' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add', exact: true }))
  }
  return warehouse
}

it('S011 shows mixed preview and apply outcomes, and cancelling confirmation sends no adjustment', async () => {
  const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  const apply: unknown[] = []
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input)
    if (path === '/api/warehouses?all=true') return response(warehouses)
    if (path === '/api/stock-adjustments/bulk/preview' && init?.method === 'POST') {
      return response([validPreview, { itemId: 'invalid', error: missing }])
    }
    if (path === '/api/stock-adjustments/bulk' && init?.method === 'POST' && typeof init.body === 'string') {
      apply.push(JSON.parse(init.body))
      return response({ adjusted: 1, total: 2, errors: [missing] })
    }
    throw new Error('Unexpected mocked stock adjustment request')
  })
  await enterRows(['valid', 'invalid'])
  fireEvent.click(screen.getByRole('button', { name: 'Preview' }))
  expect(await screen.findByText(/invalid - No stock record/)).toBeInTheDocument()
  const submit = screen.getByRole('button', { name: 'Apply' })
  fireEvent.click(submit)
  expect(confirm).toHaveBeenCalledTimes(1)
  expect(apply).toEqual([])
  fireEvent.click(submit)
  expect(await screen.findByText('Adjusted 1 of 2 items')).toBeInTheDocument()
  expect(screen.getByText(missing, { exact: true })).toBeInTheDocument()
  expect(apply).toEqual([{ warehouseId: 'a', adjustments: [
    { itemId: 'valid', newQuantity: 8, reason: '' }, { itemId: 'invalid', newQuantity: 8, reason: '' },
  ] }])
})

it('S011 does not show a late preview for warehouse A after warehouse B was selected', async () => {
  const previewA = Promise.withResolvers<Response>()
  const read = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input)
    if (path === '/api/warehouses?all=true') return response(warehouses)
    if (path === '/api/stock-adjustments/bulk/preview' && init?.method === 'POST' &&
      typeof init.body === 'string' && JSON.parse(init.body).warehouseId === 'a') return previewA.promise
    throw new Error('Only the warehouse A fixture preview is allowed in this test')
  })
  global.fetch = read
  const warehouse = await enterRows(['valid'])
  fireEvent.click(screen.getByRole('button', { name: 'Preview' }))
  await waitFor(() => expect(read).toHaveBeenCalledWith('/api/stock-adjustments/bulk/preview', expect.objectContaining({ method: 'POST' })))
  fireEvent.change(warehouse, { target: { value: 'b' } })
  await act(async () => { previewA.resolve(response([validPreview])); await previewA.promise })
  expect(warehouse).toHaveValue('b')
  expect(screen.queryByRole('heading', { name: 'Preview' })).not.toBeInTheDocument()
})
