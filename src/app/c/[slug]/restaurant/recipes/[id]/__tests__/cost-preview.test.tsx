/**
 * Station 2.7d (PM money rule): the preview of the cost of a recipe.
 *
 * The route of the recipe (`src/app/api/recipes/[id]/route.ts`) prices every
 * line with the quantity that is really bought: the quantity that is needed
 * divided by the share that is left of it after the waste. The preview of the
 * screen must read the same line the same way, and it must not fall over when
 * the whole quantity is lost (a waste of 100%).
 *
 * Station 2.7f (review round 1, P2-6): the line is priced from the cost price
 * of the item itself, so the dialog of the ingredient selects an item and the
 * price of the unit is read from it. The preview is priced by
 * `src/lib/recipes/cost.ts`, the module the route reads, so the number the
 * preview shows is the number the route answers.
 */

import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { mulMoney } from '@/lib/money'
import { displayMoney } from '@/lib/utils/money-values'
import { recipeLineCost } from '@/lib/recipes/cost'

jest.mock('next/navigation', () => ({
  useParams: () => ({ id: 'recipe-1', slug: 'test-shop' }),
  useRouter: () => ({
    push: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
    prefetch: jest.fn(),
  }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/c/test-shop/restaurant/recipes/recipe-1',
}))

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
}))

import RecipeDetailPage from '../page'

/** The promise of the parameters of the page, created once: a page that reads
 * its parameters with `use` never resolves a promise that is created again on
 * every render. */
const PARAMS = Promise.resolve({ slug: 'test-shop', id: 'recipe-1' })

const KWD_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'restaurant',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

/** The item of the ingredient: the cost price of it is the price of the line. */
const FLOUR_ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301'
const FLOUR = { id: FLOUR_ID, name: 'Flour', costPrice: '0.255', unit: 'kg' }

const RECIPE = {
  id: 'recipe-1',
  name: 'Mint tea',
  description: null,
  yieldQuantity: '1',
  yieldUnit: 'cup',
  preparationTime: null,
  instructions: null,
  menuItemId: null,
  menuItemName: null,
  menuItemPrice: null,
  ingredients: [],
  totalCost: '0.000',
  foodCostPercent: null,
  createdAt: '2026-12-05T08:00:00.000Z',
  updatedAt: null,
}

const fetchMock = jest.fn()

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = {
    ...(global.CSS || {}),
    supports: () => false,
  } as typeof CSS
  if (typeof global.ResizeObserver === 'undefined') {
    global.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  }
  if (typeof performance.getEntriesByType !== 'function') {
    Object.defineProperty(performance, 'getEntriesByType', {
      configurable: true,
      writable: true,
      value: () => [],
    })
  }
})

beforeEach(() => {
  fetchMock.mockReset()
  global.fetch = fetchMock as unknown as typeof fetch
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/api/recipes/recipe-1')) {
      return { ok: true, status: 200, json: async () => RECIPE } as Response
    }
    if (url.includes('/api/items')) {
      return { ok: true, status: 200, json: async () => ({ data: [FLOUR] }) } as Response
    }
    return { ok: true, status: 200, json: async () => [] } as Response
  })
})

afterEach(() => {
  cleanup()
})

/** The number inputs of the dialog of the ingredient: the quantity and the waste. */
function ingredientInputs(): HTMLInputElement[] {
  const inputs = Array.from(
    document.querySelectorAll<HTMLInputElement>('input[type="number"]'),
  )
  return inputs.slice(-3)
}

describe('The preview of the cost of a recipe (station 2.7d)', () => {
  it.each([
    ['2.76', '18.4', '0.863'],
    ['1e1', '5e0', '2.684'],
  ])('prices quantity %s and waste %s', async (quantityInput, wasteInput, expected) => {
    const user = userEvent.setup({ delay: null })

    // The page reads its parameters with `use`: the render waits for them.
    await act(async () => {
      renderWithIntl(
        <CompanyContextProvider value={KWD_COMPANY}>
          <RecipeDetailPage params={PARAMS} />
        </CompanyContextProvider>,
        { locale: 'en' },
      )
    })

    await user.click(await screen.findByRole('button', { name: /Add Ingredient/i }))

    // The item of the ingredient is searched and selected: the price of the
    // unit is the cost price of that item.
    const search = screen.getByPlaceholderText('Search items...')
    await user.type(search, 'Flour')
    await user.click(await screen.findByRole('button', { name: /^Flour/ }))

    const [quantity, waste] = ingredientInputs()
    fireEvent.change(quantity, { target: { value: quantityInput } })
    fireEvent.change(waste, { target: { value: wasteInput } })

    // The route of the recipe: the price of the line times the quantity that
    // is needed, divided by the share that is left after the waste.

    // The preview of the screen carries the symbol of the currency.
    const shown = displayMoney(expected, 'KWD', { symbol: true, locale: 'en' })
    await waitFor(() => {
      expect(screen.getByText(shown)).toBeInTheDocument()
    })
    // The cost without the waste is the cost of the quantity that is needed.
    expect(
      screen.getByText(displayMoney(mulMoney(FLOUR.costPrice, Number(quantityInput), 'KWD'), 'KWD', { symbol: true, locale: 'en' })),
    ).toBeInTheDocument()

    for (const invalid of ['-1', '101']) {
      fireEvent.change(waste, { target: { value: invalid } })
      expect(screen.getByText('Waste must be between 0% and 100%.')).toBeVisible()
      expect(screen.getByRole('dialog')).toContainElement(waste)
      expect(screen.getAllByRole('button', { name: 'Add Ingredient' }).at(-1)).toBeDisabled()
    }
  })

  it('does not fall over when the whole quantity is lost', async () => {
    const user = userEvent.setup({ delay: null })

    // The page reads its parameters with `use`: the render waits for them.
    await act(async () => {
      renderWithIntl(
        <CompanyContextProvider value={KWD_COMPANY}>
          <RecipeDetailPage params={PARAMS} />
        </CompanyContextProvider>,
        { locale: 'en' },
      )
    })

    await user.click(await screen.findByRole('button', { name: /Add Ingredient/i }))

    const search = screen.getByPlaceholderText('Search items...')
    await user.type(search, 'Flour')
    await user.click(await screen.findByRole('button', { name: /^Flour/ }))

    const [quantity, waste] = ingredientInputs()
    fireEvent.change(quantity, { target: { value: '2.76' } })
    fireEvent.change(waste, { target: { value: '100' } })

    // The dialog is still there: a waste of 100% never breaks the screen.
    expect(await screen.findByText(/With waste \(100%\)/)).toBeInTheDocument()

    // The line of a waste of 100% is priced at the quantity the recipe needs:
    // the lowest finite amount (deviation 31).
    const expected = recipeLineCost(
      { costPrice: FLOUR.costPrice, quantity: '2.76', wastePercent: '100' },
      'KWD',
    )
    expect(expected).toBe('0.704')
    // The row of the waste carries the number: the base cost of the line is
    // the same number at a waste of 100%, so the row is read, not the page.
    const wasteRow = (await screen.findByText(/With waste \(100%\)/)).parentElement
    expect(wasteRow?.textContent).toContain(displayMoney(expected, 'KWD', { symbol: true, locale: 'en' }))
  })
})
