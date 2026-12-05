import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl as render } from '@/test-utils/intl'
import { RegisterLayout } from '@/components/pos/RegisterLayout'

function createMatchMediaController(initialMatches: boolean) {
  let matches = initialMatches
  const listeners = new Set<(event: MediaQueryListEvent) => void>()

  const mql: MediaQueryList = {
    get matches() {
      return matches
    },
    media: '(min-width: 48rem)',
    onchange: null,
    addListener: (listener) => {
      listeners.add(listener as (event: MediaQueryListEvent) => void)
    },
    removeListener: (listener) => {
      listeners.delete(listener as (event: MediaQueryListEvent) => void)
    },
    addEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => {
      listeners.add(listener as (event: MediaQueryListEvent) => void)
    },
    removeEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => {
      listeners.delete(listener as (event: MediaQueryListEvent) => void)
    },
    dispatchEvent: () => true,
  }

  window.matchMedia = jest.fn((query: string) => {
    if (query === '(min-width: 48rem)') {
      return mql
    }
    return {
      ...mql,
      media: query,
      matches: false,
    }
  })

  return {
    setDesktop(next: boolean) {
      matches = next
      const event = { matches: next, media: '(min-width: 48rem)' } as MediaQueryListEvent
      listeners.forEach((listener) => listener(event))
      mql.onchange?.(event)
    },
  }
}

function renderSlots() {
  return {
    products: (
      <div data-testid="products-slot">
        <label htmlFor="pos-products-search">Search products</label>
        <input id="pos-products-search" type="text" />
      </div>
    ),
    cart: (
      <div data-testid="cart-slot">
        <label htmlFor="pos-cart-note">Cart note</label>
        <input id="pos-cart-note" type="text" />
      </div>
    ),
  }
}

