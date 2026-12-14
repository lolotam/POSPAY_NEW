import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createAgent } from '@ui-sdk/react/agent'
import { useState } from 'react'
import { PrintPreview } from '@/components/print/PrintPreview'
import { ReceiptTemplate } from '@/components/print/templates/ReceiptTemplate'
import { usePrintFormatting } from '@/components/print/print-formatting'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { IntlTestProvider, renderWithIntl } from '@/test-utils/intl'
import { DEFAULT_PRINT_SETTINGS } from '@/lib/print/types'
import { toast } from '@/components/ui/toast'

jest.mock('@/components/ui/toast', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
    warning: jest.fn(),
    info: jest.fn(),
  },
}))

const mockToastError = toast.error as jest.Mock
const agent = createAgent()

beforeAll(() => {
  Object.assign(CSS, { supports: () => false })
  Element.prototype.scrollIntoView = jest.fn()
  HTMLElement.prototype.checkVisibility = function () {
    return !this.closest('[hidden]') && getComputedStyle(this).display !== 'none'
  }
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

const CONFLICT_MESSAGE =
  'Print settings were changed by someone else. Reload to see the latest settings.'

/** The sentence the adapter shows for a conflict, in the two languages. */
const CONFLICT_SENTENCE = {
  en: 'This record was changed by someone else. Refresh and try again.',
  ar: 'تم تعديل هذا السجل من مستخدم آخر. يرجى التحديث والمحاولة مرة أخرى.',
}

const SERVER_FAILURE_SENTENCE = {
  en: 'Something went wrong on the server. Please try again.',
  ar: 'حدث خطأ في الخادم. يرجى المحاولة مرة أخرى.',
}

function mockJsonResponse(
  body: unknown,
  init?: { status?: number; updatedAt?: string | null }
): Response {
  const status = init?.status ?? 200
  const updatedAt = init?.updatedAt ?? null
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name: string) =>
        name.toLowerCase() === 'x-settings-updated-at' ? updatedAt : null,
    } as unknown as Headers,
    json: async () => body,
  } as Response
}

