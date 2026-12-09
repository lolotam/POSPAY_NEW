import { useLayoutEffect, type ReactNode } from 'react'
import { act, screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { ModifierPickerModal } from '@/components/pos/ModifierPickerModal'
import type { ModifierGroupForPOS } from '@/components/pos/types'

// jsdom lacks Web Animations API, CSS.supports, ResizeObserver, paint entries, and element geometry.
beforeAll(() => {
  Element.prototype.getAnimations = () => []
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

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function mockJsonResponse(data: ModifierGroupForPOS[]): Response {
  return {
    ok: true,
    json: async () => data,
  } as Response
}

const ITEM_A_GROUPS: ModifierGroupForPOS[] = [
  {
    id: 'group-a',
    name: 'Toppings',
    minSelections: 0,
    maxSelections: null,
    isRequired: false,
    modifiers: [
      { id: 'mod-cheese', name: 'Extra cheese', price: '0.250', isDefault: true },
    ],
  },
]

const ITEM_B_GROUPS: ModifierGroupForPOS[] = [
  {
    id: 'group-b',
    name: 'Size',
    minSelections: 1,
    maxSelections: 1,
    isRequired: true,
    modifiers: [
      { id: 'mod-large', name: 'Large', price: '0.500', isDefault: true },
    ],
  },
]

function renderModal(overrides: Partial<React.ComponentProps<typeof ModifierPickerModal>> = {}) {
  const props: React.ComponentProps<typeof ModifierPickerModal> = {
    isOpen: true,
    itemId: 'item-a',
    itemName: 'Burger',
    onClose: jest.fn(),
    onConfirm: jest.fn(),
    ...overrides,
  }

  const utils = render(
    <CompanyContextProvider value={KWD_COMPANY}>
      <ModifierPickerModal {...props} />
    </CompanyContextProvider>,
  )

  return {
    ...utils,
    props,
    rerenderModal(nextOverrides: Partial<React.ComponentProps<typeof ModifierPickerModal>>) {
      utils.rerender(
        <CompanyContextProvider value={KWD_COMPANY}>
          <ModifierPickerModal {...props} {...nextOverrides} />
        </CompanyContextProvider>,
      )
    },
  }
}

describe('ModifierPickerModal', () => {
  it('renders the Arabic copy and keeps the supplied item and modifier names as given', async () => {
    const fetchMock = jest.fn<Promise<Response>, [input: RequestInfo | URL, init?: RequestInit]>(
      () => Promise.resolve(mockJsonResponse(ITEM_A_GROUPS)),
    )
    global.fetch = fetchMock

    render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <ModifierPickerModal
          isOpen={true}
          itemId="item-a"
          itemName="Burger"
          onClose={jest.fn()}
          onConfirm={jest.fn()}
        />
      </CompanyContextProvider>,
      { locale: 'ar' },
    )

    expect(await screen.findByText('تخصيص')).toBeInTheDocument()

    // The caller-supplied item name and the tenant modifier names stay as given.
    expect(screen.getByText('Burger')).toBeInTheDocument()
    expect(await screen.findByText('Toppings')).toBeInTheDocument()
    expect(screen.getByText('Extra cheese')).toBeInTheDocument()
    expect(screen.getByText('اختياري')).toBeInTheDocument()

    expect(screen.getByRole('button', { name: 'إضافة إلى السلة' })).toBeEnabled()
    expect(screen.queryByText('Customize')).toBeNull()
    expect(screen.queryByText('Add to Cart')).toBeNull()
    expect(screen.queryByText('Optional')).toBeNull()
  })

  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
    jest.restoreAllMocks()
  })

  it('ignores a stale item A response after close and reopen for item B and confirms only B modifiers', async () => {
    const user = userEvent.setup({ delay: null })
    const deferredA = createDeferred<Response>()
    const deferredB = createDeferred<Response>()

    const fetchMock = jest.fn<Promise<Response>, [input: RequestInfo | URL, init?: RequestInit]>(
      (input) => {
        const url = String(input)
        if (url.includes('/item-a/')) return deferredA.promise
        if (url.includes('/item-b/')) return deferredB.promise
        throw new Error(`Unexpected fetch URL: ${url}`)
      },
    )
    global.fetch = fetchMock

    const { props, rerenderModal } = renderModal({
      isOpen: true,
      itemId: 'item-a',
      itemName: 'Burger',
    })

    // Close modal while item A request is still in flight, then open for item B
    rerenderModal({ isOpen: false, itemId: null, itemName: '' })
    rerenderModal({ isOpen: true, itemId: 'item-b', itemName: 'Pizza' })

    // B resolves first
    await act(async () => {
      deferredB.resolve(mockJsonResponse(ITEM_B_GROUPS))
    })

    expect(await screen.findByText('Size')).toBeInTheDocument()
    expect(screen.getByText('Large')).toBeInTheDocument()

    // Late A response arrives afterwards and must be ignored
    await act(async () => {
      deferredA.resolve(mockJsonResponse(ITEM_A_GROUPS))
      await Promise.resolve()
    })

    expect(screen.getByText('Size')).toBeInTheDocument()
    expect(screen.getByText('Large')).toBeInTheDocument()
    expect(screen.queryByText('Toppings')).not.toBeInTheDocument()
    expect(screen.queryByText('Extra cheese')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Add to Cart' }))

    expect(props.onConfirm).toHaveBeenCalledTimes(1)
    expect(props.onConfirm).toHaveBeenCalledWith([
      {
        id: 'mod-large',
        name: 'Large',
        price: 0.5,
        groupId: 'group-b',
        groupName: 'Size',
      },
    ])
  })

  it('shows only item B groups when switching directly from A while open and responses resolve A then B', async () => {
    const deferredA = createDeferred<Response>()
    const deferredB = createDeferred<Response>()

    const fetchMock = jest.fn<Promise<Response>, [input: RequestInfo | URL, init?: RequestInit]>(
      (input) => {
        const url = String(input)
        if (url.includes('/item-a/')) return deferredA.promise
        if (url.includes('/item-b/')) return deferredB.promise
        throw new Error(`Unexpected fetch URL: ${url}`)
      },
    )
    global.fetch = fetchMock

    const { rerenderModal } = renderModal({
      isOpen: true,
      itemId: 'item-a',
      itemName: 'Burger',
    })

    rerenderModal({ isOpen: true, itemId: 'item-b', itemName: 'Pizza' })

    await act(async () => {
      deferredA.resolve(mockJsonResponse(ITEM_A_GROUPS))
      await Promise.resolve()
    })

    expect(screen.queryByText('Toppings')).not.toBeInTheDocument()
    expect(screen.queryByText('Extra cheese')).not.toBeInTheDocument()

    await act(async () => {
      deferredB.resolve(mockJsonResponse(ITEM_B_GROUPS))
    })

    expect(await screen.findByText('Size')).toBeInTheDocument()
    expect(screen.getByText('Large')).toBeInTheDocument()
    expect(screen.queryByText('Toppings')).not.toBeInTheDocument()
    expect(screen.queryByText('Extra cheese')).not.toBeInTheDocument()
  })

  it('shows only item B groups when switching directly from A while open and responses resolve B then A', async () => {
    const deferredA = createDeferred<Response>()
    const deferredB = createDeferred<Response>()

    const fetchMock = jest.fn<Promise<Response>, [input: RequestInfo | URL, init?: RequestInit]>(
      (input) => {
        const url = String(input)
        if (url.includes('/item-a/')) return deferredA.promise
        if (url.includes('/item-b/')) return deferredB.promise
        throw new Error(`Unexpected fetch URL: ${url}`)
      },
    )
    global.fetch = fetchMock

    const { rerenderModal } = renderModal({
      isOpen: true,
      itemId: 'item-a',
      itemName: 'Burger',
    })

    rerenderModal({ isOpen: true, itemId: 'item-b', itemName: 'Pizza' })

    await act(async () => {
      deferredB.resolve(mockJsonResponse(ITEM_B_GROUPS))
    })

    expect(await screen.findByText('Size')).toBeInTheDocument()
    expect(screen.getByText('Large')).toBeInTheDocument()

    await act(async () => {
      deferredA.resolve(mockJsonResponse(ITEM_A_GROUPS))
      await Promise.resolve()
    })

    expect(screen.getByText('Size')).toBeInTheDocument()
    expect(screen.getByText('Large')).toBeInTheDocument()
    expect(screen.queryByText('Toppings')).not.toBeInTheDocument()
    expect(screen.queryByText('Extra cheese')).not.toBeInTheDocument()
  })

  it('keeps loading state and Confirm disabled when a late item A response arrives after close while item B is still loading', async () => {
    const deferredA = createDeferred<Response>()
    const deferredB = createDeferred<Response>()

    const fetchMock = jest.fn<Promise<Response>, [input: RequestInfo | URL, init?: RequestInit]>(
      (input) => {
        const url = String(input)
        if (url.includes('/item-a/')) return deferredA.promise
        if (url.includes('/item-b/')) return deferredB.promise
        throw new Error(`Unexpected fetch URL: ${url}`)
      },
    )
    global.fetch = fetchMock

    const { rerenderModal } = renderModal({
      isOpen: true,
      itemId: 'item-a',
      itemName: 'Burger',
    })

    // Close modal, then reopen for item B while A is still pending
    rerenderModal({ isOpen: false, itemId: null, itemName: '' })
    rerenderModal({ isOpen: true, itemId: 'item-b', itemName: 'Pizza' })

    expect(screen.getByText('Loading modifiers...')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add to Cart' })).toBeDisabled()

    // Late A response lands while B is still loading
    await act(async () => {
      deferredA.resolve(mockJsonResponse(ITEM_A_GROUPS))
      await Promise.resolve()
    })

    expect(screen.getByText('Loading modifiers...')).toBeInTheDocument()
    expect(screen.queryByText('Toppings')).not.toBeInTheDocument()
    expect(screen.queryByText('Extra cheese')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add to Cart' })).toBeDisabled()

    // Once B resolves, B's groups render and Confirm becomes enabled
    await act(async () => {
      deferredB.resolve(mockJsonResponse(ITEM_B_GROUPS))
    })

    await waitFor(() => {
      expect(screen.queryByText('Loading modifiers...')).not.toBeInTheDocument()
    })
    expect(screen.getByText('Size')).toBeInTheDocument()
    expect(screen.getByText('Large')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add to Cart' })).toBeEnabled()
  })

  it('disables Confirm while modifier groups are loading and enables it once groups arrive', async () => {
    const deferredA = createDeferred<Response>()
    const fetchMock = jest.fn<Promise<Response>, [input: RequestInfo | URL, init?: RequestInit]>(
      () => deferredA.promise,
    )
    global.fetch = fetchMock

    renderModal({ isOpen: true, itemId: 'item-a', itemName: 'Burger' })

    expect(screen.getByText('Loading modifiers...')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add to Cart' })).toBeDisabled()

    await act(async () => {
      deferredA.resolve(mockJsonResponse([]))
    })

    await waitFor(() => {
      expect(screen.queryByText('Loading modifiers...')).not.toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: 'Add to Cart' })).toBeEnabled()
  })

  it('does not log console.error when an in-flight request is aborted on close', async () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})

    const fetchMock = jest.fn<Promise<Response>, [input: RequestInfo | URL, init?: RequestInit]>(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'))
          })
        }),
    )
    global.fetch = fetchMock

    const { rerenderModal } = renderModal({
      isOpen: true,
      itemId: 'item-a',
      itemName: 'Burger',
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const signal = fetchMock.mock.calls[0][1]?.signal
    expect(signal).toBeInstanceOf(AbortSignal)
    expect(signal?.aborted).toBe(false)

    await act(async () => {
      rerenderModal({ isOpen: false, itemId: null, itemName: '' })
      await Promise.resolve()
    })

    expect(signal?.aborted).toBe(true)
    expect(consoleErrorSpy).not.toHaveBeenCalled()
  })

  it('clears previous item A modifiers and shows loading on the very first render when reopening for item B', async () => {
    const deferredA = createDeferred<Response>()
    const deferredB = createDeferred<Response>()

    const fetchMock = jest.fn<Promise<Response>, [input: RequestInfo | URL, init?: RequestInit]>(
      (input) => {
        const url = String(input)
        if (url.includes('/item-a/')) return deferredA.promise
        if (url.includes('/item-b/')) return deferredB.promise
        throw new Error(`Unexpected fetch URL: ${url}`)
      },
    )
    global.fetch = fetchMock

    function LayoutProbe({
      capture,
      onLayout,
      children,
    }: {
      capture: boolean
      onLayout: () => void
      children: ReactNode
    }) {
      useLayoutEffect(() => {
        if (capture) onLayout()
      })
      return <>{children}</>
    }

    const onClose = jest.fn()
    const onConfirm = jest.fn()
    let firstFrameSnapshot: {
      hasItemAModifier: boolean
      hasLoading: boolean
      isConfirmDisabled: boolean
      fetchCalls: number
    } | null = null

    const { rerender } = render(
      <CompanyContextProvider value={KWD_COMPANY}>
        <LayoutProbe capture={false} onLayout={() => {}}>
          <ModifierPickerModal
            isOpen={true}
            itemId="item-a"
            itemName="Burger"
            onClose={onClose}
            onConfirm={onConfirm}
          />
        </LayoutProbe>
      </CompanyContextProvider>,
    )

    await act(async () => {
      deferredA.resolve(mockJsonResponse(ITEM_A_GROUPS))
    })
    expect(await screen.findByText('Extra cheese')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add to Cart' })).toBeEnabled()

    rerender(
      <CompanyContextProvider value={KWD_COMPANY}>
        <LayoutProbe capture={false} onLayout={() => {}}>
          <ModifierPickerModal
            isOpen={false}
            itemId={null}
            itemName=""
            onClose={onClose}
            onConfirm={onConfirm}
          />
        </LayoutProbe>
      </CompanyContextProvider>,
    )

    rerender(
      <CompanyContextProvider value={KWD_COMPANY}>
        <LayoutProbe
          capture={true}
          onLayout={() => {
            if (firstFrameSnapshot !== null) return
            firstFrameSnapshot = {
              hasItemAModifier: screen.queryByText('Extra cheese') !== null,
              hasLoading: screen.queryByText('Loading modifiers...') !== null,
              isConfirmDisabled: screen.getByRole('button', { name: 'Add to Cart' }).hasAttribute('disabled'),
              fetchCalls: fetchMock.mock.calls.length,
            }
          }}
        >
          <ModifierPickerModal
            isOpen={true}
            itemId="item-b"
            itemName="Pizza"
            onClose={onClose}
            onConfirm={onConfirm}
          />
        </LayoutProbe>
      </CompanyContextProvider>,
    )

    // Pre-effect first committed frame (observed in useLayoutEffect before useEffect runs)
    expect(firstFrameSnapshot).toEqual({
      hasItemAModifier: false,
      hasLoading: true,
      isConfirmDisabled: true,
      fetchCalls: 1,
    })

    // Also verify after effects while item B is still pending
    expect(screen.queryByText('Extra cheese')).not.toBeInTheDocument()
    expect(screen.getByText('Loading modifiers...')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add to Cart' })).toBeDisabled()
  })

  it('ignores stale item A data when A resolves json() after switching to item B and B resolves', async () => {
    const user = userEvent.setup({ delay: null })
    const deferredJsonA = createDeferred<ModifierGroupForPOS[]>()
    const jsonSpyA = jest.fn(() => deferredJsonA.promise)
    const deferredB = createDeferred<Response>()

    const fetchMock = jest.fn<Promise<Response>, [input: RequestInfo | URL, init?: RequestInit]>(
      (input) => {
        const url = String(input)
        if (url.includes('/item-a/')) {
          return Promise.resolve({
            ok: true,
            json: jsonSpyA,
          } as unknown as Response)
        }
        if (url.includes('/item-b/')) return deferredB.promise
        throw new Error(`Unexpected fetch URL: ${url}`)
      },
    )
    global.fetch = fetchMock

    const { props, rerenderModal } = renderModal({
      isOpen: true,
      itemId: 'item-a',
      itemName: 'Burger',
    })

    // Wait until A's headers have resolved and it is suspended at await res.json()
    await waitFor(() => {
      expect(jsonSpyA).toHaveBeenCalledTimes(1)
    })

    // Switch to B and resolve B completely
    rerenderModal({ isOpen: true, itemId: 'item-b', itemName: 'Pizza' })
    await act(async () => {
      deferredB.resolve(mockJsonResponse(ITEM_B_GROUPS))
    })

    expect(await screen.findByText('Size')).toBeInTheDocument()
    expect(screen.getByText('Large')).toBeInTheDocument()

    // Now A's deferred json() resolves and must be ignored by the post-json() stale guard
    await act(async () => {
      deferredJsonA.resolve(ITEM_A_GROUPS)
      await Promise.resolve()
    })

    expect(screen.getByText('Size')).toBeInTheDocument()
    expect(screen.getByText('Large')).toBeInTheDocument()
    expect(screen.queryByText('Toppings')).not.toBeInTheDocument()
    expect(screen.queryByText('Extra cheese')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Add to Cart' }))
    expect(props.onConfirm).toHaveBeenCalledTimes(1)
    expect(props.onConfirm).toHaveBeenCalledWith([
      {
        id: 'mod-large',
        name: 'Large',
        price: 0.5,
        groupId: 'group-b',
        groupName: 'Size',
      },
    ])
  })

  it('clears loading state when isOpen stays true and itemId changes from pending item A to null', () => {
    const deferredA = createDeferred<Response>()
    const fetchMock = jest.fn<Promise<Response>, [input: RequestInfo | URL, init?: RequestInit]>(
      () => deferredA.promise,
    )
    global.fetch = fetchMock

    const { rerenderModal } = renderModal({
      isOpen: true,
      itemId: 'item-a',
      itemName: 'Burger',
    })

    expect(screen.getByText('Loading modifiers...')).toBeInTheDocument()

    rerenderModal({ isOpen: true, itemId: null, itemName: '' })

    expect(screen.queryByText('Loading modifiers...')).not.toBeInTheDocument()
  })
})
