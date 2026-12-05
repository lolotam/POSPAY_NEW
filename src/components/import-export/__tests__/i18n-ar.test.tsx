import * as React from 'react'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'

let capturedImportJobHandler: ((event: { id: string; data: unknown }) => void) | null = null

jest.mock('@/hooks/useWebSocket', () => ({
  useDataChange: (_entityType: string, handler: (event: { id: string; data: unknown }) => void) => {
    capturedImportJobHandler = handler
  },
}))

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

import { ExportDialog } from '@/components/import-export/ExportDialog'
import { ImportWizard } from '@/components/import-export/ImportWizard'

describe('ExportDialog Arabic i18n', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ count: 12 }),
    }) as unknown as typeof fetch
  })

  afterEach(() => {
    cleanup()
    global.fetch = originalFetch
  })

  it('renders Arabic labels when locale is ar', async () => {
    renderWithIntl(
      <ExportDialog isOpen onClose={jest.fn()} entity="items" />,
      { locale: 'ar' },
    )

    await waitFor(() => {
      expect(screen.getByText('تصدير 12 سجلاً')).toBeInTheDocument()
    })
    expect(screen.getByText('تصدير الأصناف')).toBeInTheDocument()
    expect(screen.getByText('الصيغة')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'إلغاء' })).toBeInTheDocument()

    expect(screen.queryByText('Format')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument()
    expect(screen.queryByText('Export 12 Records')).not.toBeInTheDocument()
  })

  it('uses Arabic dual plural forms for 2 records', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ count: 2 }),
    }) as unknown as typeof fetch

    renderWithIntl(
      <ExportDialog isOpen onClose={jest.fn()} entity="items" />,
      { locale: 'ar' },
    )

    await waitFor(() => {
      expect(screen.getByText('سجلان')).toBeInTheDocument()
    })
    expect(screen.getByText('تصدير سجلين')).toBeInTheDocument()
  })

  it('places the Arabic counted noun right after the filtered count', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ count: 5, totalCount: 20 }),
    }) as unknown as typeof fetch

    renderWithIntl(
      <ExportDialog isOpen onClose={jest.fn()} entity="items" currentFilters={{ status: 'active' }} />,
      { locale: 'ar' },
    )

    await waitFor(() => {
      const container = screen.getByText('5').closest('span')
      expect(container).toHaveTextContent('5 سجلات من أصل 20')
    })
  })

  it('falls back cleanly when a filter key is "constructor" without logging console.error', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    try {
      renderWithIntl(
        <ExportDialog
          isOpen
          onClose={jest.fn()}
          entity="items"
          currentFilters={{ constructor: 'safe-value' }}
        />,
        { locale: 'ar' },
      )

      await waitFor(() => {
        expect(screen.getByText('constructor:')).toBeInTheDocument()
      })
      expect(screen.getByText('safe-value')).toBeInTheDocument()
      expect(errorSpy).not.toHaveBeenCalled()
    } finally {
      errorSpy.mockRestore()
    }
  })
})

describe('ImportWizard Arabic i18n', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    capturedImportJobHandler = null
  })

  afterEach(() => {
    cleanup()
    global.fetch = originalFetch
  })

  it('wraps the importing progress fraction in a <bdi dir="ltr"> element in Arabic', async () => {
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url.includes('/api/import/parse-headers')) {
        return {
          ok: true,
          json: async () => ({
            headers: ['Name', 'SKU'],
            suggestedMapping: { Name: 'name', SKU: 'sku' },
            rowCount: 5,
            sampleData: { Name: ['Widget'], SKU: ['W-1'] },
            fields: [
              { key: 'name', label: 'Name', type: 'string', required: true },
              { key: 'sku', label: 'SKU', type: 'string', required: false },
            ],
          }),
        }
      }
      if (url.includes('/api/import/preview')) {
        return {
          ok: true,
          json: async () => ({
            totalRows: 5,
            validRows: 5,
            errorRows: 0,
            columns: ['Name', 'SKU'],
            mappedColumns: { Name: 'name', SKU: 'sku' },
            preview: [],
            errors: [],
            warnings: [],
          }),
        }
      }
      if (url.includes('/api/import/execute')) {
        return {
          ok: true,
          json: async () => ({ jobId: 'job-1' }),
        }
      }
      return { ok: true, json: async () => ({}) }
    }) as unknown as typeof fetch

    renderWithIntl(
      <ImportWizard isOpen onClose={jest.fn()} defaultEntity="items" />,
      { locale: 'ar' },
    )

    fireEvent.click(screen.getByRole('button', { name: 'التالي' }))

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(['Name,SKU\nWidget,W-1\n'], 'items.csv', { type: 'text/csv' })
    fireEvent.change(fileInput, { target: { files: [file] } })

    fireEvent.click(screen.getByRole('button', { name: 'التالي' }))
    await waitFor(() => {
      expect(screen.getByText('تم ربط 2 من عمودين')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: 'التالي' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /استيراد/ })).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: /استيراد/ }))
    await waitFor(() => {
      expect(document.querySelector('bdi[dir="ltr"]')).not.toBeNull()
    })

    act(() => {
      capturedImportJobHandler?.({
        id: 'job-1',
        data: {
          status: 'processing',
          processed: 1,
          total: 5,
          imported: 1,
          skipped: 0,
          autoCreated: 0,
          errors: [],
        },
      })
    })

    const bdi = document.querySelector('bdi[dir="ltr"]')
    expect(bdi).not.toBeNull()
    expect(bdi).toHaveTextContent('1 / 5')
    expect(bdi?.parentElement).toHaveTextContent('1 / 5 صفوف (20%)')
  })
})