async function flushMicrotasks() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe('PrintPreview optimistic concurrency', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers({ doNotFake: ['performance'] })
  })

  afterEach(() => {
    jest.useRealTimers()
    global.fetch = originalFetch
  })

  it('loads settings on open and autosaves after 500 ms with expectedUpdatedAt from load', async () => {
    const u0 = '2026-12-05T01:00:00.000Z'
    const u1 = '2026-12-05T01:05:00.000Z'

    const fetchMock = jest.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (!init?.method || init.method === 'GET') {
        return mockJsonResponse(DEFAULT_PRINT_SETTINGS, { status: 200, updatedAt: u0 })
      }
      return mockJsonResponse(DEFAULT_PRINT_SETTINGS, { status: 200, updatedAt: u1 })
    })
    global.fetch = fetchMock as unknown as typeof fetch

    renderWithIntl(
      <PrintPreview
        isOpen={true}
        onClose={jest.fn()}
        documentType="receipt"
        title="Test Receipt"
      >
        <div>Preview Content</div>
      </PrintPreview>
    )

    await flushMicrotasks()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith('/api/print-settings')

    fireEvent.click(screen.getByLabelText('Toggle print settings'))
    fireEvent.click(screen.getByLabelText('Increase copies'))

    // Before 500 ms, PUT has not fired yet
    await act(async () => {
      jest.advanceTimersByTime(499)
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // At 500 ms, autosave sends PUT directly (no extra GET) with only receipt and expectedUpdatedAt = u0
    await act(async () => {
      jest.advanceTimersByTime(1)
    })
    await flushMicrotasks()

    const getCalls = fetchMock.mock.calls.filter(([, init]) => !init?.method || init.method === 'GET')
    expect(getCalls).toHaveLength(1)

    const putCalls = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')
    expect(putCalls).toHaveLength(1)
    const sentBody = JSON.parse(putCalls[0][1]!.body as string)
    expect(Object.keys(sentBody).sort()).toEqual(['expectedUpdatedAt', 'receipt'])
    expect(sentBody.expectedUpdatedAt).toBe(u0)
    expect(sentBody.receipt.copies).toBe(2)
  })

  it('shows the conflict of the adapter and reloads settings on 409 without retrying PUT', async () => {
    const u0 = '2026-12-05T01:00:00.000Z'
    const u1 = '2026-12-05T01:05:00.000Z'
    const reloadedSettings = {
      ...DEFAULT_PRINT_SETTINGS,
      receipt: {
        ...DEFAULT_PRINT_SETTINGS.receipt,
        copies: 4,
      },
    }

    let getCount = 0
    const fetchMock = jest.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (!init?.method || init.method === 'GET') {
        getCount += 1
        // 1st GET: dialog open; 2nd GET: reload after 409
        if (getCount === 1) {
          return mockJsonResponse(DEFAULT_PRINT_SETTINGS, { status: 200, updatedAt: u0 })
        }
        return mockJsonResponse(reloadedSettings, { status: 200, updatedAt: u1 })
      }
      return mockJsonResponse(
        { error: CONFLICT_MESSAGE, updatedAt: u1 },
        { status: 409 }
      )
    })
    global.fetch = fetchMock as unknown as typeof fetch

    renderWithIntl(
      <PrintPreview
        isOpen={true}
        onClose={jest.fn()}
        documentType="receipt"
        title="Test Receipt"
      >
        <div>Preview Content</div>
      </PrintPreview>
    )

    await flushMicrotasks()

    fireEvent.click(screen.getByLabelText('Toggle print settings'))
    fireEvent.click(screen.getByLabelText('Increase copies'))

    await act(async () => {
      jest.advanceTimersByTime(500)
    })
    await flushMicrotasks()

    // The sentence of the server is never shown: the adapter shows its own.
    expect(mockToastError).toHaveBeenCalledWith(CONFLICT_SENTENCE.en)
    expect(mockToastError).not.toHaveBeenCalledWith(CONFLICT_MESSAGE)

    // Reload GET ran after the 409 PUT, and no retry PUT was sent
    const putCalls = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')
    expect(putCalls).toHaveLength(1)
    expect(getCount).toBe(2)

    // Dialog now reflects reloaded copies = 4
    expect(screen.getByLabelText('Copies')).toHaveValue(4)

    // Advance timers further to confirm no automatic retry PUT happens
    await act(async () => {
      jest.advanceTimersByTime(2000)
    })
    await flushMicrotasks()
    const putCallsAfter = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')
    expect(putCallsAfter).toHaveLength(1)
  })

  it('shows the conflict of the adapter in Arabic', async () => {
    const fetchMock = jest.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (!init?.method || init.method === 'GET') {
        return mockJsonResponse(DEFAULT_PRINT_SETTINGS, { status: 200 })
      }
      return mockJsonResponse({ error: CONFLICT_MESSAGE }, { status: 409 })
    })
    global.fetch = fetchMock as unknown as typeof fetch

    renderWithIntl(
      <PrintPreview
        isOpen={true}
        onClose={jest.fn()}
        documentType="receipt"
        title="إيصال تجريبي"
      >
        <div>محتوى المعاينة</div>
      </PrintPreview>,
      { locale: 'ar' }
    )

    await flushMicrotasks()

    fireEvent.click(screen.getByLabelText('إظهار أو إخفاء إعدادات الطباعة'))
    fireEvent.click(screen.getByLabelText('زيادة عدد النسخ'))

    await act(async () => {
      jest.advanceTimersByTime(500)
    })
    await flushMicrotasks()

    expect(mockToastError).toHaveBeenCalledWith(CONFLICT_SENTENCE.ar)
    expect(mockToastError).not.toHaveBeenCalledWith(CONFLICT_MESSAGE)
  })

  it('sends the updatedAt returned by a 200 save on the next autosave', async () => {
    const u0 = '2026-12-05T01:00:00.000Z'
    const u1 = '2026-12-05T01:05:00.000Z'
    const u2 = '2026-12-05T01:10:00.000Z'

    let putCount = 0
    const fetchMock = jest.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (!init?.method || init.method === 'GET') {
        return mockJsonResponse(DEFAULT_PRINT_SETTINGS, { status: 200, updatedAt: u0 })
      }
      putCount += 1
      return mockJsonResponse(DEFAULT_PRINT_SETTINGS, {
        status: 200,
        updatedAt: putCount === 1 ? u1 : u2,
      })
    })
    global.fetch = fetchMock as unknown as typeof fetch

    renderWithIntl(
      <PrintPreview
        isOpen={true}
        onClose={jest.fn()}
        documentType="receipt"
        title="Test Receipt"
      >
        <div>Preview Content</div>
      </PrintPreview>
    )

    await flushMicrotasks()

    fireEvent.click(screen.getByLabelText('Toggle print settings'))
    fireEvent.click(screen.getByLabelText('Increase copies'))

    await act(async () => {
      jest.advanceTimersByTime(500)
    })
    await flushMicrotasks()

    // Trigger a second edit and wait 500 ms
    fireEvent.click(screen.getByLabelText('Increase copies'))
    await act(async () => {
      jest.advanceTimersByTime(500)
    })
    await flushMicrotasks()

    const putCalls = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')
    expect(putCalls).toHaveLength(2)
    expect(JSON.parse(putCalls[0][1]!.body as string).expectedUpdatedAt).toBe(u0)
    expect(JSON.parse(putCalls[1][1]!.body as string).expectedUpdatedAt).toBe(u1)
  })

  it('queues edits made while a PUT is in flight and sends the latest after it resolves with its returned token (T5)', async () => {
    const u0 = '2026-12-05T01:00:00.000Z'
    const u1 = '2026-12-05T01:05:00.000Z'
    const u2 = '2026-12-05T01:10:00.000Z'

    let resolveFirstPut: ((res: Response) => void) | null = null
    let putCount = 0
    const fetchMock = jest.fn((_url: RequestInfo | URL, init?: RequestInit) => {
      if (!init?.method || init.method === 'GET') {
        return Promise.resolve(mockJsonResponse(DEFAULT_PRINT_SETTINGS, { status: 200, updatedAt: u0 }))
      }
      putCount += 1
      if (putCount === 1) {
        return new Promise<Response>((resolve) => {
          resolveFirstPut = resolve
        })
      }
      return Promise.resolve(mockJsonResponse(DEFAULT_PRINT_SETTINGS, { status: 200, updatedAt: u2 }))
    })
    global.fetch = fetchMock as unknown as typeof fetch

    renderWithIntl(
      <PrintPreview
        isOpen={true}
        onClose={jest.fn()}
        documentType="receipt"
        title="Test Receipt"
      >
        <div>Preview Content</div>
      </PrintPreview>
    )

    await flushMicrotasks()

    fireEvent.click(screen.getByLabelText('Toggle print settings'))
    fireEvent.click(screen.getByLabelText('Increase copies')) // copies = 2

    await act(async () => {
      jest.advanceTimersByTime(500)
    })
    await flushMicrotasks()

    // First PUT is in flight
    expect(putCount).toBe(1)

    // Two quick edits while the first PUT is in flight
    fireEvent.click(screen.getByLabelText('Increase copies')) // copies = 3
    fireEvent.click(screen.getByLabelText('Increase copies')) // copies = 4

    await act(async () => {
      jest.advanceTimersByTime(500)
    })
    await flushMicrotasks()

    // Second PUT must wait until the first resolves
    expect(putCount).toBe(1)

    // Resolve first PUT with u1 -> queued edit (copies = 4) sends immediately with u1
    await act(async () => {
      resolveFirstPut!(mockJsonResponse(DEFAULT_PRINT_SETTINGS, { status: 200, updatedAt: u1 }))
      await Promise.resolve()
    })
    await flushMicrotasks()

    expect(putCount).toBe(2)
    const getCalls = fetchMock.mock.calls.filter(([, init]) => !init?.method || init.method === 'GET')
    expect(getCalls).toHaveLength(1)

    const putCalls = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')
    const firstBody = JSON.parse(putCalls[0][1]!.body as string)
    const secondBody = JSON.parse(putCalls[1][1]!.body as string)
    expect(Object.keys(firstBody).sort()).toEqual(['expectedUpdatedAt', 'receipt'])
    expect(firstBody.receipt.copies).toBe(2)
    expect(firstBody.expectedUpdatedAt).toBe(u0)
    expect(Object.keys(secondBody).sort()).toEqual(['expectedUpdatedAt', 'receipt'])
    expect(secondBody.receipt.copies).toBe(4)
    expect(secondBody.expectedUpdatedAt).toBe(u1)
  })

  it('drops any queued edit when the in-flight PUT returns 409, shows the conflict of the adapter, and reloads (T5)', async () => {
    const u0 = '2026-12-05T01:00:00.000Z'
    const u1 = '2026-12-05T01:05:00.000Z'
    const reloadedSettings = {
      ...DEFAULT_PRINT_SETTINGS,
      receipt: {
        ...DEFAULT_PRINT_SETTINGS.receipt,
        copies: 6,
      },
    }

    let resolveFirstPut: ((res: Response) => void) | null = null
    let getCount = 0
    let putCount = 0
    const fetchMock = jest.fn((_url: RequestInfo | URL, init?: RequestInit) => {
      if (!init?.method || init.method === 'GET') {
        getCount += 1
        if (getCount === 1) {
          return Promise.resolve(mockJsonResponse(DEFAULT_PRINT_SETTINGS, { status: 200, updatedAt: u0 }))
        }
        return Promise.resolve(mockJsonResponse(reloadedSettings, { status: 200, updatedAt: u1 }))
      }
      putCount += 1
      return new Promise<Response>((resolve) => {
        resolveFirstPut = resolve
      })
    })
    global.fetch = fetchMock as unknown as typeof fetch

    renderWithIntl(
      <PrintPreview
        isOpen={true}
        onClose={jest.fn()}
        documentType="receipt"
        title="Test Receipt"
      >
        <div>Preview Content</div>
      </PrintPreview>
    )

    await flushMicrotasks()

    fireEvent.click(screen.getByLabelText('Toggle print settings'))
    fireEvent.click(screen.getByLabelText('Increase copies')) // copies = 2

    await act(async () => {
      jest.advanceTimersByTime(500)
    })
    await flushMicrotasks()
    expect(putCount).toBe(1)

    // Queue another edit while first PUT is in flight
    fireEvent.click(screen.getByLabelText('Increase copies')) // copies = 3
    await act(async () => {
      jest.advanceTimersByTime(500)
    })
    await flushMicrotasks()

    // First PUT rejects with 409
    await act(async () => {
      resolveFirstPut!(mockJsonResponse({ error: CONFLICT_MESSAGE, updatedAt: u1 }, { status: 409 }))
      await Promise.resolve()
    })
    await flushMicrotasks()

    expect(mockToastError).toHaveBeenCalledWith(CONFLICT_SENTENCE.en)
    expect(getCount).toBe(2)
    expect(screen.getByLabelText('Copies')).toHaveValue(6)

    // Advance timers to verify the queued edit is never sent
    await act(async () => {
      jest.advanceTimersByTime(2000)
    })
    await flushMicrotasks()
    expect(putCount).toBe(1)
  })

  it('shows the failure of the reload and preserves the stale token when reload after 409 fails', async () => {
    const u0 = 'none'
    const u1 = '2026-12-05T01:05:00.000Z'

    let getCount = 0
    const fetchMock = jest.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (!init?.method || init.method === 'GET') {
        getCount += 1
        if (getCount === 1) {
          return mockJsonResponse(DEFAULT_PRINT_SETTINGS, { status: 200, updatedAt: u0 })
        }
        return mockJsonResponse({ error: 'Server error' }, { status: 500 })
      }
      return mockJsonResponse({ error: CONFLICT_MESSAGE, updatedAt: u1 }, { status: 409 })
    })
    global.fetch = fetchMock as unknown as typeof fetch

    renderWithIntl(
      <PrintPreview
        isOpen={true}
        onClose={jest.fn()}
        documentType="receipt"
        title="Test Receipt"
      >
        <div>Preview Content</div>
      </PrintPreview>
    )

    await flushMicrotasks()

    fireEvent.click(screen.getByLabelText('Toggle print settings'))
    fireEvent.click(screen.getByLabelText('Increase copies'))

    await act(async () => {
      jest.advanceTimersByTime(500)
    })
    await flushMicrotasks()

    expect(mockToastError).toHaveBeenCalledWith(CONFLICT_SENTENCE.en)
    expect(mockToastError).toHaveBeenCalledWith(SERVER_FAILURE_SENTENCE.en)

    // Next edit still sends the old 'none' token rather than overwriting
    fireEvent.click(screen.getByLabelText('Increase copies'))
    await act(async () => {
      jest.advanceTimersByTime(500)
    })
    await flushMicrotasks()

    const putCalls = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')
    expect(putCalls).toHaveLength(2)
    expect(JSON.parse(putCalls[0][1]!.body as string).expectedUpdatedAt).toBe('none')
    expect(JSON.parse(putCalls[1][1]!.body as string).expectedUpdatedAt).toBe('none')
  })
})

