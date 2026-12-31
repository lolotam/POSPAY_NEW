/**
 * Station 4.6, T083: settlement feedback, approval cutoff formatting, and
 * denied statements screen hygiene.
 *
 * Covers both `en` and `ar` using real `renderWithIntl`:
 *   1. StatementSettlement:
 *      - blank reference shows referenceRequired; typing a valid reference
 *        clears referenceMissing immediately BEFORE re-submitting;
 *      - 409 ACCOUNTING_CONFIGURATION_REQUIRED renders localized fiscal year
 *        and account setup guidance (not only generic error.title), keeps the
 *        confirmation open, preserves the typed reference, and keeps the same
 *        Idempotency-Key for retry;
 *      - displays readable actor name (or safe fallback), NEVER a raw UUID;
 *      - displays localized approval.at, NEVER a raw ISO timestamp;
 *      - shows distinct amount and due labels/values before payment.
 *   2. StatementApproval:
 *      - MONTH_OPEN with earliestApprovalAt formats the date/time locally and
 *        NEVER displays the raw ISO string.
 *   3. SalonStatementsScreen:
 *      - 403 from GET /api/salon-statements shows the denied notice and hides
 *        filter controls, staff load-more button, and prepare button.
 */

import fs from 'node:fs'
import path from 'node:path'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { createFormatting, FALLBACK_TIME_ZONE, resolveDateFormat } from '@/i18n/formatting'
import { renderWithIntl } from '@/test-utils/intl'

jest.mock('next/navigation', () => ({
  usePathname: () => '/c/test-shop/accounting/commission-settlements',
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ slug: 'test-shop', id: '3f73cf5f-e7d0-4413-b503-f209753cb14e' }),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() },
}))

jest.mock('@/hooks', () => {
  const { useEffect } = jest.requireActual<typeof import('react')>('react')
  return {
    useRealtimeData: (fetchFn: () => void | Promise<void>) => {
      useEffect(() => {
        void fetchFn()
      }, [fetchFn])
      return { refresh: fetchFn, isRealtime: false, isConnected: false }
    },
  }
})

import {
  StatementSettlement,
  type StatementSettlementStatement,
} from '@/components/commissions/StatementSettlement'
import {
  StatementApproval,
  type StatementApprovalStatement,
} from '@/components/commissions/StatementApproval'
import { toast } from '@/components/ui/toast'
import { SalonStatementsScreen } from '@/components/commissions/SalonStatementsScreen'

type Locale = 'en' | 'ar'

function expectedInstant(locale: Locale, iso: string): string {
  return createFormatting({
    locale,
    channel: 'screen',
    dateFormat: resolveDateFormat(null, locale),
    timeFormat: null,
    timeZone: FALLBACK_TIME_ZONE,
    currency: null,
    referenceTime: new Date(),
  }).formatInstant(iso)
}

const STATEMENT_ID = '3f73cf5f-e7d0-4413-b503-f209753cb14e'
const APPROVER_UUID = 'cb99c6cb-b829-4769-a9b2-5d683abb3b32'
const APPROVAL_ISO = '2026-12-01T10:15:00.000Z'
const CUTOFF_ISO = '2026-12-31T21:00:00.000Z'

function catalogMessage(locale: Locale, key: string): string {
  const file = path.join(process.cwd(), 'messages', locale, 'commissions.json')
  const catalog = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>
  const value = key
    .split('.')
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      catalog,
    )
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`Missing messages/${locale}/commissions.json key: ${key}`)
  }
  return value
}

function makeStatement(
  overrides: Partial<StatementSettlementStatement> = {},
): StatementSettlementStatement {
  return {
    id: STATEMENT_ID,
    number: 'PAY-000123',
    month: '2026-11',
    edition: 1,
    currency: 'SAR',
    status: 'APPROVED',
    disposition: 'payable',
    due: '10.005',
    payable: '10.01',
    difference: null,
    approval: { actorId: APPROVER_UUID, at: APPROVAL_ISO },
    payment: null,
    settlementEligible: true,
    unavailableReason: null,
    canPay: true,
    ...overrides,
  }
}

function makeApprovalStatement(): StatementApprovalStatement {
  return {
    id: STATEMENT_ID,
    number: 'PAY-000124',
    month: '2026-12',
    edition: 1,
    currency: 'KWD',
    status: 'DRAFT',
    disposition: null,
    totals: { net: '18.000', carryIn: '0.000', due: '18.000' },
    carrySources: [],
    reviewDigest: 'a'.repeat(64),
    approvalEligible: true,
    approval: null,
    earliestApprovalAt: null,
  }
}

