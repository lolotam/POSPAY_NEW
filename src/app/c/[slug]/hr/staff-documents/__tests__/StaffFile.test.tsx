/**
 * Station 4.13, T025: the screen of the staff file.
 *
 * The screen shows the selection of the staff, the file of the member who
 * is selected and the state of every slot, and it files a document through
 * the routes of the station.
 *
 * The refusals of the routes are shown with their own message: a person
 * who may not open the file, a company for which the file is not available
 * and a document the server refused.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import StaffFile from '../StaffFile'

const toastSuccess = jest.fn()
let useRealNextIntl = false

jest.mock('next-intl', () => {
  const actual = jest.requireActual<typeof import('next-intl')>('next-intl')
  return {
    ...actual,
    useTranslations: (...args: Parameters<typeof actual.useTranslations>) =>
      useRealNextIntl ? actual.useTranslations(...args) : (key: string) => key,
  }
})

jest.mock('@/components/ui/toast', () => ({
  toast: { success: (...args: unknown[]) => toastSuccess(...args) },
}))

// The pager of the screen counts the rows with the formatting layer of the
// company: the screen of the test counts them as plain numbers.
jest.mock('@/hooks/useFormatting', () => ({
  useFormatting: () => ({ formatCount: (value: number) => String(value) }),
}))

// jsdom has no Web Animations API and no performance entries; ui-sdk checks
// them when it opens a dialog and when it draws a pager.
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
      value: () => [],
    })
  }
})

const STAFF = {
  data: [
    { userId: 'user-1', fullName: 'Staff One', isActive: true },
    { userId: 'user-2', fullName: 'Staff Two', isActive: false },
  ],
  pagination: { page: 1, pageSize: 25, total: 2, totalPages: 1 },
}

const FILE = {
  staff: { userId: 'user-1', fullName: 'Staff One', isActive: true },
  asOfDate: '2026-12-13',
  timeZone: 'Asia/Kuwait',
  documents: [
    {
      documentType: 'residence_permit',
      status: 'expiring_soon',
      document: {
        id: 'doc-1',
        expiresOn: '2027-01-12',
        uploadedAt: '2026-12-13T08:30:00.000Z',
        mimeType: 'application/pdf',
        fileSize: 245760,
      },
    },
    { documentType: 'health_certificate', status: 'missing', document: null },
  ],
}

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }
}

describe('the screen of the staff file (station 4.13)', () => {
  let fetchMock: jest.Mock

  beforeEach(() => {
    jest.clearAllMocks()
    fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('/api/hr/staff-documents?')) return jsonResponse(STAFF)
      if (url.startsWith('/api/hr/staff-documents/')) return jsonResponse(FILE)
      return jsonResponse({ error: 'not found', code: 'INTERNAL_ERROR' }, 404)
    })
    global.fetch = fetchMock as unknown as typeof fetch
  })

  it('shows the title of the screen and the selection of the staff', async () => {
    render(<StaffFile />)

    expect(await screen.findByText('title')).toBeInTheDocument()
    expect(await screen.findByText('Staff One')).toBeInTheDocument()
    expect(screen.getByText('Staff Two')).toBeInTheDocument()
  })

  it('shows the state of every member of the staff', async () => {
    render(<StaffFile />)

    await screen.findByText('Staff One')
    expect(screen.getAllByText('active').length).toBeGreaterThan(0)
    expect(screen.getAllByText('inactive').length).toBeGreaterThan(0)
  })

  it('shows one slot per type of document, with the state of the slot', async () => {
    render(<StaffFile />)

    await screen.findByText('Staff One')
    fireEvent.click(screen.getByText('Staff One'))

    expect(await screen.findByText('types.residence_permit')).toBeInTheDocument()
    expect(screen.getByText('types.health_certificate')).toBeInTheDocument()
    expect(screen.getByText('statuses.expiring_soon')).toBeInTheDocument()
    expect(screen.getByText('statuses.missing')).toBeInTheDocument()
    expect(screen.getByText('2027-01-12')).toBeInTheDocument()
  })

  it('offers the protected download of every document that is filed', async () => {
    render(<StaffFile />)

    await screen.findByText('Staff One')
    fireEvent.click(screen.getByText('Staff One'))

    const button = await screen.findByText('download')
    expect(button.tagName).toBe('BUTTON')
  })

  it('shows the empty selection when nobody matches the filters', async () => {
    fetchMock = jest.fn(async () =>
      jsonResponse({ data: [], pagination: { page: 1, pageSize: 25, total: 0, totalPages: 0 } }),
    )
    global.fetch = fetchMock as unknown as typeof fetch

    render(<StaffFile />)

    expect(await screen.findByText('emptyStaff')).toBeInTheDocument()
  })

  it('shows the refusal of the permission with its own message', async () => {
    fetchMock = jest.fn(async () => jsonResponse({ error: 'no', code: 'PERMISSION_NOT_HELD' }, 403))
    global.fetch = fetchMock as unknown as typeof fetch

    render(<StaffFile />)

    expect(await screen.findByText('messages.unauthorized')).toBeInTheDocument()
  })

  it('shows the refusal of the scope with its own message', async () => {
    fetchMock = jest.fn(async () =>
      jsonResponse({ error: 'no', reason: 'COMPANY_SCOPE_REQUIRED' }, 403),
    )
    global.fetch = fetchMock as unknown as typeof fetch

    render(<StaffFile />)

    expect(await screen.findByText('messages.scopeRequired')).toBeInTheDocument()
  })

  it('shows that the file is not available for the company', async () => {
    fetchMock = jest.fn(async () => jsonResponse({ error: 'no', code: 'FEATURE_UNAVAILABLE' }, 403))
    global.fetch = fetchMock as unknown as typeof fetch

    render(<StaffFile />)

    expect(await screen.findByText('messages.unavailable')).toBeInTheDocument()
  })

  it('files a document and refreshes the file of the member of the staff', async () => {
    render(<StaffFile />)

    await screen.findByText('Staff One')
    fireEvent.click(screen.getByText('Staff One'))
    await screen.findByText('types.health_certificate')

    const input = document.getElementById('file-health_certificate') as HTMLInputElement
    const chosen = new File(['%PDF-1.7'], 'permit.pdf', { type: 'application/pdf' })
    fireEvent.change(input, { target: { files: [chosen] } })
    fireEvent.click(screen.getAllByRole('button', { name: 'submit' })[0])

    await waitFor(() => {
      const upload = fetchMock.mock.calls.find((call) =>
        String(call[0]).includes('/upload'),
      )
      expect(upload).toBeDefined()
      const form = upload![1]?.body as FormData
      expect(form.get('documentType')).toBe('health_certificate')
      expect(form.get('file')).toBe(chosen)
    })
  })

  it('shows the message of the validation when the server refuses the document', async () => {
    render(<StaffFile />)

    await screen.findByText('Staff One')
    fireEvent.click(screen.getByText('Staff One'))
    await screen.findByText('types.health_certificate')

    const input = document.getElementById('file-health_certificate') as HTMLInputElement
    const chosen = new File(['%PDF-1.7'], 'permit.pdf', { type: 'application/pdf' })
    fetchMock = jest.fn(async (request: RequestInfo | URL) => {
      const url = String(request)
      if (url.includes('/upload')) {
        return jsonResponse({ error: 'no', code: 'VALIDATION_ERROR' }, 400)
      }
      if (url.startsWith('/api/hr/staff-documents?')) return jsonResponse(STAFF)
      return jsonResponse(FILE)
    })
    global.fetch = fetchMock as unknown as typeof fetch

    fireEvent.change(input, { target: { files: [chosen] } })

    fireEvent.click(screen.getAllByRole('button', { name: 'submit' })[0])

    expect(await screen.findByText('messages.validationFailed')).toBeInTheDocument()
  })

  it('downloads the document through the protected endpoint of the station', async () => {
    const createObjectURL = jest.fn(() => 'blob:staff-document')
    const revokeObjectURL = jest.fn()
    Object.assign(globalThis.URL, { createObjectURL, revokeObjectURL })

    render(<StaffFile />)

    await screen.findByText('Staff One')
    fireEvent.click(screen.getByText('Staff One'))
    await screen.findByText('types.residence_permit')

    fireEvent.click(screen.getByText('download'))

    await waitFor(() => {
      const call = fetchMock.mock.calls.find((entry) => String(entry[0]).includes('/download'))
      expect(call).toBeDefined()
      expect(String(call![0])).toBe('/api/hr/staff-documents/user-1/doc-1/download')
    })
  })

  it('shows the refusal of the permission when the download is not allowed any more', async () => {
    fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/download')) {
        return jsonResponse({ error: 'no', code: 'PERMISSION_NOT_HELD' }, 403)
      }
      if (url.startsWith('/api/hr/staff-documents?')) return jsonResponse(STAFF)
      return jsonResponse(FILE)
    })
    global.fetch = fetchMock as unknown as typeof fetch

    render(<StaffFile />)

    await screen.findByText('Staff One')
    fireEvent.click(screen.getByText('Staff One'))
    await screen.findByText('types.residence_permit')

    fireEvent.click(screen.getByText('download'))

    expect(await screen.findByText('messages.unauthorized')).toBeInTheDocument()
  })

  it('shows the recovery of the server when the content is not available', async () => {
    fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/download')) {
        return jsonResponse({ error: 'no', code: 'DOCUMENT_UNAVAILABLE' }, 503)
      }
      if (url.startsWith('/api/hr/staff-documents?')) return jsonResponse(STAFF)
      return jsonResponse(FILE)
    })
    global.fetch = fetchMock as unknown as typeof fetch

    render(<StaffFile />)

    await screen.findByText('Staff One')
    fireEvent.click(screen.getByText('Staff One'))
    await screen.findByText('types.residence_permit')

    fireEvent.click(screen.getByText('download'))

    expect(await screen.findByText('messages.documentUnavailable')).toBeInTheDocument()
  })

  it('asks for the confirmation before a renewal', async () => {
    render(<StaffFile />)

    await screen.findByText('Staff One')
    fireEvent.click(screen.getByText('Staff One'))
    await screen.findByText('types.residence_permit')

    fireEvent.click(screen.getByText('replace'))

    expect(await screen.findByText('messages.replaceQuestion')).toBeInTheDocument()
    expect(
      fetchMock.mock.calls.find((call) => String(call[0]).includes('/upload')),
    ).toBeUndefined()
  })

  it('names the revision it replaces when the renewal is confirmed', async () => {
    render(<StaffFile />)

    await screen.findByText('Staff One')
    fireEvent.click(screen.getByText('Staff One'))
    await screen.findByText('types.residence_permit')

    const input = document.getElementById('file-residence_permit') as HTMLInputElement
    const chosen = new File(['%PDF-1.7'], 'permit.pdf', { type: 'application/pdf' })
    fireEvent.change(input, { target: { files: [chosen] } })

    fireEvent.click(screen.getByText('replace'))
    fireEvent.click(await screen.findByText('messages.confirm'))

    await waitFor(() => {
      const upload = fetchMock.mock.calls.find((call) =>
        String(call[0]).includes('/upload'),
      )
      expect(upload).toBeDefined()
      const form = upload![1]?.body as FormData
      expect(form.get('expectedDocumentId')).toBe('doc-1')
      expect(form.get('confirmReplacement')).toBe('true')
    })
  })

  it('asks for the confirmation before a removal and removes nothing when it is cancelled', async () => {
    render(<StaffFile />)

    await screen.findByText('Staff One')
    fireEvent.click(screen.getByText('Staff One'))
    await screen.findByText('types.residence_permit')

    fireEvent.click(screen.getByText('messages.remove'))

    expect(await screen.findByText('messages.removeQuestion')).toBeInTheDocument()

    fireEvent.click(screen.getByText('messages.cancel'))

    await waitFor(() => {
      expect(
        screen.queryByText('messages.removeQuestion'),
      ).not.toBeInTheDocument()
    })
    expect(
      fetchMock.mock.calls.find((call) => (call[1] as { method?: string })?.method === 'DELETE'),
    ).toBeUndefined()
  })

  it('removes the document with the explicit confirmation', async () => {
    render(<StaffFile />)

    await screen.findByText('Staff One')
    fireEvent.click(screen.getByText('Staff One'))
    await screen.findByText('types.residence_permit')

    fireEvent.click(screen.getByText('messages.remove'))
    fireEvent.click(await screen.findByText('messages.confirm'))

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        (entry) => (entry[1] as { method?: string })?.method === 'DELETE',
      )
      expect(call).toBeDefined()
      expect(String(call![0])).toBe('/api/hr/staff-documents/user-1/doc-1')
      expect(JSON.parse(String((call![1] as { body: string }).body))).toEqual({
        confirm: true,
      })
    })
  })

  it('shows the conflict of a removal and reloads the file of the member of the staff', async () => {
    fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (init?.method === 'DELETE') {
        return jsonResponse({ error: 'no', code: 'DOCUMENT_CONFLICT' }, 409)
      }
      if (url.startsWith('/api/hr/staff-documents?')) return jsonResponse(STAFF)
      return jsonResponse(FILE)
    })
    global.fetch = fetchMock as unknown as typeof fetch

    render(<StaffFile />)

    await screen.findByText('Staff One')
    fireEvent.click(screen.getByText('Staff One'))
    await screen.findByText('types.residence_permit')

    fireEvent.click(screen.getByText('messages.remove'))
    fireEvent.click(await screen.findByText('messages.confirm'))

    expect(await screen.findByText('messages.conflict')).toBeInTheDocument()
  })

  it('shows the refusal of a document that is used somewhere else', async () => {
    fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (init?.method === 'DELETE') {
        return jsonResponse({ error: 'no', code: 'FOREIGN_FILE_DEPENDENCIES' }, 409)
      }
      if (url.startsWith('/api/hr/staff-documents?')) return jsonResponse(STAFF)
      return jsonResponse(FILE)
    })
    global.fetch = fetchMock as unknown as typeof fetch

    render(<StaffFile />)

    await screen.findByText('Staff One')
    fireEvent.click(screen.getByText('Staff One'))
    await screen.findByText('types.residence_permit')

    fireEvent.click(screen.getByText('messages.remove'))
    fireEvent.click(await screen.findByText('messages.confirm'))

    expect(await screen.findByText('messages.foreignDependencies')).toBeInTheDocument()
  })

  it('shows the confirmation as a modal dialog of the product', async () => {
    render(<StaffFile />)

    await screen.findByText('Staff One')
    fireEvent.click(screen.getByText('Staff One'))
    await screen.findByText('types.residence_permit')

    fireEvent.click(screen.getByText('messages.remove'))

    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(dialog).toHaveAttribute('data-slot', 'dialog-content')
  })

  it('empties the confirmation when the member of the staff changes', async () => {
    render(<StaffFile />)

    await screen.findByText('Staff One')
    fireEvent.click(screen.getByText('Staff One'))
    await screen.findByText('types.residence_permit')

    fireEvent.click(screen.getByText('messages.remove'))
    expect(await screen.findByText('messages.removeQuestion')).toBeInTheDocument()

    // The person selects another member of the staff: the confirmation of
    // the document of the former member is gone, and nothing is removed.
    fireEvent.click(screen.getByText('Staff Two'))

    await waitFor(() => {
      expect(screen.queryByText('messages.removeQuestion')).not.toBeInTheDocument()
    })
    expect(
      fetchMock.mock.calls.find((call) => (call[1] as { method?: string })?.method === 'DELETE'),
    ).toBeUndefined()
  })

  it('asks for the pages after the first one of the selection', async () => {
    const requested: string[] = []
    fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('/api/hr/staff-documents?')) {
        requested.push(url)
        const page = new URL(url, 'http://localhost').searchParams.get('page')
        return jsonResponse({
          data: STAFF.data,
          pagination: {
            page: Number(page ?? 1),
            pageSize: 25,
            total: 30,
            totalPages: 2,
          },
        })
      }
      return jsonResponse(FILE)
    })
    global.fetch = fetchMock as unknown as typeof fetch

    render(<StaffFile />)

    await screen.findByText('Staff One')
    expect(requested[0]).toContain('page=1')

    fireEvent.click(screen.getByRole('button', { name: '2' }))

    await waitFor(() => {
      expect(requested.some((url) => url.includes('page=2'))).toBe(true)
    })
  })

  it('shows the file of a member of the staff who is not active without offering to file', async () => {
    fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.startsWith('/api/hr/staff-documents?')) return jsonResponse(STAFF)
      if (url.includes('/user-2')) {
        return jsonResponse({
          ...FILE,
          staff: { userId: 'user-2', fullName: 'Staff Two', isActive: false },
        })
      }
      return jsonResponse(FILE)
    })
    global.fetch = fetchMock as unknown as typeof fetch

    render(<StaffFile />)

    await screen.findByText('Staff Two')
    fireEvent.click(screen.getByText('Staff Two'))

    expect((await screen.findAllByText('messages.inactiveStaff')).length).toBeGreaterThan(0)
    expect(screen.queryAllByRole('button', { name: 'submit' })).toHaveLength(0)
  })
})

describe('staff file upload error remedies, size units, copy separation and touch targets (station 4.13, T078)', () => {
  const LOAD_FAILED = {
    en: 'The staff file could not be loaded.',
    ar: 'تعذّر تحميل ملف الموظفين.',
  } as const

  const MASKED_UPLOAD_ERRORS = [
    ['INVALID_EXPIRY_DATE', 400, 'invalidExpiryDate'],
    ['INVALID_DOCUMENT_TYPE', 400, 'invalidDocumentType'],
    ['INVALID_FILE_TYPE', 400, 'invalidFileType'],
    ['FILE_TYPE_MISMATCH', 400, 'fileTypeMismatch'],
    ['EMPTY_FILE', 400, 'emptyFile'],
    ['FILE_TOO_LARGE', 413, 'fileTooLarge'],
    ['STORAGE_LIMIT', 402, 'storageLimit'],
    ['STORAGE_UNAVAILABLE', 503, 'storageUnavailable'],
    ['STAFF_INACTIVE', 409, 'staffInactive'],
  ] as const

  const EXISTING_REFUSALS = [
    { code: 'COMPANY_SCOPE_REQUIRED', status: 403, field: 'reason', key: 'scopeRequired' },
    { code: 'UNAUTHORIZED', status: 401, field: 'code', key: 'unauthorized' },
    { code: 'DOCUMENT_CONFLICT', status: 409, field: 'code', key: 'conflict' },
    { code: 'FOREIGN_FILE_DEPENDENCIES', status: 409, field: 'code', key: 'foreignDependencies' },
    { code: 'DOCUMENT_UNAVAILABLE', status: 503, field: 'code', key: 'documentUnavailable' },
    { code: 'VALIDATION_ERROR', status: 400, field: 'code', key: 'validationFailed' },
    { code: 'FEATURE_UNAVAILABLE', status: 403, field: 'code', key: 'unavailable' },
  ] as const

  function readDocumentMessages(locale: 'en' | 'ar') {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const staffCatalog = require(`${process.cwd()}/messages/${locale}/staff.json`) as {
      documents: {
        messages: Record<string, string>
        submit: string
        replace: string
      }
    }
    return staffCatalog.documents
  }

  function makeUploadFetch(uploadStatus: number, uploadBody: Record<string, unknown>, file = FILE) {
    return jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/upload')) return jsonResponse(uploadBody, uploadStatus)
      if (url.startsWith('/api/hr/staff-documents?')) return jsonResponse(STAFF)
      return jsonResponse(file)
    })
  }

  beforeEach(() => {
    jest.clearAllMocks()
    useRealNextIntl = true
  })

  afterEach(() => {
    useRealNextIntl = false
  })

  it.each(['en', 'ar'] as const)(
    'maps all 9 upload refusal codes to distinct localized remedies instead of loadFailed (%s)',
    async (locale) => {
      const docs = readDocumentMessages(locale)
      const seen = new Map<string, string>()

      for (const [code, status, expectedKey] of MASKED_UPLOAD_ERRORS) {
        global.fetch = makeUploadFetch(status, { error: 'Server refusal', code }) as unknown as typeof fetch

        const { unmount } = renderWithIntl(<StaffFile />, { locale })
        await screen.findByText('Staff One')
        fireEvent.click(screen.getByText('Staff One'))
        await screen.findByText(docs.submit)

        const input = document.getElementById('file-health_certificate') as HTMLInputElement
        const chosen = new File(['%PDF-1.7'], 'cert.pdf', { type: 'application/pdf' })
        fireEvent.change(input, { target: { files: [chosen] } })
        fireEvent.click(screen.getByRole('button', { name: docs.submit }))

        const alert = await screen.findByRole('alert')
        const text = alert.textContent?.trim() ?? ''
        expect(text).toBe(docs.messages[expectedKey])
        expect(text).not.toBe(LOAD_FAILED[locale])
        expect(text).not.toBe('Server refusal')
        expect(seen.has(text)).toBe(false)
        seen.set(text, code)

        unmount()
      }

      expect(seen.size).toBe(MASKED_UPLOAD_ERRORS.length)
    },
  )

  it.each(['en', 'ar'] as const)(
    'keeps existing dedicated refusal messages intact (%s)',
    async (locale) => {
      const docs = readDocumentMessages(locale)

      for (const entry of EXISTING_REFUSALS) {
        const body =
          entry.field === 'reason'
            ? { error: 'refused', reason: entry.code }
            : { error: 'refused', code: entry.code }

        global.fetch = makeUploadFetch(entry.status, body) as unknown as typeof fetch

        const { unmount } = renderWithIntl(<StaffFile />, { locale })
        await screen.findByText('Staff One')
        fireEvent.click(screen.getByText('Staff One'))
        await screen.findByText(docs.submit)

        const input = document.getElementById('file-health_certificate') as HTMLInputElement
        const chosen = new File(['%PDF-1.7'], 'cert.pdf', { type: 'application/pdf' })
        fireEvent.change(input, { target: { files: [chosen] } })
        fireEvent.click(screen.getByRole('button', { name: docs.submit }))

        const alert = await screen.findByRole('alert')
        expect(alert.textContent?.trim()).toBe(docs.messages[entry.key])

        unmount()
      }
    },
  )

  it.each(['en', 'ar'] as const)(
    'displays file size with a readable unit instead of a bare byte integer (%s)',
    async (locale) => {
      const docs = readDocumentMessages(locale)
      const fileWithSmallSize = {
        ...FILE,
        documents: [
          {
            ...FILE.documents[0],
            document: { ...FILE.documents[0].document!, fileSize: 2048 },
          },
          FILE.documents[1],
        ],
      }
      global.fetch = makeUploadFetch(200, {}, fileWithSmallSize) as unknown as typeof fetch

      renderWithIntl(<StaffFile />, { locale })
      await screen.findByText('Staff One')
      fireEvent.click(screen.getByText('Staff One'))
      await screen.findByText(docs.replace)

      const sizeLabel = screen.getByText(locale === 'ar' ? 'الحجم' : 'Size')
      const sizeValue = sizeLabel.nextElementSibling?.textContent?.trim() ?? ''
      expect(sizeValue).not.toBe('2048')
      expect(sizeValue).toMatch(/\b(B|KB|MB)\b|بايت|ك\.?ب|م\.?ب|كيلوبايت|ميجابايت/i)
    },
  )

  it.each(['en', 'ar'] as const)(
    'clearly distinguishes removal confirmation copy from replacement confirmation copy (%s)',
    async (locale) => {
      const docs = readDocumentMessages(locale)
      expect(docs.messages.remove).not.toBe(docs.replace)
      expect(docs.messages.removeQuestion).not.toBe(docs.messages.replaceQuestion)

      global.fetch = makeUploadFetch(200, {}) as unknown as typeof fetch

      renderWithIntl(<StaffFile />, { locale })
      await screen.findByText('Staff One')
      fireEvent.click(screen.getByText('Staff One'))
      await screen.findByText(docs.replace)

      fireEvent.click(screen.getByRole('button', { name: docs.messages.remove }))
      expect(await screen.findByText(docs.messages.removeQuestion)).toBeInTheDocument()
      expect(screen.queryByText(docs.messages.replaceQuestion)).not.toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: docs.messages.cancel }))
      fireEvent.click(screen.getByRole('button', { name: docs.replace }))
      expect(await screen.findByText(docs.messages.replaceQuestion)).toBeInTheDocument()
      expect(screen.queryByText(docs.messages.removeQuestion)).not.toBeInTheDocument()
    },
  )

  it('gives file inputs a 44 px accessible touch target', async () => {
    global.fetch = makeUploadFetch(200, {}) as unknown as typeof fetch

    renderWithIntl(<StaffFile />, { locale: 'en' })
    await screen.findByText('Staff One')
    fireEvent.click(screen.getByText('Staff One'))
    await screen.findByText('File the document')

    const permitInput = document.getElementById('file-residence_permit') as HTMLInputElement
    const healthInput = document.getElementById('file-health_certificate') as HTMLInputElement
    expect(permitInput.className.split(/\s+/)).toContain('min-h-[44px]')
    expect(healthInput.className.split(/\s+/)).toContain('min-h-[44px]')
  })

  it('gives every interactive control of the staff file and its confirmation dialog 44 px touch targets', async () => {
    global.fetch = makeUploadFetch(200, {}) as unknown as typeof fetch

    renderWithIntl(<StaffFile />, { locale: 'en' })
    await screen.findByText('Staff One')
    fireEvent.click(screen.getByText('Staff One'))
    await screen.findByText('File the document')

    const interactiveControls = (root: HTMLElement) =>
      Array.from(
        root.querySelectorAll('button, input, select, textarea, [role="button"], [role="switch"]'),
      ).filter((element) => element.getAttribute('type') !== 'hidden')

    const staffFile = screen.getByTestId('staff-file')
    const controls = interactiveControls(staffFile)
    expect(controls.length).toBeGreaterThan(0)
    for (const control of controls) {
      expect(control).toHaveClass('min-h-[44px]')
      expect(control).toHaveClass('min-w-[44px]')
    }

    fireEvent.click(screen.getByRole('button', { name: 'Remove the document' }))

    const dialog = await screen.findByRole('dialog')
    const dialogControls = interactiveControls(dialog)
    expect(dialogControls.length).toBeGreaterThan(0)
    for (const control of dialogControls) {
      expect(control).toHaveClass('min-h-[44px]')
      expect(control).toHaveClass('min-w-[44px]')
    }
  })
})
