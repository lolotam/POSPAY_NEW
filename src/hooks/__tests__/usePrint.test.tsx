/**
 * @jest-environment jsdom
 */

import { quickPrint, usePrint } from '@/hooks/usePrint'
import { executePrint } from '@/lib/print/print-executor'
import { DEFAULT_PRINT_SETTINGS, PAPER_SIZES } from '@/lib/print/types'
import type { PrintContext } from '@/lib/print/print-context'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { renderWithIntl } from '@/test-utils/intl'
import { act, screen } from '@testing-library/react'

jest.mock('@/lib/print/print-executor', () => {
  const actual = jest.requireActual('@/lib/print/print-executor')
  return { ...actual, executePrint: jest.fn(async () => true) }
})

const mockExecutePrint = executePrint as jest.Mock

describe('the language of a printed document', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    document.documentElement.setAttribute('lang', 'ar')
  })

  afterEach(() => {
    global.fetch = originalFetch
    document.documentElement.removeAttribute('lang')
  })

  it('captures the language of the page when the quick print is called', async () => {
    let resolveFetch: ((value: unknown) => void) | null = null
    global.fetch = jest.fn(() => new Promise((resolve) => {
      resolveFetch = resolve
    })) as unknown as typeof fetch

    const printing = quickPrint('receipt', 'Receipt', '<p>content</p>')

    // The page changes its language while the settings are still loading.
    document.documentElement.setAttribute('lang', 'en')
    resolveFetch!({ ok: true, json: async () => ({}) })

    await printing

    expect(mockExecutePrint).toHaveBeenCalledTimes(1)
    expect(mockExecutePrint.mock.calls[0][3]).toBe('ar')
  })

  it('keeps an explicit roll width and direction', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: false })
    await quickPrint('receipt', 'Ticket', 'text', { paperSize: 'thermal_58mm', locale: 'en' })
    expect(mockExecutePrint).toHaveBeenCalledWith('Ticket', expect.stringContaining('size: 58mm'), 'text', 'en')
  })

  it('takes the language the caller names', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({}),
    })) as unknown as typeof fetch

    await quickPrint('receipt', 'Receipt', '<p>content</p>', { locale: 'en' })

    expect(mockExecutePrint.mock.calls[0][3]).toBe('en')
  })

  it('captures the language of the screen when the direct print is asked for', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({}),
    })) as unknown as typeof fetch

    function Probe() {
      const { printDirect } = usePrint({
        documentType: 'receipt',
        title: 'Receipt',
        getContent: () => '<p>content</p>',
      })
      return (
        <button type="button" onClick={() => { void printDirect() }}>
          print
        </button>
      )
    }

    renderWithIntl(<Probe />, { locale: 'ar' })

    await act(async () => {
      screen.getByText('print').click()
    })

    expect(mockExecutePrint).toHaveBeenCalledTimes(1)
    expect(mockExecutePrint.mock.calls[0][3]).toBe('ar')
    expect(mockExecutePrint.mock.calls[0][2]).toBe('<p>content</p>')
  })
})

/**
 * The captured context of a printed document (station 2.7, part 2.7h).
 *
 * The context is captured when the preview opens and when the direct print
 * starts, before the settings of the printer are loaded, so the document of a
 * print that begins in one language and finishes in another is the document
 * of the beginning.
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

describe('the captured context of a printed document', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('captures the settings of the tenant when the preview opens', async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({}),
    })) as unknown as typeof fetch

    function Probe() {
      const { openPrintPreview, previewContext } = usePrint({
        documentType: 'receipt',
        title: 'Receipt',
        getContent: () => '<p>content</p>',
      })

      return (
        <>
          <button type="button" onClick={openPrintPreview}>
            open
          </button>
          <span data-testid="context">
            {previewContext
              ? [
                  previewContext.locale,
                  previewContext.dateFormat,
                  previewContext.timeFormat ?? 'language',
                  previewContext.timeZone,
                  previewContext.currency ?? 'none',
                ].join('|')
              : 'none'}
          </span>
        </>
      )
    }

    renderWithIntl(
      <CompanyContextProvider value={COMPANY}>
        <Probe />
      </CompanyContextProvider>,
      { locale: 'ar' }
    )

    await act(async () => {
      screen.getByText('open').click()
    })

    expect(screen.getByTestId('context').textContent).toBe(
      'ar|DD.MM.YYYY|24h|Asia/Kuwait|KWD'
    )
  })

  it('renders with the captured context and prints on the freshly loaded paper size', async () => {
    let resolveFetch: ((value: unknown) => void) | null = null
    global.fetch = jest.fn(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve
        })
    ) as unknown as typeof fetch

    const getContent = jest.fn((context?: PrintContext) => `<p>${context?.locale}|${context?.currency}|${context?.timeZone}</p>`)

    function Probe() {
      const { printDirect } = usePrint({
        documentType: 'receipt',
        title: 'Receipt SAL-1',
        getContent,
      })

      return (
        <button type="button" onClick={() => { void printDirect() }}>
          print
        </button>
      )
    }

    renderWithIntl(<CompanyContextProvider value={COMPANY}><Probe /></CompanyContextProvider>, { locale: 'ar' })

    await act(async () => {
      screen.getByText('print').click()
    })

    // The page changes its language while the settings are still loading.
    document.documentElement.setAttribute('lang', 'en')
    resolveFetch!({ ok: true, json: async () => ({ receipt: { ...DEFAULT_PRINT_SETTINGS.receipt, paperSize: 'thermal_58mm' } }) })

    await act(async () => {
      await Promise.resolve()
    })

    expect(mockExecutePrint).toHaveBeenCalledTimes(1)
    expect(mockExecutePrint.mock.calls[0][0]).toBe('Receipt SAL-1')
    expect(mockExecutePrint.mock.calls[0][1]).toContain(`size: 58mm ${PAPER_SIZES.thermal_58mm.height}mm`)
    expect(getContent).toHaveBeenCalledWith(expect.objectContaining({ locale: 'ar', currency: 'KWD', timeZone: 'Asia/Kuwait' }))
    expect(mockExecutePrint.mock.calls[0][2]).toBe('<p>ar|KWD|Asia/Kuwait</p>')
    expect(mockExecutePrint.mock.calls[0][3]).toBe('ar')
  })
})