function headersOf(init?: RequestInit): Record<string, string> {
  const out: Record<string, string> = {}
  const raw = init?.headers
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [k, v] of Object.entries(raw as Record<string, string>)) {
    out[k.toLowerCase()] = String(v)
  }
  return out
}

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response
}

async function drainPromises(rounds = 10) {
  await act(async () => {
    for (let i = 0; i < rounds; i += 1) {
      await Promise.resolve()
    }
  })
}

describe('StatementSettlement feedback and formatting (station 4.6, T083)', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it.each(['en', 'ar'] as const)(
    'clears referenceRequired immediately when typing a non-blank reference (%s)',
    async (locale) => {
      global.fetch = jest.fn() as unknown as typeof fetch
      renderWithIntl(<StatementSettlement statement={makeStatement()} />, { locale })

      fireEvent.click(screen.getByRole('button', { name: catalogMessage(locale, 'salonStatements.settlement.pay') }))
      fireEvent.click(screen.getByRole('button', { name: catalogMessage(locale, 'salonStatements.settlement.confirm') }))

      const requiredMsg = catalogMessage(locale, 'salonStatements.settlement.referenceRequired')
      expect(await screen.findByText(requiredMsg)).toBeInTheDocument()
      expect(global.fetch).not.toHaveBeenCalled()

      const input = screen.getByRole('textbox', {
        name: catalogMessage(locale, 'salonStatements.settlement.reference'),
      })
      fireEvent.change(input, { target: { value: 'BANK-REF-001' } })

      await waitFor(() => {
        expect(screen.queryByText(requiredMsg)).not.toBeInTheDocument()
      })
    },
  )

  it.each([
    ['en', /fiscal year/i, /account/i],
    ['ar', /السنة المالية/, /حساب|الحساب/],
  ] as const)(
    'shows localized accounting configuration guidance on 409 ACCOUNTING_CONFIGURATION_REQUIRED, keeps confirmation open, and preserves Idempotency-Key (%s)',
    async (locale, fiscalPattern, accountPattern) => {
      const seenKeys: string[] = []
      global.fetch = jest.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        seenKeys.push(headersOf(init)['idempotency-key'] ?? '')
        return jsonResponse(
          {
            code: 'ACCOUNTING_CONFIGURATION_REQUIRED',
            error: 'Configure fiscal year and accounts',
          },
          409,
        )
      }) as unknown as typeof fetch

      renderWithIntl(<StatementSettlement statement={makeStatement()} />, { locale })

      fireEvent.click(screen.getByRole('button', { name: catalogMessage(locale, 'salonStatements.settlement.pay') }))
      const input = screen.getByRole('textbox', {
        name: catalogMessage(locale, 'salonStatements.settlement.reference'),
      }) as HTMLInputElement
      fireEvent.change(input, { target: { value: 'BANK-REF-2026' } })
      fireEvent.click(screen.getByRole('button', { name: catalogMessage(locale, 'salonStatements.settlement.confirm') }))

      await waitFor(() => {
        expect(seenKeys).toHaveLength(1)
      })

      await waitFor(() => {
        const bodyText = document.body.textContent ?? ''
        expect(bodyText).toMatch(fiscalPattern)
        expect(bodyText).toMatch(accountPattern)
        expect(bodyText).not.toContain('Configure fiscal year and accounts')
      })

      // Confirmation remains open with the typed reference preserved.
      expect(input).toBeInTheDocument()
      expect(input.value).toBe('BANK-REF-2026')

      // Retrying without changing the reference keeps the exact same Idempotency-Key.
      fireEvent.click(screen.getByRole('button', { name: catalogMessage(locale, 'salonStatements.settlement.confirm') }))
      await waitFor(() => {
        expect(seenKeys).toHaveLength(2)
      })
      expect(seenKeys[0]).not.toBe('')
      expect(seenKeys[1]).toBe(seenKeys[0])
    },
  )

  async function submitAndRetryRejectedPayment(locale: Locale, status: number, code: string, error: string) {
    const requests: { url: string; method?: string; key: string; body?: BodyInit | null }[] = []
    global.fetch = jest.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      requests.push({
        url: String(url),
        method: init?.method,
        key: headersOf(init)['idempotency-key'] ?? '',
        body: init?.body,
      })
      return jsonResponse({ code, error }, status)
    }) as unknown as typeof fetch

    renderWithIntl(<StatementSettlement statement={makeStatement()} />, { locale })
    fireEvent.click(screen.getByRole('button', { name: catalogMessage(locale, 'salonStatements.settlement.pay') }))
    const input = screen.getByRole('textbox', {
      name: catalogMessage(locale, 'salonStatements.settlement.reference'),
    })
    fireEvent.change(input, { target: { value: 'BANK-REF-2026' } })
    const confirm = screen.getByRole('button', {
      name: catalogMessage(locale, 'salonStatements.settlement.confirm'),
    })
    fireEvent.click(confirm)

    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
    const message = jest.mocked(toast.error).mock.calls[0][0]
    expect(document.body.textContent).not.toContain(error)
    expect(message).not.toContain(error)
    expect(screen.getByText(message)).toBeVisible()
    expect(input).toBeVisible()
    expect(input).toHaveValue('BANK-REF-2026')
    expect(confirm).toBeVisible()
    expect(confirm).toBeEnabled()
    expect(requests).toHaveLength(1)
    const first = requests[0]
    expect(first.url).toBe(`/api/salon-statements/${STATEMENT_ID}/pay`)
    expect(first.method).toBe('POST')
    expect(first.key).toMatch(/\S/)
    expect(JSON.parse(String(first.body))).toEqual({
      paymentMethod: 'bank_transfer',
      paymentReference: 'BANK-REF-2026',
    })

    fireEvent.click(confirm)
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2))
    expect(requests).toEqual([first, first])
    return message
  }

  it.each([
    ['en', 'No open fiscal period covers the payment date. Ask an administrator to verify that the configured fiscal year covers this date and is open.'],
    ['ar', 'لا توجد فترة مالية مفتوحة تشمل تاريخ الدفع. اطلب من المسؤول التحقق من أن السنة المالية المحددة تشمل هذا التاريخ وأنها مفتوحة.'],
  ] as const)(
    'explains missing open fiscal period coverage for 409 ACCOUNTING_PERIOD_CLOSED and preserves the retry (%s)',
    async (locale, guidance) => {
      const message = await submitAndRetryRejectedPayment(locale, 409, 'ACCOUNTING_PERIOD_CLOSED', 'Accounting period is closed')
      expect(message).toBe(guidance)
    },
  )

  it.each([
    ['en', /\bcurrency\b/i],
    ['ar', /عملة|العملة/u],
  ] as const)(
    'shows localized guidance for 409 CURRENCY_MISMATCH and preserves the reference and Idempotency-Key on retry (%s)',
    async (locale, guidance) => {
      const message = await submitAndRetryRejectedPayment(locale, 409, 'CURRENCY_MISMATCH', 'Currency mismatch raw text')
      expect(message).toMatch(guidance)
      expect(message).not.toBe(catalogMessage(locale, 'salonStatements.settlement.error.title'))
    },
  )

  it.each([
    ['POSTING_FAILED', 'en'],
    ['POSTING_FAILED', 'ar'],
    ['UNKNOWN_SETTLEMENT_ERROR', 'en'],
    ['UNKNOWN_SETTLEMENT_ERROR', 'ar'],
  ] as const)(
    'shows the localized fallback for 500 %s and preserves the reference, Idempotency-Key and POST body on retry (%s)',
    async (code, locale) => {
      const message = await submitAndRetryRejectedPayment(locale, 500, code, 'Unexpected server failure')
      expect(message).toBe(catalogMessage(locale, 'salonStatements.settlement.error.title'))
    },
  )

  it.each(['en', 'ar'] as const)(
    'shows readable actor name (or safe fallback) and localized approval timestamp instead of raw UUID/ISO (%s)',
    (locale) => {
      const statementWithName = makeStatement({
        approval: {
          actorId: APPROVER_UUID,
          actorName: 'Sara Al-Mutairi',
          at: APPROVAL_ISO,
        } as StatementSettlementStatement['approval'],
      })

      const { unmount } = renderWithIntl(<StatementSettlement statement={statementWithName} />, { locale })
      const textWithName = document.body.textContent ?? ''
      const expectedApprovalAt = expectedInstant(locale, APPROVAL_ISO)
      expect(textWithName).toContain('Sara Al-Mutairi')
      expect(textWithName).toContain(expectedApprovalAt)
      expect(textWithName).not.toContain(APPROVER_UUID)
      expect(textWithName).not.toContain(APPROVAL_ISO)
      unmount()

      const statementWithoutName = makeStatement({
        approval: { actorId: APPROVER_UUID, at: APPROVAL_ISO },
      })
      renderWithIntl(<StatementSettlement statement={statementWithoutName} />, { locale })
      const textWithoutName = document.body.textContent ?? ''
      expect(textWithoutName).toContain(expectedApprovalAt)
      expect(textWithoutName).not.toContain(APPROVER_UUID)
      expect(textWithoutName).not.toContain(APPROVAL_ISO)
    },
  )

  it.each(['en', 'ar'] as const)(
    'shows distinct payableAmount and due labels before payment and amount label when PAID (%s)',
    (locale) => {
      const payableLabel = catalogMessage(locale, 'salonStatements.settlement.payableAmount')
      const amountLabel = catalogMessage(locale, 'salonStatements.settlement.amount')
      const dueLabel = catalogMessage(locale, 'salonStatements.settlement.due')
      expect(payableLabel).not.toBe(dueLabel)
      expect(payableLabel).not.toBe(amountLabel)
      expect(amountLabel).not.toBe(dueLabel)

      const { unmount } = renderWithIntl(<StatementSettlement statement={makeStatement()} />, { locale })
      const payableDt = screen.getByText(payableLabel)
      expect(payableDt.nextElementSibling?.textContent?.trim()).toBe('10.01')
      const dueDt = screen.getByText(dueLabel)
      expect(dueDt.nextElementSibling?.textContent?.trim()).toBe('10.005')
      expect(screen.queryByText(amountLabel)).toBeNull()
      unmount()

      renderWithIntl(
        <StatementSettlement
          statement={makeStatement({
            status: 'PAID',
            difference: '0.005',
            payment: {
              paymentMethod: 'bank_transfer',
              paymentReference: 'BANK-REF-PAID',
              paidBy: APPROVER_UUID,
              paidAt: '2026-12-01T12:00:00.000Z',
              autoPosted: true,
              postingNote: null,
            },
          })}
        />,
        { locale },
      )
      const amountDt = screen.getByText(amountLabel)
      expect(amountDt.nextElementSibling?.textContent?.trim()).toBe('10.01')
      expect(screen.queryByText(payableLabel)).toBeNull()
    },
  )
})

