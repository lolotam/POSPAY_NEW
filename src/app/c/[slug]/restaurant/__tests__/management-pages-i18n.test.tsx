import { Suspense, type ReactElement } from 'react'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import WasteLogPage from '@/app/c/[slug]/restaurant/waste-log/page'
import FloorPlanPage from '@/app/c/[slug]/restaurant/floor-plan/page'
import RecipesPage from '@/app/c/[slug]/restaurant/recipes/page'
import RecipeDetailPage from '@/app/c/[slug]/restaurant/recipes/[id]/page'
import ModifierGroupsPage from '@/app/c/[slug]/restaurant/modifiers/page'
import ModifierGroupDetailPage from '@/app/c/[slug]/restaurant/modifiers/[groupId]/page'
import ReservationsPage from '@/app/c/[slug]/restaurant/reservations/page'
import WaitstaffPage from '@/app/c/[slug]/restaurant/waitstaff/page'

/**
 * The words of the restaurant management pages.
 *
 * Every screen of the batch is rendered in both languages: the Arabic screen
 * must read Arabic and the English screen must read English. The names the
 * tenant stored (a recipe name, a table name, an item name) stay as they are:
 * only the words of the screen are translated.
 */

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

jest.mock('next/server', () => ({
  NextResponse: { json: jest.fn() },
}))

jest.mock('next-auth/react', () => ({
  useSession: () => ({ data: { user: { id: 'user-1', name: 'Noor' } }, status: 'authenticated' }),
  signOut: jest.fn(),
}))

/** The router of the screen: one object, so the renders never change it. */
const mockRouter = {
  push: jest.fn(),
  replace: jest.fn(),
  refresh: jest.fn(),
  prefetch: jest.fn(),
}

jest.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  useParams: () => ({ slug: 'test-shop', groupId: 'group-1', id: 'recipe-1' }),
  usePathname: () => '/c/test-shop/restaurant',
  redirect: jest.fn(),
  notFound: jest.fn(),
}))

jest.mock('@/hooks/useRealtimeData', () => ({
  useRealtimeData: () => ({ refresh: jest.fn(), isRealtime: false, isConnected: false }),
}))

jest.mock('@/hooks/useMyScope', () => ({
  useMyScope: () => ({ scope: { mode: 'company' }, loading: false, refresh: jest.fn() }),
}))

const BASE_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Restaurant',
  businessType: 'restaurant',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
  timezone: 'Asia/Kuwait',
  userId: 'user-1',
}

const RECIPE = {
  id: 'recipe-1',
  name: 'Margherita Pizza',
  description: 'Tomato, mozzarella and basil',
  itemId: null,
  item: null,
  yieldQuantity: '1',
  yieldUnit: 'serving',
  preparationTime: 30,
  instructions: 'Bake at 250C',
  ingredients: [
    {
      id: 'line-1',
      ingredientItemId: 'item-1',
      quantity: '0.250',
      unit: 'kg',
      wastePercentage: '5',
      ingredientItem: { id: 'item-1', name: 'Flour', costPrice: '1.200', unit: 'kg' },
    },
  ],
  totalCost: '0.310',
  createdAt: '2026-12-05T10:00:00.000Z',
  updatedAt: null,
}

const MODIFIER_GROUP = {
  id: 'group-1',
  name: 'Pizza Toppings',
  description: 'The toppings of a pizza',
  minSelections: 1,
  maxSelections: 3,
  isRequired: true,
  isActive: true,
  sortOrder: 1,
  modifiers: [
    {
      id: 'mod-1',
      groupId: 'group-1',
      name: 'Extra Cheese',
      description: null,
      price: '0.500',
      sku: 'MOD-001',
      isDefault: false,
      isActive: true,
      allergens: ['Dairy'],
      calories: 90,
      sortOrder: 1,
    },
  ],
  itemCount: 0,
  createdAt: '2026-12-05T10:00:00.000Z',
  updatedAt: null,
}

const TABLE = {
  id: 'table-1',
  name: 'Table 5',
  area: 'Main Hall',
  capacity: 4,
  status: 'available',
  serverId: 'user-1',
  tableGroupId: null,
}

