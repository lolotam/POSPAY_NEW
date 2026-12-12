import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import enImportExport from '../../../../messages/en/importExport.json'
import arImportExport from '../../../../messages/ar/importExport.json'

jest.mock('@/hooks/useWebSocket', () => ({
  useDataChange: jest.fn(),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
    warning: jest.fn(),
    info: jest.fn(),
  },
  ToastContainer: () => null,
  useToastStore: jest.fn(),
}))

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
      value: jest.fn(() => []),
    })
  }
})

import { toast } from '@/components/ui/toast'
import { ExportDialog } from '@/components/import-export/ExportDialog'
import { ImportWizard } from '@/components/import-export/ImportWizard'

/** The sentence of every outcome, in the two languages of the product. */
const OUTCOME = {
  importFileRequired: {
    en: 'Choose a file and the type of data to import.',
    ar: 'اختر ملفًا ونوع البيانات المراد استيرادها.',
  },
  exportFailed: {
    en: 'The export failed. Please try again.',
    ar: 'فشل التصدير. يرجى المحاولة مرة أخرى.',
  },
} as const

/** The requests the screens sent, so the test can read the header of the ask. */
let requests: Array<{ url: string; headers: Record<string, string> }> = []

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response
}

describe('the screens of the import and the export read the contract of the errors', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    requests = []
  })

  afterEach(() => {
    cleanup()
    global.fetch = originalFetch
  })

  /** The transport: every answer of the test, and a record of the asks. */
  function fetchMock(handler: (url: string) => Response) {
    return jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      requests.push({
        url,
        headers: (init?.headers ?? {}) as Record<string, string>,
      })
      return handler(url)
    })
  }

  describe('the wizard of the import', () => {
    /** The wizard walks to the step that reads the headers of the file. */
    async function chooseTheFileAndAnalyse(locale: 'en' | 'ar') {
      const next = locale === 'en' ? enImportExport.wizard.footer.next : arImportExport.wizard.footer.next
      renderWithIntl(<ImportWizard isOpen onClose={jest.fn()} defaultEntity="items" />, { locale })

      fireEvent.click(screen.getByRole('button', { name: next }))

      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
      const file = new File(['Name,SKU\nWidget,W-1\n'], 'items.csv', { type: 'text/csv' })
      fireEvent.change(fileInput, { target: { files: [file] } })

      fireEvent.click(screen.getByRole('button', { name: next }))
    }

    it('asks for the new representation and shows the outcome in English', async () => {
      global.fetch = fetchMock(() =>
        jsonResponse(
          { error: 'File and entity are required', issue: { code: 'IMPORT_FILE_REQUIRED' } },
          400,
        ),
      ) as unknown as typeof global.fetch

      await chooseTheFileAndAnalyse('en')

      await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
      const ask = requests.find((request) => request.url.includes('/api/import/parse-headers'))
      expect(ask?.headers['X-PosPay-Error-Contract']).toBe('1')
      expect(toast.error).toHaveBeenCalledWith(OUTCOME.importFileRequired.en)
    })

    it('shows the outcome in Arabic', async () => {
      global.fetch = fetchMock(() =>
        jsonResponse(
          { error: 'File and entity are required', issue: { code: 'IMPORT_FILE_REQUIRED' } },
          400,
        ),
      ) as unknown as typeof global.fetch

      await chooseTheFileAndAnalyse('ar')

      await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
      expect(toast.error).toHaveBeenCalledWith(OUTCOME.importFileRequired.ar)
    })

    it('falls back to the sentence of the screen when the body names no known outcome', async () => {
      global.fetch = fetchMock(() =>
        jsonResponse({ error: 'A sentence nobody knows' }, 400),
      ) as unknown as typeof global.fetch

      await chooseTheFileAndAnalyse('en')

      await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
      expect(toast.error).toHaveBeenCalledWith(enImportExport.wizard.errors.parseFileFailed)
    })
  })

  describe('the dialog of the export', () => {
    /** The count of the rows answers, the export itself is refused. */
    function exportMock(status: number, body: unknown) {
      return fetchMock((url) => {
        if (url.includes('countOnly=true')) return jsonResponse({ count: 12 })
        return jsonResponse(body, status)
      })
    }

    it('asks for the new representation and shows the outcome in English', async () => {
      global.fetch = exportMock(500, {
        error: 'Export failed',
        issue: { code: 'EXPORT_FAILED' },
      }) as unknown as typeof global.fetch

      renderWithIntl(<ExportDialog isOpen onClose={jest.fn()} entity="items" />, { locale: 'en' })

      fireEvent.click(
        await screen.findByRole('button', { name: enImportExport.export.exportButton }),
      )

      await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
      const ask = requests.find((request) => request.url.includes('/api/export'))
      expect(ask?.headers['X-PosPay-Error-Contract']).toBe('1')
      expect(toast.error).toHaveBeenCalledWith(OUTCOME.exportFailed.en)
    })

    it('shows the outcome in Arabic', async () => {
      global.fetch = exportMock(500, {
        error: 'Export failed',
        issue: { code: 'EXPORT_FAILED' },
      }) as unknown as typeof global.fetch

      renderWithIntl(<ExportDialog isOpen onClose={jest.fn()} entity="items" />, { locale: 'ar' })

      fireEvent.click(
        await screen.findByRole('button', { name: arImportExport.export.exportButton }),
      )

      await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
      expect(toast.error).toHaveBeenCalledWith(OUTCOME.exportFailed.ar)
    })

    it('falls back to the sentence of the screen when the body names no known outcome', async () => {
      global.fetch = exportMock(500, { error: 'A sentence nobody knows' }) as unknown as typeof global.fetch

      renderWithIntl(<ExportDialog isOpen onClose={jest.fn()} entity="items" />, { locale: 'en' })

      fireEvent.click(
        await screen.findByRole('button', { name: enImportExport.export.exportButton }),
      )

      await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1))
      expect(toast.error).toHaveBeenCalledWith(enImportExport.export.failed)
    })
  })
})