describe('StatementApproval cutoff formatting (station 4.6, T083)', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
  })

  it.each(['en', 'ar'] as const)(
    'formats earliestApprovalAt locally on MONTH_OPEN instead of showing raw ISO text (%s)',
    async (locale) => {
      global.fetch = jest.fn(async () =>
        jsonResponse({ code: 'MONTH_OPEN', earliestApprovalAt: CUTOFF_ISO }, 409),
      ) as unknown as typeof fetch

      renderWithIntl(<StatementApproval statement={makeApprovalStatement()} />, { locale })

      fireEvent.click(screen.getByRole('button', { name: catalogMessage(locale, 'salonStatements.approval.approve') }))
      fireEvent.click(screen.getByRole('button', { name: catalogMessage(locale, 'salonStatements.approval.confirm') }))

      expect(await screen.findByText(catalogMessage(locale, 'salonStatements.approval.monthOpen.title'))).toBeInTheDocument()
      const cutoffLabel = screen.getByText(catalogMessage(locale, 'salonStatements.approval.cutoff'))
      const cutoffValue = cutoffLabel.nextElementSibling?.textContent?.trim() ?? ''
      expect(cutoffValue).toBe(expectedInstant(locale, CUTOFF_ISO))
      expect(cutoffValue).not.toBe(CUTOFF_ISO)
      expect(cutoffValue).not.toMatch(/T21:00:00/)
    },
  )
})