describe('the language of the printed document', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = jest.fn(async () =>
      mockJsonResponse(DEFAULT_PRINT_SETTINGS, { status: 200 })
    ) as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('keeps the document and its title in the language the preview was opened in', async () => {
    const { rerender } = render(
      <IntlTestProvider locale="ar">
        <PrintPreview
          isOpen={false}
          onClose={jest.fn()}
          documentType="work_order"
          title="أمر عمل WO-1"
          locale="ar"
        >
          <div>محتوى المستند</div>
        </PrintPreview>
      </IntlTestProvider>
    )

    // The preview opens in Arabic.
    rerender(
      <IntlTestProvider locale="ar">
        <PrintPreview
          isOpen={true}
          onClose={jest.fn()}
          documentType="work_order"
          title="أمر عمل WO-1"
          locale="ar"
        >
          <div>محتوى المستند</div>
        </PrintPreview>
      </IntlTestProvider>
    )
    await flushMicrotasks()

    expect(screen.getByText(/معاينة الطباعة/)).toBeInTheDocument()
    expect(screen.getByText(/أمر عمل WO-1/)).toBeInTheDocument()

    // The page changes its language while the preview stays open.
    rerender(
      <IntlTestProvider locale="en">
        <PrintPreview
          isOpen={true}
          onClose={jest.fn()}
          documentType="work_order"
          title="Work Order WO-1"
          locale="ar"
        >
          <div>محتوى المستند</div>
        </PrintPreview>
      </IntlTestProvider>
    )
    await flushMicrotasks()

    // The document and its title keep the language of the open preview.
    expect(screen.getByText(/معاينة الطباعة/)).toBeInTheDocument()
    expect(screen.queryByText(/Print Preview/)).not.toBeInTheDocument()
    expect(screen.getByText(/أمر عمل WO-1/)).toBeInTheDocument()
    expect(screen.queryByText(/Work Order WO-1/)).not.toBeInTheDocument()
  })

  it('adopts the new language when the preview is closed and opened again', async () => {
    const { rerender } = render(
      <IntlTestProvider locale="ar">
        <PrintPreview
          isOpen={true}
          onClose={jest.fn()}
          documentType="work_order"
          title="أمر عمل WO-1"
          locale="ar"
        >
          <div>محتوى المستند</div>
        </PrintPreview>
      </IntlTestProvider>
    )
    await flushMicrotasks()

    expect(screen.getByText(/معاينة الطباعة/)).toBeInTheDocument()

    // The preview closes and the page changes its language.
    rerender(
      <IntlTestProvider locale="en">
        <PrintPreview
          isOpen={false}
          onClose={jest.fn()}
          documentType="work_order"
          title="Work Order WO-1"
          locale="en"
        >
          <div>محتوى المستند</div>
        </PrintPreview>
      </IntlTestProvider>
    )
    await flushMicrotasks()

    expect(screen.queryByText(/معاينة الطباعة/)).not.toBeInTheDocument()

    // The preview opens again in the new language.
    rerender(
      <IntlTestProvider locale="en">
        <PrintPreview
          isOpen={true}
          onClose={jest.fn()}
          documentType="work_order"
          title="Work Order WO-1"
          locale="en"
        >
          <div>محتوى المستند</div>
        </PrintPreview>
      </IntlTestProvider>
    )
    await flushMicrotasks()

    expect(screen.getByText(/Print Preview/)).toBeInTheDocument()
    expect(screen.getByText(/Work Order WO-1/)).toBeInTheDocument()
  })
})

