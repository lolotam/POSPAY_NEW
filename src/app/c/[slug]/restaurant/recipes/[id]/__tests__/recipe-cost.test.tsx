/**
 * Station 2.7 (review round 1, P2-6): the cost of a recipe on its screen.
 *
 * Two things are pinned here.
 *
 * - The screen reads the answer of the route as the route writes it: the
 *   ingredients carry `ingredientItem` and `wastePercentage`, and the cost of
 *   the recipe is answered on the recipe. A screen that sums a `totalCost` of
 *   an ingredient that does not exist shows zero for a recipe that has a cost.
 * - The request that adds an ingredient is the request the schema of the route
 *   accepts (`addRecipeIngredientSchema`): `ingredientItemId` and
 *   `wastePercentage`.
 */

import * as React from 'react'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import { addRecipeIngredientSchema } from '@/lib/validation/schemas/restaurant'
import { SCREEN_RECIPE_IDS, SCREEN_INGREDIENT_REQUEST } from '@/lib/recipes/test-support/screen-requests'
import { recipeLineCost, recipeTotalCost } from '@/lib/recipes/cost'

jest.setTimeout(30000)

const mockRouter = { push: jest.fn(), replace: jest.fn(), prefetch: jest.fn(), back: jest.fn() }

jest.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  usePathname: () => '/c/acme/restaurant/recipes/recipe-1',
  useSearchParams: () => new URLSearchParams(),
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: null, status: 'unauthenticated' }),
}))

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('@/components/ui/document-comments', () => ({
  DocumentCommentsAndActivity: () => null,
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
}))

import RecipeDetailPage from '@/app/c/[slug]/restaurant/recipes/[id]/page'

const KWD_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'acme',
  tenantName: 'Acme Restaurant',
  businessType: 'restaurant',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

/** The items of the recipe: the schema of the route reads uuids. */
const FLOUR_ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301'
const BUTTER_ID = '9c5b94b1-35ad-49bb-b118-8e8fc24abf80'

/** The ingredients, shaped the way the route answers them. */
const INGREDIENTS = [
  {
    id: 'ing-1',
    recipeId: 'recipe-1',
    ingredientItemId: FLOUR_ID,
    quantity: '2.0000',
    unit: 'kg',
    wastePercentage: '0.00',
    notes: null,
    sortOrder: 0,
    ingredientItem: { id: FLOUR_ID, name: 'Flour', costPrice: '1.000' },
  },
  {
    id: 'ing-2',
    recipeId: 'recipe-1',
    ingredientItemId: BUTTER_ID,
    quantity: '0.5000',
    unit: 'kg',
    wastePercentage: '20.00',
    notes: null,
    sortOrder: 1,
    ingredientItem: { id: BUTTER_ID, name: 'Butter', costPrice: '4.000' },
  },
]

const RECIPE = {
  id: 'recipe-1',
  name: 'Croissant',
  description: null,
  itemId: null,
  yieldQuantity: '1.00',
  yieldUnit: 'batch',
  preparationTime: 30,
  instructions: null,
  isActive: true,
  createdAt: '2026-01-01T09:00:00.000Z',
  updatedAt: null,
  ingredients: INGREDIENTS,
  totalCost: recipeTotalCost(
    INGREDIENTS.map((ingredient) => ({
      costPrice: ingredient.ingredientItem.costPrice,
      quantity: ingredient.quantity,
      wastePercent: ingredient.wastePercentage,
    })),
    'KWD',
  ),
}

/** The cost of the second line, priced by the module the route reads. */
const SECOND_LINE_COST = recipeLineCost(
  {
    costPrice: INGREDIENTS[1].ingredientItem.costPrice,
    quantity: INGREDIENTS[1].quantity,
    wastePercent: INGREDIENTS[1].wastePercentage,
  },
  'KWD',
)