/** An open order of the tenant, with the items it holds. */
const ORDER = {
  id: 'order-1',
  orderNo: 'ORD-001',
  tableId: 'table-1',
  orderType: 'dine_in',
  status: 'open',
  customerCount: 2,
  subtotal: '12.500',
  total: '12.500',
  createdAt: '2026-12-14T10:00:00.000Z',
  updatedAt: '2026-12-14T10:00:00.000Z',
  items: [
    { id: 'line-1', itemName: 'Margherita Pizza', quantity: 1, unitPrice: '8.500', modifiers: null, notes: null, status: 'sent' },
    { id: 'line-2', itemName: 'Lemonade', quantity: 1, unitPrice: '2.000', modifiers: null, notes: null, status: 'sent' },
    { id: 'line-3', itemName: 'Green Salad', quantity: 1, unitPrice: '2.000', modifiers: null, notes: null, status: 'sent' },
  ],
  table: { name: 'Table 5' },
}

const mockFetch = jest.fn()

beforeEach(() => {
  mockFetch.mockReset()
  mockFetch.mockImplementation(async (url: string) => {
    if (url.includes('/api/waste-log/summary')) {
      return { ok: true, json: async () => ({ todayCount: 0, todayCost: '0', weekCount: 0, weekCost: '0', totalCost: '0' }) }
    }
    if (url.includes('/api/waste-log')) {
      return { ok: true, json: async () => [] }
    }
    if (url.includes('/api/restaurant-orders')) {
      return { ok: true, json: async () => [ORDER] }
    }
    if (url.includes('/api/modifier-groups/group-1/modifiers')) {
      return { ok: true, json: async () => [] }
    }
    if (url.includes('/api/modifier-groups/group-1/items')) {
      return { ok: true, json: async () => [] }
    }
    if (url.includes('/api/modifier-groups/group-1')) {
      return { ok: true, json: async () => MODIFIER_GROUP }
    }
    if (url.includes('/api/modifier-groups')) {
      return { ok: true, json: async () => [] }
    }
    if (url.includes('/api/recipes/recipe-1')) {
      return { ok: true, json: async () => RECIPE }
    }
    if (url.includes('/api/recipes')) {
      return { ok: true, json: async () => [] }
    }
    if (url.includes('/api/restaurant-tables')) {
      return { ok: true, json: async () => [TABLE] }
    }
    if (url.includes('/api/reservations')) {
      return { ok: true, json: async () => [] }
    }
    if (url.includes('/api/comments') || url.includes('/api/document-activity')) {
      return { ok: true, json: async () => [] }
    }
    if (url.includes('/api/items')) {
      return { ok: true, json: async () => ({ data: [] }) }
    }
    return { ok: true, json: async () => ({}) }
  })
  global.fetch = mockFetch as unknown as typeof fetch
})

/** A promise the React `use` hook reads without suspending. */
function resolvedParams<T>(value: T): Promise<T> {
  const promise = Promise.resolve(value) as Promise<T> & { status?: string; value?: T }
  promise.status = 'fulfilled'
  promise.value = value
  return promise
}

function renderPage(ui: ReactElement, locale: 'en' | 'ar') {
  return renderWithIntl(
    <CompanyContextProvider value={BASE_COMPANY}>
      <Suspense fallback={null}>{ui}</Suspense>
    </CompanyContextProvider>,
    { locale },
  )
}