describe('RegisterLayout', () => {
  const originalMatchMedia = window.matchMedia
  const originalGetAnimations = Element.prototype.getAnimations

  beforeEach(() => {
    if (!Element.prototype.getAnimations) {
      Element.prototype.getAnimations = () => []
    }
  })

  afterEach(() => {
    window.matchMedia = originalMatchMedia
    if (originalGetAnimations) {
      Element.prototype.getAnimations = originalGetAnimations
    } else {
      delete (Element.prototype as { getAnimations?: unknown }).getAnimations
    }
  })

  it('defaults to Products on phones, switches via click and keyboard, and preserves input identity and drafts', async () => {
    createMatchMediaController(false)
    const user = userEvent.setup()
    const slots = renderSlots()

    render(<RegisterLayout itemCount={0} products={slots.products} cart={slots.cart} />)

    const tablist = screen.getByRole('tablist', { name: 'Register views' })
    expect(tablist).toBeInTheDocument()

    const productsTab = screen.getByRole('tab', { name: 'Products' })
    const cartTab = screen.getByRole('tab', { name: 'Cart (0)' })

    expect(productsTab).toHaveAttribute('aria-selected', 'true')
    expect(cartTab).toHaveAttribute('aria-selected', 'false')
    expect(productsTab).toHaveClass('min-h-[44px]')
    expect(cartTab).toHaveClass('min-h-[44px]')

    const productsPanelId = productsTab.getAttribute('aria-controls')
    const cartPanelId = cartTab.getAttribute('aria-controls')
    expect(productsPanelId).toBeTruthy()
    expect(cartPanelId).toBeTruthy()

    const visiblePanels = screen.getAllByRole('tabpanel')
    expect(visiblePanels).toHaveLength(1)
    expect(visiblePanels[0]).toHaveAttribute('id', productsPanelId)
    expect(visiblePanels[0]).toHaveAttribute('aria-labelledby', productsTab.getAttribute('id'))

    const hiddenCartPanel = document.getElementById(cartPanelId!)
    expect(hiddenCartPanel).not.toBeNull()
    expect(hiddenCartPanel).toHaveAttribute('role', 'tabpanel')
    expect(hiddenCartPanel).toHaveAttribute('aria-labelledby', cartTab.getAttribute('id'))
    expect(hiddenCartPanel).toHaveAttribute('hidden')

    const productsInput = screen.getByLabelText('Search products') as HTMLInputElement
    expect(productsInput).toBeVisible()
    expect(screen.queryByRole('textbox', { name: 'Cart note' })).toBeNull()

    await user.type(productsInput, 'oil filter')
    expect(productsInput.value).toBe('oil filter')

    await user.click(cartTab)

    expect(cartTab).toHaveAttribute('aria-selected', 'true')
    expect(productsTab).toHaveAttribute('aria-selected', 'false')

    const activeAfterClick = screen.getAllByRole('tabpanel')
    expect(activeAfterClick).toHaveLength(1)
    expect(activeAfterClick[0]).toHaveAttribute('id', cartPanelId)
    expect(screen.queryByRole('textbox', { name: 'Search products' })).toBeNull()

    const cartInput = screen.getByLabelText('Cart note') as HTMLInputElement
    expect(cartInput).toBeVisible()
    await user.type(cartInput, 'rush order')
    expect(cartInput.value).toBe('rush order')

    cartTab.focus()
    await user.keyboard('{ArrowLeft}')

    expect(productsTab).toHaveAttribute('aria-selected', 'true')
    expect(cartTab).toHaveAttribute('aria-selected', 'false')

    const restoredProductsInput = screen.getByLabelText('Search products') as HTMLInputElement
    expect(restoredProductsInput).toBe(productsInput)
    expect(restoredProductsInput.value).toBe('oil filter')

    await user.click(cartTab)
    const restoredCartInput = screen.getByLabelText('Cart note') as HTMLInputElement
    expect(restoredCartInput).toBe(cartInput)
    expect(restoredCartInput.value).toBe('rush order')
  })

  it('updates Cart count and polite status without stealing focus or selection from Products', () => {
    createMatchMediaController(false)
    const slots = renderSlots()

    const { rerender } = render(
      <RegisterLayout itemCount={1} products={slots.products} cart={slots.cart} />,
    )

    const productsTab = screen.getByRole('tab', { name: 'Products' })
    const productsInput = screen.getByLabelText('Search products') as HTMLInputElement
    productsInput.focus()
    expect(document.activeElement).toBe(productsInput)

    const status = screen.getByRole('status')
    expect(status).toHaveAttribute('aria-live', 'polite')
    expect(status).toHaveClass('sr-only')
    expect(status).toHaveTextContent('1 item')

    rerender(<RegisterLayout itemCount={2} products={slots.products} cart={slots.cart} />)

    expect(screen.getByRole('tab', { name: 'Cart (2)' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('2 items')
    expect(document.activeElement).toBe(productsInput)
    expect(productsTab).toHaveAttribute('aria-selected', 'true')
  })

  it('renders both panes without tab semantics at md+ and preserves DOM identity across breakpoint switches', async () => {
    const media = createMatchMediaController(false)
    const user = userEvent.setup()
    const slots = renderSlots()

    const { container } = render(
      <RegisterLayout itemCount={1} products={slots.products} cart={slots.cart} />,
    )

    const productsInput = screen.getByLabelText('Search products') as HTMLInputElement
    await user.type(productsInput, 'brake pad')

    await user.click(screen.getByRole('tab', { name: 'Cart (1)' }))
    const cartInput = screen.getByLabelText('Cart note') as HTMLInputElement
    await user.type(cartInput, 'VIP customer')

    act(() => {
      media.setDesktop(true)
    })

    expect(screen.queryByRole('tablist')).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryAllByRole('tabpanel', { hidden: true })).toHaveLength(0)

    const desktopProductsInputs = screen.getAllByRole('textbox', { name: 'Search products' })
    const desktopCartInputs = screen.getAllByRole('textbox', { name: 'Cart note' })
    expect(desktopProductsInputs).toHaveLength(1)
    expect(desktopCartInputs).toHaveLength(1)
    expect(desktopProductsInputs[0]).toBe(productsInput)
    expect(desktopCartInputs[0]).toBe(cartInput)
    expect(productsInput).toBeVisible()
    expect(cartInput).toBeVisible()
    expect(productsInput.value).toBe('brake pad')
    expect(cartInput.value).toBe('VIP customer')

    const contentsWrappers = container.querySelectorAll('.contents')
    expect(contentsWrappers).toHaveLength(3)
    contentsWrappers.forEach((wrapper) => {
      expect(wrapper).not.toHaveAttribute('hidden')
      expect(wrapper).not.toHaveAttribute('inert')
      expect(wrapper).not.toHaveAttribute('role')
      expect(wrapper).not.toHaveAttribute('tabindex')
      expect(wrapper).not.toHaveAttribute('aria-labelledby')
    })

    act(() => {
      media.setDesktop(false)
    })

    expect(screen.getByRole('tablist', { name: 'Register views' })).toBeInTheDocument()
    const cartTab = screen.getByRole('tab', { name: 'Cart (1)' })
    expect(cartTab).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByLabelText('Cart note')).toBe(cartInput)
    expect(cartInput.value).toBe('VIP customer')

    await user.click(screen.getByRole('tab', { name: 'Products' }))
    expect(screen.getByLabelText('Search products')).toBe(productsInput)
    expect(productsInput.value).toBe('brake pad')
  })

  it('shows the pane holding focus when the viewport shrinks below md', () => {
    const media = createMatchMediaController(true)
    const slots = renderSlots()
    render(<RegisterLayout itemCount={1} products={slots.products} cart={slots.cart} />)

    // Desktop: focus a field in the cart while the hidden tab state is Products.
    const cartInput = screen.getByLabelText('Cart note') as HTMLInputElement
    cartInput.focus()
    expect(document.activeElement).toBe(cartInput)

    act(() => {
      media.setDesktop(false)
    })

    expect(screen.getByRole('tab', { name: 'Cart (1)' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByLabelText('Cart note')).toBe(cartInput)
    expect(cartInput).toBeVisible()
    expect(document.activeElement).toBe(cartInput)
  })

  it('moves focus from a tab to its pane when the viewport grows to md', async () => {
    const media = createMatchMediaController(false)
    const user = userEvent.setup()
    const slots = renderSlots()
    render(<RegisterLayout itemCount={1} products={slots.products} cart={slots.cart} />)

    const cartTab = screen.getByRole('tab', { name: 'Cart (1)' })
    await user.click(cartTab)
    expect(document.activeElement).toBe(cartTab)

    act(() => {
      media.setDesktop(true)
    })

    expect(screen.queryByRole('tablist')).toBeNull()
    expect(document.activeElement).toBe(screen.getByLabelText('Cart note'))
  })

  it('does not pull focus into a pane when a tab was left before the viewport grows', async () => {
    const media = createMatchMediaController(false)
    const user = userEvent.setup()
    const slots = renderSlots()
    render(<RegisterLayout itemCount={1} products={slots.products} cart={slots.cart} />)

    const cartTab = screen.getByRole('tab', { name: 'Cart (1)' })
    await user.click(cartTab)
    act(() => {
      cartTab.blur()
    })
    expect(document.activeElement).toBe(document.body)

    act(() => {
      media.setDesktop(true)
    })

    expect(document.activeElement).toBe(document.body)
  })

  it('renders the Arabic register copy and no English copy', () => {
    createMatchMediaController(false)
    const slots = renderSlots()

    render(<RegisterLayout itemCount={2} products={slots.products} cart={slots.cart} />, { locale: 'ar' })

    expect(screen.getByRole('tablist', { name: 'أقسام نقطة البيع' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'المنتجات' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'السلة (2)' })).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: 'Products' })).toBeNull()
    expect(screen.queryByRole('tab', { name: 'Cart (2)' })).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('السلة: صنفان')
    expect(screen.getByRole('status')).not.toHaveTextContent('items')
  })

  it.each([
    [0, 'السلة: لا توجد أصناف'],
    [1, 'السلة: صنف واحد'],
    [2, 'السلة: صنفان'],
    [3, 'السلة: 3 أصناف'],
    [11, 'السلة: 11 صنفاً'],
    [100, 'السلة: 100 صنف'],
  ])('renders the Arabic cart count for %i items', (itemCount, expected) => {
    createMatchMediaController(false)
    const slots = renderSlots()

    render(<RegisterLayout itemCount={itemCount} products={slots.products} cart={slots.cart} />, { locale: 'ar' })

    expect(screen.getByRole('status')).toHaveTextContent(expected)
    expect(screen.getByRole('tab', { name: `السلة (${itemCount})` })).toBeInTheDocument()
  })

  it('focuses the pane root when the pane has no focusable control', async () => {
    const media = createMatchMediaController(false)
    const user = userEvent.setup()
    render(
      <RegisterLayout
        itemCount={0}
        products={<div>Products</div>}
        cart={<div data-testid="empty-cart">Cart is empty</div>}
      />,
    )

    const cartTab = screen.getByRole('tab', { name: 'Cart (0)' })
    await user.click(cartTab)
    expect(document.activeElement).toBe(cartTab)

    act(() => {
      media.setDesktop(true)
    })

    const emptyCart = screen.getByTestId('empty-cart')
    expect(document.activeElement).toBe(emptyCart)
    expect(emptyCart).toHaveAttribute('tabindex', '-1')
  })
})
