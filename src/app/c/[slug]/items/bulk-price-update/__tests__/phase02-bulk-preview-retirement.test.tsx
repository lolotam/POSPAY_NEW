import { act, screen } from '@testing-library/react'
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