const ITEMS = [
  { id: FLOUR_ID, name: 'Flour', costPrice: '1.000', unit: 'kg' },
  { id: BUTTER_ID, name: 'Butter', costPrice: '4.000', sellingPrice: '5.000', unit: 'kg' },
  { id: 'gift', name: 'Gift card', sellingPrice: '10.000', isGiftCard: true },
]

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
})

beforeEach(() => {
  jest.clearAllMocks()
  fetchMock.mockReset()
  global.fetch = fetchMock as unknown as typeof fetch
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url === '/api/recipes/recipe-1') {
      return { ok: true, status: 200, json: async () => RECIPE } as Response
    }
    if (url.startsWith('/api/items')) {
      return { ok: true, status: 200, json: async () => ({ data: ITEMS }) } as Response
    }
    return { ok: true, status: 200, json: async () => ({}) } as Response
  })
})

afterEach(() => {
  cleanup()
})

async function renderRecipe(locale: 'ar' | 'en' = 'en'): Promise<HTMLElement> {
  const params = Promise.resolve({ slug: 'acme', id: 'recipe-1' })
  let container!: HTMLElement
  await act(async () => {
    const result = renderWithIntl(
      <CompanyContextProvider value={KWD_COMPANY}>
        <React.Suspense fallback={null}>
          <RecipeDetailPage params={params} />
        </React.Suspense>
      </CompanyContextProvider>,
      { locale },
    )
    container = result.container
  })
  await screen.findByRole('heading', { name: 'Croissant' })
  return container
}

describe('The cost of a recipe on its screen (review round 1, P2-6)', () => {
  it('uses Arabic for the fallback name of an unavailable ingredient', async () => {
    const originalFetch = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input) === '/api/recipes/recipe-1') {
        return { ok: true, json: async () => ({
          ...RECIPE,
          ingredients: [{ ...INGREDIENTS[0], ingredientItem: null }],
        }) } as Response
      }
      return originalFetch(input)
    })
    await renderRecipe('ar')
    expect(screen.queryByText('عنصر غير معروف')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'إزالة المكوّن' }))
    expect(screen.getByText('هل أنت متأكد من إزالة «المكوّن» من هذه الوصفة؟')).toBeInTheDocument()
  })

  it('uses Arabic for the cost price hint', async () => {
    await renderRecipe('ar')
    fireEvent.click(screen.getByRole('button', { name: /إضافة مكوّن/ }))
    expect(screen.queryByText('تُحسب تكلفة السطر من سعر تكلفة الصنف.')).toBeInTheDocument()
  })

  it('shows the cost the route answers and the cost of every line', async () => {
    const container = await renderRecipe()

    expect(RECIPE.totalCost).toBe('4.500')
    expect(SECOND_LINE_COST).toBe('2.500')

    // The cost of the recipe and the cost of the line with a waste.
    await waitFor(() => {
      expect(container.textContent).toContain('4.500')
    })
    expect(container.textContent).toContain('2.500')
    // The ingredients are named by the item the route answers.
    expect(container.textContent).toContain('Butter')
  })

  it('sends a request the schema of the route accepts', async () => {
    const user = userEvent.setup({ delay: null })
    await renderRecipe()

    await user.click(screen.getByRole('button', { name: /Add Ingredient/i }))

    // The item of the ingredient comes from the search of the items. The
    // button of the dropdown is the one whose name starts with the item: a
    // row of the table carries `Remove Butter` as well.
    const search = screen.getByPlaceholderText('Search items...')
    await user.type(search, 'Butter')
    await user.click(await screen.findByRole('button', { name: /^Butter/ }))

    const quantity = screen.getByPlaceholderText('0.00')
    fireEvent.change(quantity, { target: { value: '1.5' } })

    const waste = screen.getByPlaceholderText('0')
    fireEvent.change(waste, { target: { value: '10' } })

    // The button of the footer of the dialog, not the one that opened it.
    const buttons = screen.getAllByRole('button', { name: /Add Ingredient/i })
    await user.click(buttons[buttons.length - 1])

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            url === '/api/recipes/recipe-1/ingredients' &&
            (init as RequestInit | undefined)?.method === 'POST',
        ),
      ).toBe(true)
    })

    const postCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        url === '/api/recipes/recipe-1/ingredients' &&
        (init as RequestInit | undefined)?.method === 'POST',
    )
    const body = JSON.parse((postCall?.[1] as RequestInit).body as string)

    // The body of the screen is the body the route test drives into the route.
    expect(body).toEqual(SCREEN_INGREDIENT_REQUEST)

    const parsed = addRecipeIngredientSchema.safeParse(body)
    expect(parsed.success).toBe(true)
    expect(body.ingredientItemId).toBe(SCREEN_RECIPE_IDS.ingredientItemId)
    expect(body.wastePercentage).toBe(10)
  })
})