describe('restaurant namespace — the management pages', () => {
  it('translates the waste log in Arabic and keeps it in English', async () => {
    const { unmount } = renderPage(<WasteLogPage />, 'ar')

    expect(await screen.findByRole('heading', { name: 'سجل الهدر' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /تسجيل هدر/ }).length).toBeGreaterThan(0)
    expect(await screen.findByText('لا توجد مدخلات هدر بعد')).toBeInTheDocument()
    unmount()

    renderPage(<WasteLogPage />, 'en')
    expect(await screen.findByRole('heading', { name: 'Waste Log' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /Log Waste/ }).length).toBeGreaterThan(0)
    expect(await screen.findByText('No waste entries yet')).toBeInTheDocument()
  })

  it('translates the floor plan in Arabic and keeps it in English', async () => {
    const { unmount } = renderPage(<FloorPlanPage />, 'ar')

    expect(await screen.findByRole('heading', { name: 'مخطط الصالة' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /تعديل المخطط/ })).toBeInTheDocument()
    expect(screen.getByText('متاحة')).toBeInTheDocument()
    unmount()

    renderPage(<FloorPlanPage />, 'en')
    expect(await screen.findByRole('heading', { name: 'Floor Plan' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Edit Layout/ })).toBeInTheDocument()
    expect(screen.getByText('Available')).toBeInTheDocument()
  })

  it('translates the list of recipes in Arabic and keeps it in English', async () => {
    const { unmount } = renderPage(<RecipesPage />, 'ar')

    expect(await screen.findByRole('heading', { name: 'الوصفات' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /وصفة جديدة/ }).length).toBeGreaterThan(0)
    expect(await screen.findByText('لا توجد وصفات بعد')).toBeInTheDocument()
    unmount()

    renderPage(<RecipesPage />, 'en')
    expect(await screen.findByRole('heading', { name: 'Recipes' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /New Recipe/ }).length).toBeGreaterThan(0)
    expect(await screen.findByText('No recipes yet')).toBeInTheDocument()
  })

  it('translates the detail of a recipe in Arabic and keeps it in English', async () => {
    const params = resolvedParams({ slug: 'test-shop', id: 'recipe-1' })
    const { unmount } = renderPage(<RecipeDetailPage params={params} />, 'ar')

    // The name of the recipe is the tenant's own; the words around it are translated.
    expect(await screen.findByRole('heading', { name: 'Margherita Pizza' })).toBeInTheDocument()
    expect(screen.getByText('كمية الإنتاج')).toBeInTheDocument()
    expect(screen.getAllByText('إجمالي تكلفة الوصفة').length).toBeGreaterThan(0)
    expect(screen.getByText('وقت التحضير')).toBeInTheDocument()
    unmount()

    renderPage(<RecipeDetailPage params={params} />, 'en')
    expect(await screen.findByRole('heading', { name: 'Margherita Pizza' })).toBeInTheDocument()
    expect(screen.getByText('Yield')).toBeInTheDocument()
    expect(screen.getAllByText('Total Recipe Cost').length).toBeGreaterThan(0)
    expect(screen.getByText('Prep Time')).toBeInTheDocument()
  })

  it('translates the list of modifier groups in Arabic and keeps it in English', async () => {
    const { unmount } = renderPage(<ModifierGroupsPage />, 'ar')

    expect(await screen.findByRole('heading', { name: 'مجموعات الإضافات' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /مجموعة إضافات جديدة/ }).length).toBeGreaterThan(0)
    expect(await screen.findByText('لا توجد مجموعات إضافات بعد')).toBeInTheDocument()
    unmount()

    renderPage(<ModifierGroupsPage />, 'en')
    expect(await screen.findByRole('heading', { name: 'Modifier Groups' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /New Modifier Group/ }).length).toBeGreaterThan(0)
    expect(await screen.findByText('No modifier groups yet')).toBeInTheDocument()
  })

  it('translates the detail of a modifier group in Arabic and keeps it in English', async () => {
    const params = resolvedParams({ slug: 'test-shop', groupId: 'group-1' })
    const { unmount } = renderPage(<ModifierGroupDetailPage params={params} />, 'ar')

    expect(await screen.findByRole('heading', { name: 'Pizza Toppings' })).toBeInTheDocument()
    expect(screen.getByText('الإضافات (1)')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /إضافة إضافة/ }).length).toBeGreaterThan(0)
    expect(screen.getByText('أصناف القائمة المرتبطة (0)')).toBeInTheDocument()
    // The name of the modifier is the tenant's own; the allergen beside it is translated.
    expect(screen.getByText('Extra Cheese')).toBeInTheDocument()
    expect(screen.getByText(/الألبان/)).toBeInTheDocument()
    unmount()

    renderPage(<ModifierGroupDetailPage params={params} />, 'en')
    expect(await screen.findByRole('heading', { name: 'Pizza Toppings' })).toBeInTheDocument()
    expect(screen.getByText('Modifiers (1)')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /Add Modifier/ }).length).toBeGreaterThan(0)
    expect(screen.getByText('Associated Menu Items (0)')).toBeInTheDocument()
  })

  it('translates the reservations in Arabic and keeps them in English', async () => {
    const { unmount } = renderPage(<ReservationsPage />, 'ar')

    expect(await screen.findByRole('heading', { name: 'الحجوزات' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /حجز جديد/ })).toBeInTheDocument()
    expect(screen.getByText('الرمز')).toBeInTheDocument()
    expect(await screen.findByText('لا توجد حجوزات بعد. أنشئ أول حجز!')).toBeInTheDocument()
    unmount()

    renderPage(<ReservationsPage />, 'en')
    expect(await screen.findByRole('heading', { name: 'Reservations' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /New Reservation/ })).toBeInTheDocument()
    expect(screen.getByText('Code')).toBeInTheDocument()
    expect(await screen.findByText('No reservations yet. Create your first reservation!')).toBeInTheDocument()
  })

  it('translates the waitstaff screen in Arabic and keeps it in English', async () => {
    const { unmount } = renderPage(<WaitstaffPage />, 'ar')

    expect(await screen.findByRole('heading', { name: 'طاقم الخدمة' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /طلب جديد/ })).toBeInTheDocument()
    expect(screen.getByText('الطاولات')).toBeInTheDocument()
    // The name of the table is the tenant's own.
    expect(screen.getByText('Table 5')).toBeInTheDocument()

    // The order of the tenant is open: its card counts its items and shows
    // the total in the language of the screen.
    fireEvent.click(screen.getAllByText('Table 5')[0])
    expect(await screen.findByText(/3 أصناف/)).toBeInTheDocument()
    expect(screen.getByText(/الإجمالي/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /إضافة صنف/ })).toBeInTheDocument()

    // The tab of the orders shows the status of the order in the language of
    // the screen: the order was opened above, so its panel is already open.
    fireEvent.click(screen.getByRole('button', { name: /الطلب/ }))
    expect(await screen.findByText('مفتوح')).toBeInTheDocument()
    unmount()

    renderPage(<WaitstaffPage />, 'en')
    expect(await screen.findByRole('heading', { name: 'Waitstaff' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /New Order/ })).toBeInTheDocument()
    expect(screen.getByText('Tables')).toBeInTheDocument()
    expect(screen.getByText('Table 5')).toBeInTheDocument()

    fireEvent.click(screen.getAllByText('Table 5')[0])
    expect(await screen.findByText(/3 items/)).toBeInTheDocument()
    expect(screen.getByText(/Total:/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Add Item/ })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Orders/ }))
    expect(await screen.findByText('Open')).toBeInTheDocument()
  })

  it('translates the options of the modals in Arabic', async () => {
    const params = resolvedParams({ slug: 'test-shop', groupId: 'group-1' })
    const { unmount } = renderPage(<ModifierGroupDetailPage params={params} />, 'ar')

    // The group is loaded first: the modal of the modifier is opened from it.
    expect(await screen.findByRole('heading', { name: 'Pizza Toppings' })).toBeInTheDocument()

    // The label of an allergen is translated; the value the tenant stored
    // stays the English one.
    fireEvent.click(screen.getAllByRole('button', { name: /إضافة إضافة/ })[0])
    expect(await screen.findByRole('button', { name: 'الألبان' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'المحار' })).toBeInTheDocument()
    unmount()

    // The label of a reason of the waste is translated as well.
    renderPage(<WasteLogPage />, 'ar')
    expect(await screen.findByRole('heading', { name: 'سجل الهدر' })).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole('button', { name: /تسجيل هدر/ })[0])
    expect(await screen.findByRole('option', { name: 'منتهي الصلاحية' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'تالف' })).toBeInTheDocument()
  })

  it('books the day of the company, not the day of the browser', async () => {
    const previousTz = process.env.TZ
    // The machine of the waiter reads UTC, the company reads Asia/Kuwait.
    process.env.TZ = 'UTC'
    jest.useFakeTimers({ doNotFake: ['performance', 'nextTick', 'queueMicrotask'] })
    jest.setSystemTime(new Date('2026-12-14T21:30:00Z'))
    try {
      renderPage(<ReservationsPage />, 'en')

      fireEvent.click(await screen.findByRole('button', { name: /New Reservation/ }))
      // 21:30 UTC is already the next day in Kuwait.
      expect(await screen.findByDisplayValue('2026-12-15')).toBeInTheDocument()
    } finally {
      jest.useRealTimers()
      process.env.TZ = previousTz
    }
  })

  it('keeps the stored names of the tenant untouched in Arabic', async () => {
    const params = resolvedParams({ slug: 'test-shop', groupId: 'group-1' })
    renderPage(<ModifierGroupDetailPage params={params} />, 'ar')

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Pizza Toppings' })).toBeInTheDocument()
    })
    expect(screen.getByText('Extra Cheese')).toBeInTheDocument()
    expect(screen.getByText('MOD-001')).toBeInTheDocument()
  })
})