/**
 * The captured context of the preview (station 2.7, part 2.7h, task T078).
 *
 * The preview captures the language, the date pattern, the clock, the zone
 * and the currency of the tenant when it opens. The document that is open
 * keeps them, whatever the page does afterwards, and a reopened preview
 * captures a new context.
 */
const COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'smart-pos',
  tenantName: 'Smart POS',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD.MM.YYYY',
  timeFormat: '24h',
  timezone: 'Asia/Kuwait',
}

const COMPANY_CHANGED: CompanyContext = {
  ...COMPANY,
  currency: 'SAR',
  dateFormat: 'YYYY-MM-DD',
  timeFormat: '12h',
  timezone: 'UTC',
}

const SALE = {
  saleNo: 'SAL-9001',
  status: 'completed',
  createdAt: '2026-12-01T09:30:00.000Z',
  subtotal: '10.000',
  taxAmount: '1.000',
  discountAmount: '0.000',
  total: '10.000',
  paidAmount: '10.000',
  changeAmount: '0.000',
  notes: null,
  customer: null,
  items: [
    {
      id: 'i1',
      quantity: 1,
      unitPrice: '10.000',
      totalPrice: '10.000',
      discount: '0.000',
      item: { name: 'Engine oil 5W30', sku: 'OIL-5W30' },
    },
  ],
  payments: [{ id: 'p1', method: 'cash', amount: '10.000', reference: null }],
  cashier: { name: 'Nadia' },
}

