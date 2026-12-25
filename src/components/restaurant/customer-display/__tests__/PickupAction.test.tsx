/**
 * Station 021 (T055) — jsdom behavioral tests for `PickupAction`
 * (`src/components/restaurant/customer-display/PickupAction.tsx`).
 *
 * Renders the real component with real Arabic/English `restaurant.json`
 * messages through `NextIntlClientProvider`, mocking only the effective
 * customer-display access hook and `global.fetch`.
 */
import type { ReactElement } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { NextIntlClientProvider } from 'next-intl'
import {
  CompanyContextProvider,
  type CompanyContext,
} from '@/components/providers/CompanyContextProvider'
import type { CustomerDisplayAccess } from '@/hooks/useCustomerDisplayAccess'
import type { AppLocale } from '@/i18n/config'
import arRestaurant from '../../../../../messages/ar/restaurant.json'
import enRestaurant from '../../../../../messages/en/restaurant.json'
import { PickupAction, type PickupActionProps } from '../PickupAction'

const mockAccess = jest.fn()

jest.mock('@/hooks/useCustomerDisplayAccess', () => ({
  useCustomerDisplayAccess: (orderType?: unknown) => mockAccess(orderType),
}))

const ORDER_ID = 'd4f1a2b3-5678-49ab-8cde-0123456789ef'
const ORDER_NO = 'RO-000042'
const HANDED_AT = '2026-12-22T12:30:00.000Z'

const BASE_COMPANY: CompanyContext = {
  userId: 'cashier-1',
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'restaurant',
  role: 'cashier',
  isOwner: false,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
  locale: 'en',
  timezone: 'Asia/Kuwait',
}

const ACCESS_ALLOW: CustomerDisplayAccess = {
  pending: false,
  canManage: false,
  canRecordPickup: true,
  allowedOrderTypes: ['takeaway'],
}

type RestoreFn = () => void

function patchProperty(
  target: object,
  key: PropertyKey,
  value: unknown,
  restores: RestoreFn[],
): void {
  const hadOwn = Object.prototype.hasOwnProperty.call(target, key)
  const descriptor = Object.getOwnPropertyDescriptor(target, key)
  if (descriptor && !descriptor.configurable) {
    if (!descriptor.writable || !('value' in descriptor)) return
    const previousValue = descriptor.value
    ;(target as Record<PropertyKey, unknown>)[key] = value
    restores.push(() => {
      ;(target as Record<PropertyKey, unknown>)[key] = previousValue
    })
    return
  }
  Object.defineProperty(target, key, {
    configurable: true,
    writable: true,
    enumerable: descriptor ? descriptor.enumerable : true,
    value,
  })
  restores.push(() => {
    if (hadOwn && descriptor) {
      Object.defineProperty(target, key, descriptor)
    } else {
      delete (target as Record<PropertyKey, unknown>)[key]
    }
  })
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as Response
}

function makeProps(overrides: Partial<PickupActionProps> = {}): PickupActionProps {
  return {
    orderId: ORDER_ID,
    orderNo: ORDER_NO,
    orderType: 'takeaway',
    orderStatus: 'open',
    collection: {
      available: true,
      preparationRevision: '1',
      collected: false,
      handedAt: null,
    },
    outstanding: null,
    invoiceTotal: null,
    paid: true,
    currency: 'KWD',
    paymentVerificationPending: false,
    online: true,
    onCollected: jest.fn(),
    onRefresh: jest.fn(),
    ...overrides,
  }
}

function pickupTree(
  props: PickupActionProps,
  locale: AppLocale,
  company?: Partial<CompanyContext>,
): ReactElement {
  const messages = { restaurant: locale === 'ar' ? arRestaurant : enRestaurant }
  return (
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Kuwait">
      <CompanyContextProvider value={{ ...BASE_COMPANY, locale, ...company }}>
        <PickupAction {...props} />
      </CompanyContextProvider>
    </NextIntlClientProvider>
  )
}

