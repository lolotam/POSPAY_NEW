import { screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import arImportExport from '../../../../messages/ar/importExport.json'
import enImportExport from '../../../../messages/en/importExport.json'

jest.mock('@/components/ui/toast', () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() },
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
})

import { ExportDialog } from '@/components/import-export/ExportDialog'

/**
 * The names of the columns of the export.
 *
 * The registry of the entities keeps its own names in English, so the dialog
 * reads the name of the column from the namespace of the import and the
 * export, in the language of the screen.
 */
describe('the columns of the export', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ count: 12, totalCount: 12 }),
    })) as unknown as typeof fetch
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('names the columns of the items in English', async () => {
    renderWithIntl(<ExportDialog isOpen onClose={jest.fn()} entity="items" />, { locale: 'en' })

    expect(await screen.findByText(enImportExport.export.columnLabels.costPrice)).toBeInTheDocument()
    expect(screen.getByText(enImportExport.export.columnLabels.sellingPrice)).toBeInTheDocument()
    expect(screen.getByText(enImportExport.export.columnLabels.categoryName)).toBeInTheDocument()
  })

  it('names the columns of the items in Arabic', async () => {
    renderWithIntl(<ExportDialog isOpen onClose={jest.fn()} entity="items" />, { locale: 'ar' })

    expect(await screen.findByText(arImportExport.export.columnLabels.costPrice)).toBeInTheDocument()
    expect(screen.getByText(arImportExport.export.columnLabels.sellingPrice)).toBeInTheDocument()
    expect(screen.getByText(arImportExport.export.columnLabels.categoryName)).toBeInTheDocument()

    // The name of the registry is English, and it never reaches the screen.
    await waitFor(() =>
      expect(screen.queryByText('Cost Price')).toBeNull(),
    )
  })

  it('gives every column of the dialog the name of the screen', async () => {
    renderWithIntl(<ExportDialog isOpen onClose={jest.fn()} entity="items" />, { locale: 'ar' })

    await screen.findByText(arImportExport.export.columnLabels.costPrice)

    const labels = screen.getAllByRole('checkbox').map((box) => box.getAttribute('aria-label'))
    for (const label of labels) {
      expect(label).toBeTruthy()
      expect(label).not.toMatch(/^[A-Za-z][A-Za-z0-9 _().#]*$/)
    }
  })
})