describe('SalonStatementsScreen denied state hides filters and actions (station 4.6, T083)', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
  })

  it.each(['en', 'ar'] as const)(
    'hides filters, staff load-more button, and prepare button when GET /api/salon-statements returns 403 (%s)',
    async (locale) => {
      global.fetch = jest.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/api/salon-statements/staff')) {
          return jsonResponse({
            items: [{ id: 'emp-1', name: 'Stylist One', active: true, currencies: ['KWD'] }],
            page: 1,
            pageSize: 100,
            total: 150,
          })
        }
        return jsonResponse({ error: 'Forbidden' }, 403)
      }) as unknown as typeof fetch

      const { container } = renderWithIntl(<SalonStatementsScreen />, { locale })
      await drainPromises()

      expect(screen.getByText(catalogMessage(locale, 'salonStatements.denied.title'))).toBeInTheDocument()
      expect(screen.getByText(catalogMessage(locale, 'salonStatements.denied.description'))).toBeInTheDocument()

      expect(screen.queryAllByRole('combobox')).toHaveLength(0)
      expect(screen.queryByRole('searchbox')).toBeNull()
      expect(container.querySelector('input[type="month"]')).toBeNull()
      expect(
        screen.queryByRole('button', { name: catalogMessage(locale, 'salonStatements.actions.loadMoreStaff') }),
      ).toBeNull()
      expect(
        screen.queryByRole('button', { name: catalogMessage(locale, 'salonStatements.actions.prepare') }),
      ).toBeNull()
    },
  )
})
