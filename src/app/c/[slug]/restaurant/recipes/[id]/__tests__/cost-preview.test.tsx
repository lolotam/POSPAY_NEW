/**
 * Station 2.7d (PM money rule): the preview of the cost of a recipe.
 *
 * The route of the recipe (`src/app/api/recipes/[id]/route.ts`) prices every
 * line with the quantity that is really bought: the quantity that is needed
 * divided by the share that is left of it after the waste. The preview of the
 * screen must read the same line the same way, and it must not fall over when
 * the whole quantity is lost (a waste of 100%).
 */

import { act, cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { mulDivMoney, mulMoney } from '@/lib/money'
import { displayMoney } from '@/lib/utils/money-values'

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
    return { ok: true, status: 200, json: async () => [] } as Response
  })
})

afterEach(() => {
  cleanup()
})

/** The number inputs of the dialog of the ingredient: quantity, waste, price. */
function ingredientInputs(): HTMLInputElement[] {
  const inputs = Array.from(
    document.querySelectorAll<HTMLInputElement>('input[type="number"]'),
  )
  return inputs.slice(-3)
}

describe('The preview of the cost of a recipe (station 2.7d)', () => {
  it('reads the line the way the route of the recipe reads it', async () => {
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

    const [quantity, waste, cost] = ingredientInputs()
    await user.type(quantity, '2.76')
    await user.type(cost, '0.255')
    await user.type(waste, '18.4')

    // The route of the recipe: the price of the line times the quantity that
    // is needed, divided by the share that is left after the waste.
    const expected = mulDivMoney('0.255', '2.76', '0.816', 'KWD')
    expect(expected).toBe('0.863')

    // The preview of the screen carries the symbol of the currency.
    const shown = displayMoney(expected, 'KWD', { symbol: true })
    await waitFor(() => {
      expect(screen.getByText(shown)).toBeInTheDocument()
    })
    // The cost without the waste is the cost of the quantity that is needed.
    expect(
      screen.getByText(displayMoney(mulMoney('0.255', '2.76', 'KWD'), 'KWD', { symbol: true })),
    ).toBeInTheDocument()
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

    const [quantity, waste, cost] = ingredientInputs()
    await user.type(quantity, '2.76')
    await user.type(cost, '0.255')
    await user.type(waste, '100')

    // The dialog is still there: a waste of 100% never breaks the screen.
    expect(await screen.findByText(/With waste \(100%\)/)).toBeInTheDocument()
  })
})