function renderPickup(
  props: PickupActionProps,
  options: {
    locale?: AppLocale
    access?: Partial<CustomerDisplayAccess>
    company?: Partial<CompanyContext>
  } = {},
) {
  const locale = options.locale ?? 'en'
  mockAccess.mockReturnValue({ ...ACCESS_ALLOW, ...(options.access ?? {}) })
  const result = render(pickupTree(props, locale, options.company))
  return {
    ...result,
    rerenderProps: (next: PickupActionProps) => {
      result.rerender(pickupTree(next, locale, options.company))
    },
  }
}

function headerValue(init: RequestInit | undefined, name: string): string | null {
  const headers = (init?.headers ?? {}) as Record<string, string>
  const direct = headers[name]
  if (typeof direct === 'string') return direct
  const lower = name.toLowerCase()
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower && typeof headers[key] === 'string') {
      return headers[key] ?? null
    }
  }
  return null
}

function requestInitAt(mock: jest.Mock, index: number): RequestInit | undefined {
  const call = mock.mock.calls[index] as [RequestInfo | URL, RequestInit?] | undefined
  return call?.[1]
}

describe('PickupAction (021 T055)', () => {
  const originalFetch = global.fetch
  const restoreGlobals: RestoreFn[] = []
  let popoverStyle: HTMLStyleElement | null = null
  let fetchMock: jest.Mock

  beforeAll(() => {
    // jsdom lacks popover, animation, geometry, performance, and ResizeObserver APIs used by @ui-sdk/react.
    patchProperty(HTMLElement.prototype, 'showPopover', function () {}, restoreGlobals)
    patchProperty(HTMLElement.prototype, 'hidePopover', function () {}, restoreGlobals)
    patchProperty(Element.prototype, 'getAnimations', () => [], restoreGlobals)
    patchProperty(Element.prototype, 'scrollIntoView', function () {}, restoreGlobals)
    patchProperty(
      HTMLElement.prototype,
      'checkVisibility',
      function checkVisibility(this: HTMLElement) {
        if (this.closest('[hidden]')) return false
        const style = getComputedStyle(this)
        return style.display !== 'none' && style.visibility !== 'hidden'
      },
      restoreGlobals,
    )
    patchProperty(Element.prototype, 'getClientRects', () => [] as unknown as DOMRectList, restoreGlobals)
    patchProperty(document, 'elementFromPoint', () => null, restoreGlobals)
    patchProperty(document, 'elementsFromPoint', () => [], restoreGlobals)
    const baseCss = typeof globalThis.CSS === 'object' && globalThis.CSS !== null ? globalThis.CSS : {}
    patchProperty(globalThis, 'CSS', { ...baseCss, supports: () => false }, restoreGlobals)
    if (typeof performance !== 'undefined' && typeof performance.getEntriesByType !== 'function') {
      patchProperty(performance, 'getEntriesByType', () => [], restoreGlobals)
    }
    if (typeof globalThis.ResizeObserver === 'undefined') {
      patchProperty(
        globalThis,
        'ResizeObserver',
        class {
          observe() {}
          unobserve() {}
          disconnect() {}
        },
        restoreGlobals,
      )
    }
    popoverStyle = Object.assign(document.createElement('style'), {
      textContent: '[popover] { display: block !important }',
    })
    document.head.append(popoverStyle)
  })

  afterAll(() => {
    popoverStyle?.remove()
    popoverStyle = null
    while (restoreGlobals.length > 0) {
      restoreGlobals.pop()?.()
    }
  })

  beforeEach(() => {
    mockAccess.mockReset()
    fetchMock = jest.fn(async () => jsonResponse({ error: 'unexpected fetch' }, 500))
    global.fetch = fetchMock as unknown as typeof fetch
  })

  afterEach(() => {
    cleanup()
    mockAccess.mockReset()
    global.fetch = originalFetch
  })

  it('requires explicit payment verification before enabling the pickup action', async () => {
    const user = userEvent.setup()
    renderPickup(makeProps({ outstanding: '4.250', paid: false }))

    const button = screen.getByRole('button', {
      name: enRestaurant.customerDisplay.pickup.action,
    })
    expect(button).toBeDisabled()
    expect(button.className.includes('min-h-11')).toBe(true)

    const checkbox = screen.getByRole('checkbox', {
      name: enRestaurant.customerDisplay.pickup.confirmPaymentCheck,
    })
    expect(checkbox).toHaveAttribute('aria-checked', 'false')
    const label = checkbox.closest('label')
    expect(label?.className.includes('min-h-11') ?? false).toBe(true)

    await user.click(checkbox)

    expect(checkbox).toHaveAttribute('aria-checked', 'true')
    expect(button).toBeEnabled()
    expect(button.className.includes('min-h-11')).toBe(true)
  })

  it('shows the formatted outstanding balance in a bdi, settled bill, and unpaid notice', () => {
    renderPickup(makeProps({ outstanding: '4.250', paid: false }))
    const balanceLabel = screen.getByText(enRestaurant.customerDisplay.pickup.balanceDue)
    const bdi = balanceLabel.parentElement?.querySelector('bdi')
    expect(bdi !== null && bdi !== undefined).toBe(true)
    const balanceText = bdi?.textContent ?? ''
    expect(balanceText.includes('4.250')).toBe(true)
    expect(balanceText.includes('KWD')).toBe(false)
    cleanup()

    renderPickup(makeProps({ outstanding: '0.000', paid: true }))
    expect(screen.getByText(enRestaurant.customerDisplay.pickup.billSettled)).toBeInTheDocument()
    cleanup()

    renderPickup(makeProps({ outstanding: null, paid: false }))
    expect(screen.getByText(enRestaurant.customerDisplay.pickup.unpaidNotice)).toBeInTheDocument()
  })

  it('still renders and submits pickup for an already-completed paid bill', async () => {
    const user = userEvent.setup()
    const onCollected = jest.fn()
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ pickedUp: true, handedAt: HANDED_AT, orderNo: ORDER_NO }),
    )
    renderPickup(
      makeProps({
        orderStatus: 'completed',
        paid: true,
        outstanding: '0.000',
        collection: {
          available: true,
          preparationRevision: '3',
          collected: false,
          handedAt: null,
        },
        onCollected,
      }),
    )

    const checkbox = screen.getByRole('checkbox', {
      name: enRestaurant.customerDisplay.pickup.confirmPaymentCheck,
    })
    await user.click(checkbox)
    const button = screen.getByRole('button', {
      name: enRestaurant.customerDisplay.pickup.action,
    })
    expect(button).toBeEnabled()
    await user.click(button)

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    const call = fetchMock.mock.calls[0] as [RequestInfo | URL, RequestInit]
    const rawInput = call[0]
    const url = new URL(
      typeof rawInput === 'string' ? rawInput : rawInput instanceof URL ? rawInput.toString() : rawInput.url,
      'http://localhost',
    )
    expect(url.pathname).toBe(`/api/restaurant-orders/${ORDER_ID}/picked-up`)
    expect(String(call[1].method ?? '').toUpperCase()).toBe('POST')
    const key = headerValue(call[1], 'Idempotency-Key')
    expect(typeof key === 'string' && key.length > 0).toBe(true)
    expect(JSON.parse(String(call[1].body))).toEqual({
      expectedPreparationRevision: '3',
      paymentChecked: true,
    })

    const status = await screen.findByRole('status')
    expect(status.textContent?.includes(enRestaurant.customerDisplay.pickup.success) ?? false)
      .toBe(true)
    expect(status.textContent?.includes(ORDER_NO) ?? false).toBe(true)
    expect(onCollected).toHaveBeenCalledTimes(1)
    const result = onCollected.mock.calls[0]?.[0] as
      | { pickedUp?: unknown; orderNo?: unknown }
      | undefined
    expect(result?.pickedUp === true && result?.orderNo === ORDER_NO).toBe(true)
  })

  it('reuses the identical Idempotency-Key across a transport retry', async () => {
    const user = userEvent.setup()
    const onCollected = jest.fn()
    fetchMock.mockRejectedValueOnce(new Error('network down'))
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ pickedUp: true, handedAt: HANDED_AT, orderNo: ORDER_NO }),
    )
    renderPickup(
      makeProps({
        collection: {
          available: true,
          preparationRevision: '4',
          collected: false,
          handedAt: null,
        },
        onCollected,
      }),
    )

    await user.click(screen.getByRole('checkbox', {
      name: enRestaurant.customerDisplay.pickup.confirmPaymentCheck,
    }))
    const button = screen.getByRole('button', {
      name: enRestaurant.customerDisplay.pickup.action,
    })
    await user.click(button)

    const alert = await screen.findByRole('alert')
    expect(
      alert.textContent?.includes(enRestaurant.customerDisplay.pickup.retryNotice) ?? false,
    ).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const retryButton = screen.getByRole('button', {
      name: enRestaurant.customerDisplay.pickup.action,
    })
    expect(retryButton).toBeEnabled()
    await user.click(retryButton)

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    const firstKey = headerValue(requestInitAt(fetchMock, 0), 'Idempotency-Key')
    const secondKey = headerValue(requestInitAt(fetchMock, 1), 'Idempotency-Key')
    expect(
      typeof firstKey === 'string' && firstKey.length > 0 && firstKey === secondKey,
    ).toBe(true)
    expect(await screen.findByText(enRestaurant.customerDisplay.pickup.success)).toBeInTheDocument()
    expect(onCollected).toHaveBeenCalledTimes(1)
  })

  it('preserves the Idempotency-Key and shows the retry notice when a 200 response body stream fails', async () => {
    const user = userEvent.setup()
    const onCollected = jest.fn()
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => {
        throw new Error('response stream dropped')
      },
      text: async () => {
        throw new Error('response stream dropped')
      },
    } as unknown as Response)
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ pickedUp: true, handedAt: HANDED_AT, orderNo: ORDER_NO }),
    )
    renderPickup(
      makeProps({
        collection: {
          available: true,
          preparationRevision: '6',
          collected: false,
          handedAt: null,
        },
        onCollected,
      }),
    )

    await user.click(screen.getByRole('checkbox', {
      name: enRestaurant.customerDisplay.pickup.confirmPaymentCheck,
    }))
    await user.click(screen.getByRole('button', {
      name: enRestaurant.customerDisplay.pickup.action,
    }))

    const alert = await screen.findByRole('alert')
    expect(
      alert.textContent?.includes(enRestaurant.customerDisplay.pickup.retryNotice) ?? false,
    ).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const retryButton = screen.getByRole('button', {
      name: enRestaurant.customerDisplay.pickup.action,
    })
    expect(retryButton).toBeEnabled()
    await user.click(retryButton)

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    const firstKey = headerValue(requestInitAt(fetchMock, 0), 'Idempotency-Key')
    const secondKey = headerValue(requestInitAt(fetchMock, 1), 'Idempotency-Key')
    expect(
      typeof firstKey === 'string' && firstKey.length > 0 && firstKey === secondKey,
    ).toBe(true)
    expect(await screen.findByText(enRestaurant.customerDisplay.pickup.success)).toBeInTheDocument()
    expect(onCollected).toHaveBeenCalledTimes(1)
  })

  it('disables pickup controls and issues no fetch while offline', async () => {
    const user = userEvent.setup()
    renderPickup(makeProps({ online: false }))

    expect(
      screen.getByText(enRestaurant.customerDisplay.pickup.offlineDisabled),
    ).toBeInTheDocument()
    const button = screen.getByRole('button', {
      name: enRestaurant.customerDisplay.pickup.action,
    })
    const checkbox = screen.getByRole('checkbox', {
      name: enRestaurant.customerDisplay.pickup.confirmPaymentCheck,
    })
    expect(button).toBeDisabled()
    expect(
      checkbox.hasAttribute('disabled') || checkbox.getAttribute('aria-disabled') === 'true',
    ).toBe(true)

    await user.click(button)
    fireEvent.click(button)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('shows PAYMENT_VERIFICATION_PENDING and disables pickup with zero fetch calls', async () => {
    const first = renderPickup(
      makeProps({
        paymentVerificationPending: true,
        collection: {
          available: false,
          preparationRevision: '1',
          collected: false,
          handedAt: null,
        },
      }),
    )
    expect(
      screen.getByText(enRestaurant.customerDisplay.errors.PAYMENT_VERIFICATION_PENDING),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: enRestaurant.customerDisplay.pickup.action }),
    ).toBeNull()
    first.unmount()

    renderPickup(
      makeProps({
        paymentVerificationPending: true,
        collection: {
          available: true,
          preparationRevision: '1',
          collected: false,
          handedAt: null,
        },
      }),
    )
    const alert = screen.getByRole('alert')
    expect(
      alert.textContent?.includes(
        enRestaurant.customerDisplay.errors.PAYMENT_VERIFICATION_PENDING,
      ) ?? false,
    ).toBe(true)
    const button = screen.getByRole('button', {
      name: enRestaurant.customerDisplay.pickup.action,
    })
    const checkbox = screen.getByRole('checkbox', {
      name: enRestaurant.customerDisplay.pickup.confirmPaymentCheck,
    })
    expect(button).toBeDisabled()
    expect(
      checkbox.hasAttribute('disabled') || checkbox.getAttribute('aria-disabled') === 'true',
    ).toBe(true)

    fireEvent.click(button)
    fireEvent.click(checkbox)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('recovers from a preparation conflict by refreshing and rotating the idempotency key for the new revision', async () => {
    const user = userEvent.setup()
    const onRefresh = jest.fn()
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          status: 409,
          code: 'CUSTOMER_DISPLAY_PREPARATION_CHANGED',
          error: 'CUSTOMER_DISPLAY_PREPARATION_CHANGED',
        },
        409,
      ),
    )
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ pickedUp: true, handedAt: HANDED_AT, orderNo: ORDER_NO }),
    )
    const baseProps = makeProps({
      collection: {
        available: true,
        preparationRevision: '1',
        collected: false,
        handedAt: null,
      },
      onRefresh,
    })
    const rendered = renderPickup(baseProps)

    await user.click(screen.getByRole('checkbox', {
      name: enRestaurant.customerDisplay.pickup.confirmPaymentCheck,
    }))
    await user.click(screen.getByRole('button', {
      name: enRestaurant.customerDisplay.pickup.action,
    }))

    const alert = await screen.findByRole('alert')
    expect(
      alert.textContent?.includes(
        enRestaurant.customerDisplay.errors.CUSTOMER_DISPLAY_PREPARATION_CHANGED,
      ) ?? false,
    ).toBe(true)
    const refreshButton = within(alert).getByRole('button', {
      name: enRestaurant.customerDisplay.pickup.refreshState,
    })
    await user.click(refreshButton)
    expect(onRefresh).toHaveBeenCalledTimes(1)

    rendered.rerenderProps({
      ...baseProps,
      collection: {
        available: true,
        preparationRevision: '2',
        collected: false,
        handedAt: null,
      },
    })
    const checkboxAfter = screen.getByRole('checkbox', {
      name: enRestaurant.customerDisplay.pickup.confirmPaymentCheck,
    })
    await waitFor(() => expect(checkboxAfter).toHaveAttribute('aria-checked', 'false'))
    expect(screen.queryByRole('alert')).toBeNull()

    await user.click(checkboxAfter)
    await user.click(screen.getByRole('button', {
      name: enRestaurant.customerDisplay.pickup.action,
    }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))

    const firstKey = headerValue(requestInitAt(fetchMock, 0), 'Idempotency-Key')
    const secondKey = headerValue(requestInitAt(fetchMock, 1), 'Idempotency-Key')
    expect(
      typeof firstKey === 'string'
        && firstKey.length > 0
        && typeof secondKey === 'string'
        && secondKey.length > 0
        && firstKey !== secondKey,
    ).toBe(true)
    expect(JSON.parse(String(requestInitAt(fetchMock, 1)?.body))).toEqual({
      expectedPreparationRevision: '2',
      paymentChecked: true,
    })
    expect(await screen.findByText(enRestaurant.customerDisplay.pickup.success)).toBeInTheDocument()
  })

  it('keeps the pending payment warning visible on an already-collected order and omits the unpaid notice when the paid state is withheld', () => {
    renderPickup(
      makeProps({
        paymentVerificationPending: true,
        collection: {
          available: false,
          preparationRevision: '5',
          collected: true,
          handedAt: HANDED_AT,
        },
      }),
    )
    expect(screen.getByText(enRestaurant.customerDisplay.pickup.alreadyCollected)).toBeInTheDocument()
    expect(
      screen.getByText(enRestaurant.customerDisplay.errors.PAYMENT_VERIFICATION_PENDING),
    ).toBeInTheDocument()
    cleanup()

    renderPickup(makeProps({ outstanding: null, paid: undefined }))
    expect(screen.queryByText(enRestaurant.customerDisplay.pickup.unpaidNotice)).toBeNull()
    expect(screen.queryByText(enRestaurant.customerDisplay.pickup.billSettled)).toBeNull()
  })

  it('renders read-only already-collected status with a Gregorian timestamp even without pickup authority', () => {
    renderPickup(
      makeProps({
        orderNo: ORDER_NO,
        collection: {
          available: false,
          preparationRevision: '5',
          collected: true,
          handedAt: HANDED_AT,
        },
      }),
      { access: { canRecordPickup: false, pending: false } },
    )

    const status = screen.getByRole('status')
    const text = status.textContent ?? ''
    expect(text.includes(enRestaurant.customerDisplay.pickup.alreadyCollected)).toBe(true)
    expect(text.includes(enRestaurant.customerDisplay.pickup.handedAt)).toBe(true)
    expect(text.includes(enRestaurant.customerDisplay.pickup.collectedByCashier)).toBe(false)
    expect(text.includes(ORDER_NO)).toBe(true)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByRole('checkbox')).toBeNull()

    const timestampBdi = Array.from(status.querySelectorAll('bdi')).find(element =>
      (element.textContent ?? '').includes('2026'),
    )
    expect(timestampBdi !== undefined).toBe(true)
    const timestampText = timestampBdi?.textContent ?? ''
    expect(timestampText.includes('2026')).toBe(true)
    expect(timestampText.includes('٢٠٢٦')).toBe(false)
  })

  it.each<{
    label: string
    access: Partial<CustomerDisplayAccess>
  }>([
    { label: 'no pickup authority', access: { canRecordPickup: false, pending: false } },
    { label: 'pending access', access: { canRecordPickup: true, pending: true } },
  ])('renders nothing and makes no fetch when $label on an uncollected order', ({ access }) => {
    const { container } = renderPickup(makeProps(), { access })
    expect(container.textContent).toBe('')
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each<AppLocale>(['ar', 'en'])(
    'renders complete %s translations without missing-key artifacts',
    locale => {
      const pickup = locale === 'ar'
        ? arRestaurant.customerDisplay.pickup
        : enRestaurant.customerDisplay.pickup
      const errors = locale === 'ar'
        ? arRestaurant.customerDisplay.errors
        : enRestaurant.customerDisplay.errors

      const { container, unmount } = renderPickup(
        makeProps({ outstanding: '4.250', paid: false }),
        { locale },
      )
      const text = container.textContent ?? ''
      expect(text.includes(pickup.title)).toBe(true)
      expect(text.includes(pickup.action)).toBe(true)
      expect(text.includes(pickup.confirmPaymentCheck)).toBe(true)
      expect(text.includes(pickup.balanceDue)).toBe(true)
      expect(text.includes('4.250')).toBe(true)
      expect(
        text.includes('customerDisplay.') || text.includes('pickup.') || text.includes('errors.'),
      ).toBe(false)
      unmount()

      const collected = renderPickup(
        makeProps({
          orderNo: ORDER_NO,
          collection: {
            available: false,
            preparationRevision: '5',
            collected: true,
            handedAt: HANDED_AT,
          },
        }),
        { locale },
      )
      const collectedText = collected.container.textContent ?? ''
      expect(collectedText.includes(pickup.alreadyCollected)).toBe(true)
      expect(collectedText.includes(pickup.collectedByCashier)).toBe(false)
      expect(
        collectedText.includes('customerDisplay.')
          || collectedText.includes('pickup.')
          || collectedText.includes('errors.'),
      ).toBe(false)
      cleanup()

      renderPickup(
        makeProps({
          paymentVerificationPending: true,
          collection: {
            available: true,
            preparationRevision: '1',
            collected: false,
            handedAt: null,
          },
        }),
        { locale },
      )
      const pendingText = screen.getByRole('alert').textContent ?? ''
      expect(pendingText.includes(errors.PAYMENT_VERIFICATION_PENDING)).toBe(true)
      expect(
        pendingText.includes('customerDisplay.') || pendingText.includes('errors.'),
      ).toBe(false)
    },
  )
})