it('links a searched menu item by ID when editing a recipe', async () => {
  await renderRecipe()
  fireEvent.click(screen.getByRole('button', { name: 'Edit Details' }))
  fireEvent.input(await screen.findByLabelText('Menu Item'), { target: { value: 'Butter' } })
  const match = await screen.findByRole('button', { name: 'Butter' })
  expect(screen.queryByRole('button', { name: 'Gift card' })).toBeNull()
  const search = fetchMock.mock.calls.find(([url]) => String(url).includes('kind=product'))
  expect(String(search?.[0])).toContain('pageSize=200')
  expect(String(search?.[0])).not.toContain('availableNow')
  fireEvent.click(match)
  expect(screen.getByText('Selected menu item: Butter')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }))
  await waitFor(() => {
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')
    expect(JSON.parse(put?.[1].body ?? '{}')).toMatchObject({ itemId: BUTTER_ID })
  })
})

describe('Recipe cost using baseQuantity (PR #427 Codex P2)', () => {
  it('prices 250 g of flour from baseQuantity instead of raw quantity and shows 30% food cost', async () => {
    const gramRecipe = {
      id: 'recipe-1',
      name: 'Flatbread',
      description: null,
      itemId: 'menu-1',
      item: { id: 'menu-1', name: 'Flatbread', sellingPrice: '1.000' },
      yieldQuantity: '1.00',
      yieldUnit: 'batch',
      preparationTime: 15,
      instructions: null,
      isActive: true,
      createdAt: '2026-01-01T09:00:00.000Z',
      updatedAt: null,
      ingredients: [
        {
          id: 'ing-flour-g',
          recipeId: 'recipe-1',
          ingredientItemId: FLOUR_ID,
          quantity: '250.0000',
          unit: 'g',
          wastePercentage: '0.00',
          baseQuantity: '0.2500000000000',
          totalCost: '0.300',
          notes: null,
          sortOrder: 0,
          ingredientItem: { id: FLOUR_ID, name: 'Flour', costPrice: '1.200', unit: 'kg' },
        },
      ],
      totalCost: '0.300',
    }

    const originalFetch = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input) === '/api/recipes/recipe-1') {
        return { ok: true, status: 200, json: async () => gramRecipe } as Response
      }
      return originalFetch(input)
    })

    const params = Promise.resolve({ slug: 'acme', id: 'recipe-1' })
    let container!: HTMLElement
    await act(async () => {
      const result = renderWithIntl(
        <CompanyContextProvider value={KWD_COMPANY}>
          <React.Suspense fallback={null}>
            <RecipeDetailPage params={params} />
          </React.Suspense>
        </CompanyContextProvider>,
        { locale: 'en' },
      )
      container = result.container
    })
    await screen.findByRole('heading', { name: 'Flatbread' })

    await waitFor(() => {
      expect(container.textContent).toContain('0.300')
    })
    expect(container.textContent).not.toContain('300.000')
    expect(container.textContent).toContain('30.0%')
    expect(container.textContent).not.toContain('30,000')
  })
})
