import { act, fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import Page from '../page'

jest.mock('next/navigation', () => ({ useRouter: () => ({ back: jest.fn() }), useParams: () => ({ slug: 'p02' }) }))
jest.mock('@/hooks/useMyScope', () => ({ useMyScope: () => ({ scope: { mode: 'company' }, loading: false }) }))

const company: CompanyContext = {
  tenantId: 'p02-prices', tenantSlug: 'p02', tenantName: 'Synthetic salon', businessType: 'salon',
  role: 'owner', isOwner: true, currency: 'KWD', dateFormat: 'DD/MM/YYYY', timeFormat: '24h',
}

const originalFetch = globalThis.fetch

afterEach(() => { globalThis.fetch = originalFetch })

it('does not restore a delayed two-item price preview after clearing the queue', async () => {
  let finish!: (response: Response) => void
  const delayed = new Promise<Response>(resolve => { finish = resolve })
  const preview = jest.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    if (url !== '/api/items/bulk-price-update/preview' || init?.method !== 'POST') throw Error('Unexpected request')
    return delayed
  })
  globalThis.fetch = preview
  renderWithIntl(<CompanyContextProvider value={company}><Page /></CompanyContextProvider>)
  const user = userEvent.setup()
  const item = screen.getByLabelText('Item ID')
  const [, price] = screen.getAllByRole('spinbutton')
  for (const [id, value] of [['service-a', '8.500'], ['product-b', '2.250']]) {
    await user.type(item, id)
    await user.type(price, value)
    await user.click(screen.getByRole('button', { name: 'Add' }))
  }
  expect(screen.getByText('2 items queued')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Preview Changes' }))
  expect(preview).toHaveBeenCalledTimes(1)
  const updates = [{ itemId: 'service-a', sellingPrice: 8.5 }, { itemId: 'product-b', sellingPrice: 2.25 }]
  expect(JSON.parse(String(preview.mock.calls[0][1]?.body))).toEqual({ updates })
  await user.click(screen.getByRole('button', { name: 'Clear All' }))
  expect(screen.getByText('0 items queued')).toBeVisible()
  await act(async () => {
    finish({ ok: true, json: async () => updates.map(({ itemId, sellingPrice }) => ({
      itemId, name: `Abandoned preview ${itemId}`, sku: itemId,
      currentCostPrice: '1.000', newCostPrice: '1.000', costPriceChanged: false,
      currentSellingPrice: '2.000', newSellingPrice: sellingPrice.toFixed(3), sellingPriceChanged: true,
    })) } as Response)
    await delayed
  })
  expect(screen.getByText('0 items queued')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Apply Updates' })).not.toBeInTheDocument()
  expect(preview).toHaveBeenCalledTimes(1)
  expect(screen.queryByText('Abandoned preview service-a')).not.toBeInTheDocument()
  expect(screen.queryByText('Abandoned preview product-b')).not.toBeInTheDocument()
})

it('keeps the replacement preview pending when the retired response body rejects', async () => {
  const retiredBody = Promise.withResolvers<never>()
  const currentResponse = Promise.withResolvers<Response>()
  const readRetiredBody = jest.fn(() => retiredBody.promise)
  const fetchPreview = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
    .mockResolvedValueOnce({ ok: true, json: readRetiredBody } as unknown as Response)
    .mockReturnValueOnce(currentResponse.promise)
  globalThis.fetch = fetchPreview
  renderWithIntl(<CompanyContextProvider value={company}><Page /></CompanyContextProvider>)

  const user = userEvent.setup()
  const item = screen.getByLabelText('Item ID')
  const [, price] = screen.getAllByRole('spinbutton')
  async function add(id: string) {
    await user.type(item, id)
    await user.type(price, '2.250')
    await user.click(screen.getByRole('button', { name: 'Add' }))
  }
  await add('service-a')
  const button = screen.getByRole('button', { name: 'Preview Changes' })
  await user.click(button)
  expect(readRetiredBody).toHaveBeenCalledTimes(1)

  await add('product-b')
  expect(fetchPreview.mock.calls[0][1]?.signal?.aborted).toBe(true)
  expect(button).toBeEnabled()
  await user.click(button)
  expect(button).toBeDisabled()
  await act(async () => { retiredBody.reject(new Error('Retired response body')) })
  expect(button).toBeDisabled()
  expect(screen.queryByText('Failed to generate preview')).not.toBeInTheDocument()

  await act(async () => {
    currentResponse.resolve({ ok: true, json: async () => [{ itemId: 'product-b', name: 'Current product' }] } as Response)
  })
  expect(screen.getByText('Current product')).toBeVisible()
  expect(button).toBeEnabled()
  expect(fetchPreview.mock.calls.map(([url]) => url)).toEqual([
    '/api/items/bulk-price-update/preview', '/api/items/bulk-price-update/preview',
  ])
})

it('previews the replacement CSV only after its file reader finishes', async () => {
  const fetchPreview = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
    .mockResolvedValue({ ok: true, json: async () => [] } as unknown as Response)
  globalThis.fetch = fetchPreview
  const readFile = jest.spyOn(FileReader.prototype, 'readAsText').mockImplementation(() => {})
  try {
    const { container } = renderWithIntl(<CompanyContextProvider value={company}><Page /></CompanyContextProvider>)
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Item ID'), 'service-a')
    await user.type(screen.getByLabelText('Selling Price'), '8.500')
    await user.click(screen.getByRole('button', { name: 'Add' }))
    const input = container.querySelector<HTMLInputElement>('input[type=file]')!
    const button = screen.getByRole('button', { name: 'Preview Changes' })
    fireEvent.change(input, { target: { files: [new File([''], 'prices.csv', { type: 'text/csv' })] } })
    expect(button).toBeDisabled()
    await user.click(button)
    expect(fetchPreview).not.toHaveBeenCalled()

    const reader = readFile.mock.instances[0] as unknown as FileReader
    Object.defineProperty(reader, 'result', { value: 'item_id,cost_price,selling_price\nproduct-b,,2.250' })
    act(() => { reader.dispatchEvent(new Event('load')) })
    expect(button).toBeEnabled()
    await user.click(button)
    expect(fetchPreview).toHaveBeenCalledTimes(1)
    expect(JSON.parse(String(fetchPreview.mock.calls[0][1]?.body))).toEqual({ updates: [{ itemId: 'product-b', sellingPrice: 2.25 }] })
  } finally {
    readFile.mockRestore()
  }
})

it('aborts the active preview when leaving the page', async () => {
  const delayed = Promise.withResolvers<Response>()
  const fetchPreview = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
    .mockReturnValueOnce(delayed.promise)
  globalThis.fetch = fetchPreview
  const { unmount } = renderWithIntl(<CompanyContextProvider value={company}><Page /></CompanyContextProvider>)

  const user = userEvent.setup()
  await user.type(screen.getByLabelText('Item ID'), 'service-a')
  await user.type(screen.getAllByRole('spinbutton')[1], '8.500')
  await user.click(screen.getByRole('button', { name: 'Add' }))
  await user.click(screen.getByRole('button', { name: 'Preview Changes' }))
  const signal = fetchPreview.mock.calls[0][1]?.signal
  expect(signal?.aborted).toBe(false)

  unmount()
  expect(signal?.aborted).toBe(true)
  delayed.resolve({ ok: true, json: async () => [] } as Response)
  await delayed.promise
  expect(fetchPreview).toHaveBeenCalledTimes(1)
})

it('retries the current queue after a failed preview without applying prices', async () => {
  const fetchPreview = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
    .mockResolvedValueOnce({ ok: false } as Response)
    .mockResolvedValueOnce({
      ok: true,
      json: async () => [{ itemId: 'service-a', name: 'Retried service', newSellingPrice: '8.500' }],
    } as Response)
  globalThis.fetch = fetchPreview
  renderWithIntl(<CompanyContextProvider value={company}><Page /></CompanyContextProvider>)

  const user = userEvent.setup()
  await user.type(screen.getByLabelText('Item ID'), 'service-a')
  await user.type(screen.getAllByRole('spinbutton')[1], '8.500')
  await user.click(screen.getByRole('button', { name: 'Add' }))
  const preview = screen.getByRole('button', { name: 'Preview Changes' })
  await user.click(preview)
  expect(screen.queryByText('Retried service')).not.toBeInTheDocument()

  await user.click(preview)
  expect(await screen.findByText('Retried service')).toBeVisible()
  expect(fetchPreview.mock.calls.map(([url]) => url)).toEqual([
    '/api/items/bulk-price-update/preview',
    '/api/items/bulk-price-update/preview',
  ])
  expect(fetchPreview.mock.calls[1][1]?.body).toBe(fetchPreview.mock.calls[0][1]?.body)
})


it('applies only the replacement prices after its CSV finishes reading', async () => {
  const fetchApply = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
    .mockResolvedValue({ ok: true, json: async () => ({ updated: 1, total: 1, errors: [] }) } as Response)
  globalThis.fetch = fetchApply
  const readFile = jest.spyOn(FileReader.prototype, 'readAsText').mockImplementation(() => {})
  const confirmApply = jest.spyOn(window, 'confirm').mockReturnValue(true)
  try {
    const { container } = renderWithIntl(<CompanyContextProvider value={company}><Page /></CompanyContextProvider>)
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Item ID'), 'service-a')
    await user.type(screen.getByLabelText('Selling Price'), '8.500')
    await user.click(screen.getByRole('button', { name: 'Add' }))
    expect(screen.getByText('1 items queued')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Apply Updates' })).toBeEnabled()

    const input = container.querySelector<HTMLInputElement>('input[type=file]')!
    fireEvent.change(input, { target: { files: [new File([''], 'replacement.csv', { type: 'text/csv' })] } })
    const pendingApply = screen.queryByRole('button', { name: 'Apply Updates' })
    if (pendingApply) await user.click(pendingApply)
    expect({
      unavailable: !pendingApply || pendingApply.matches(':disabled'),
      confirmations: confirmApply.mock.calls.length,
      requests: fetchApply.mock.calls.length,
    }).toEqual({ unavailable: true, confirmations: 0, requests: 0 })

    const reader = readFile.mock.instances[0] as unknown as FileReader
    Object.defineProperty(reader, 'result', { value: 'item_id,cost_price,selling_price\nproduct-b,,2.250' })
    act(() => { reader.dispatchEvent(new Event('load')) })
    const replacementApply = screen.getByRole('button', { name: 'Apply Updates' })
    expect(replacementApply).toBeEnabled()
    await user.click(replacementApply)

    expect(confirmApply).toHaveBeenCalledTimes(1)
    expect(fetchApply).toHaveBeenCalledTimes(1)
    expect(fetchApply).toHaveBeenCalledWith('/api/items/bulk-price-update', expect.objectContaining({
      method: 'POST',
    }))
    expect(JSON.parse(String(fetchApply.mock.calls[0][1]?.body)))
      .toEqual({ updates: [{ itemId: 'product-b', sellingPrice: 2.25 }] })
  } finally {
    confirmApply.mockRestore()
    readFile.mockRestore()
  }
})