/** A probe that writes the context of the document it is printed in. */
function ContextProbe() {
  const formatting = usePrintFormatting()

  return (
    <span data-testid="probe">
      {formatting.context.referenceTime.toISOString()}|
      {formatting.context.timeZone}|{formatting.context.dateFormat}|
      {formatting.context.timeFormat ?? 'language'}|{formatting.context.currency ?? 'none'}
    </span>
  )
}

describe('the captured context of the print preview (station 2.7h)', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = jest.fn(async () =>
      mockJsonResponse(DEFAULT_PRINT_SETTINGS, { status: 200 })
    ) as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it.each([
    ['en', 'ar', 'د.ك 10.000'],
    ['ar', 'en', 'KWD 10.000'],
  ] as const)('uses the receipt prefix with a %s screen and %s document', async (screenLocale, receiptLocale, amount) => {
    render(
      <IntlTestProvider locale={screenLocale}>
        <CompanyContextProvider value={COMPANY}>
          <PrintPreview isOpen onClose={jest.fn()} title="Receipt" documentType="receipt" locale={receiptLocale}>
            <ReceiptTemplate sale={SALE} settings={{ ...DEFAULT_PRINT_SETTINGS.receipt, paperSize: 'a4' }} businessName="Smart POS" />
          </PrintPreview>
        </CompanyContextProvider>
      </IntlTestProvider>
    )

    await flushMicrotasks()
    expect(screen.getAllByText(amount)[0].closest('[lang]')).toHaveAttribute('lang', receiptLocale)
  })

  it('uses the document branch and currency through a company settings change', async () => {
    const sale = { ...SALE, createdAt: '2026-12-12T20:30:00Z' }
    function documentPreview(company: CompanyContext) {
      return (
        <IntlTestProvider locale="en">
          <CompanyContextProvider value={company}>
            <PrintPreview isOpen onClose={jest.fn()} title="Receipt" documentType="receipt"
              branchTimeZone="Asia/Dubai" currencyCode="BHD">
              <ReceiptTemplate sale={sale} settings={DEFAULT_PRINT_SETTINGS.receipt} businessName="Smart POS" />
              <ContextProbe />
            </PrintPreview>
          </CompanyContextProvider>
        </IntlTestProvider>
      )
    }

    const { rerender } = render(documentPreview(COMPANY))
    await flushMicrotasks()
    expect(screen.getByText('13.12.2026 00:30')).toBeVisible()
    expect(screen.getByTestId('probe')).toHaveTextContent('Asia/Dubai|DD.MM.YYYY|24h|BHD')
    expect(screen.getAllByText(/10\.000/).length).toBeGreaterThan(0)

    rerender(documentPreview(COMPANY_CHANGED))
    expect(screen.getByText('13.12.2026 00:30')).toBeVisible()
    expect(screen.getByTestId('probe')).toHaveTextContent('Asia/Dubai|DD.MM.YYYY|24h|BHD')
    expect(screen.getAllByText(/10\.000/).length).toBeGreaterThan(0)
  })

  it('exposes SDK dialog and paper-size controls with mobile touch targets', async () => {
    renderWithIntl(<PrintPreview isOpen onClose={jest.fn()} title="Receipt" documentType="receipt">Content</PrintPreview>)
    await flushMicrotasks()
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveAttribute('data-slot', 'dialog-content')
    const settings = screen.getByRole('button', { name: 'Toggle print settings' })
    expect(settings).toHaveClass('size-[44px]')
    fireEvent.click(settings)
    const paperSize = screen.getByRole('combobox', { name: 'Paper Size' })
    expect(paperSize).toHaveAttribute('data-slot', 'select-trigger')
    expect(paperSize).toHaveClass('min-h-[44px]', 'xl:min-h-0')
    expect(paperSize).toHaveTextContent('80mm Thermal')

    const paperSizeControl = agent.snapshot().find(component => !component.offPage && component.component === 'select' && component.label === 'Paper Size')
    expect(paperSizeControl).toBeDefined()
    const thermal58 = paperSizeControl!.items?.find(item => item.label === '58mm Thermal')
    expect(thermal58).toBeDefined()
    let applying!: ReturnType<typeof agent.act>
    await act(async () => {
      applying = agent.act({ steps: [{ ref: paperSizeControl!.ref, action: 'setValue', args: [thermal58!.value] }] })
    })
    await waitFor(async () => {
      const result = await applying
      if (!result.ok) throw new Error(result.error?.message)
    })
    expect(paperSize).toHaveTextContent('58mm Thermal')
  })

  it('keeps Tab inside the preview and restores focus on Escape', async () => {
    function Harness() {
      const [open, setOpen] = useState(false)
      return <>
        <button type="button" onClick={() => setOpen(true)}>Open receipt preview</button>
        <PrintPreview isOpen={open} onClose={() => setOpen(false)} title="Receipt" documentType="receipt">Content</PrintPreview>
      </>
    }

    const user = userEvent.setup()
    renderWithIntl(<Harness />)
    const opener = screen.getByRole('button', { name: 'Open receipt preview' })
    await user.click(opener)
    const settings = screen.getByRole('button', { name: 'Toggle print settings' })
    const print = await screen.findByRole('button', { name: 'Print document' })
    await waitFor(() => expect(settings).toHaveFocus())
    await user.tab({ shift: true })
    expect(print).toHaveFocus()
    await user.tab()
    expect(settings).toHaveFocus()

    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(opener).toHaveFocus()
    })
  })

  it('captures the pattern, the clock and the zone of the tenant when the preview opens', async () => {
    render(
      <IntlTestProvider locale="en">
        <CompanyContextProvider value={COMPANY}>
          <PrintPreview
            isOpen={true}
            onClose={jest.fn()}
            documentType="receipt"
            title="Receipt"
          >
            <ReceiptTemplate
              sale={SALE}
              settings={{ ...DEFAULT_PRINT_SETTINGS.receipt, paperSize: 'a4' }}
              businessName="Smart POS"
            />
          </PrintPreview>
        </CompanyContextProvider>
      </IntlTestProvider>
    )
    await flushMicrotasks()

    // 2026-12-01T09:30:00Z in Asia/Kuwait is 01.12.2026 12:30.
    expect(screen.getByText(/01\.12\.2026 12:30/)).toBeInTheDocument()
  })

  it('keeps the captured context while the page changes its language and its settings', async () => {
    const { rerender } = render(
      <IntlTestProvider locale="en">
        <CompanyContextProvider value={COMPANY}>
          <PrintPreview
            isOpen={true}
            onClose={jest.fn()}
            documentType="receipt"
            title="Receipt"
          >
            <ReceiptTemplate
              sale={SALE}
              settings={{ ...DEFAULT_PRINT_SETTINGS.receipt, paperSize: 'a4' }}
              businessName="Smart POS"
            />
            <ContextProbe />
          </PrintPreview>
        </CompanyContextProvider>
      </IntlTestProvider>
    )
    await flushMicrotasks()

    expect(screen.getByText(/01\.12\.2026 12:30/)).toBeInTheDocument()
    const captured = screen.getByTestId('probe').textContent

    // The page changes its language and the settings of the tenant.
    rerender(
      <IntlTestProvider locale="ar">
        <CompanyContextProvider value={COMPANY_CHANGED}>
          <PrintPreview
            isOpen={true}
            onClose={jest.fn()}
            documentType="receipt"
            title="Receipt"
          >
            <ReceiptTemplate
              sale={SALE}
              settings={{ ...DEFAULT_PRINT_SETTINGS.receipt, paperSize: 'a4' }}
              businessName="Smart POS"
            />
            <ContextProbe />
          </PrintPreview>
        </CompanyContextProvider>
      </IntlTestProvider>
    )
    await flushMicrotasks()

    // The document of the open preview keeps the context it was opened with.
    expect(screen.getByText(/01\.12\.2026 12:30/)).toBeInTheDocument()
    expect(screen.getByTestId('probe').textContent).toBe(captured)
    expect(captured).toContain('Asia/Kuwait')
    expect(captured).toContain('DD.MM.YYYY')
    expect(captured).toContain('24h')
  })

  it('captures a new context when the preview is opened again', async () => {
    const preview = (open: boolean, company: CompanyContext) => (
      <IntlTestProvider locale="en">
        <CompanyContextProvider value={company}>
          <PrintPreview
            isOpen={open}
            onClose={jest.fn()}
            documentType="receipt"
            title="Receipt"
          >
            <ReceiptTemplate
              sale={SALE}
              settings={{ ...DEFAULT_PRINT_SETTINGS.receipt, paperSize: 'a4' }}
              businessName="Smart POS"
            />
          </PrintPreview>
        </CompanyContextProvider>
      </IntlTestProvider>
    )

    const { rerender } = render(preview(true, COMPANY))
    await flushMicrotasks()

    expect(screen.getByText(/01\.12\.2026 12:30/)).toBeInTheDocument()

    // The preview closes, the settings of the tenant change, and it opens again.
    rerender(preview(false, COMPANY_CHANGED))
    await flushMicrotasks()

    expect(screen.queryByText(/01\.12\.2026 12:30/)).not.toBeInTheDocument()

    rerender(preview(true, COMPANY_CHANGED))
    await flushMicrotasks()

    // The new context: the pattern and the clock of the new settings, and the
    // zone of the new settings (UTC moves the instant of the receipt).
    expect(screen.getByText(/2026-12-01 9:30 AM/)).toBeInTheDocument()
  })
})

