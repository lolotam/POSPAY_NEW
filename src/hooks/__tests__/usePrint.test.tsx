/**
 * @jest-environment jsdom
 */

import { quickPrint, usePrint } from '@/hooks/usePrint'
import { executePrint } from '@/lib/print/print-executor'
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
