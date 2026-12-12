import * as React from 'react'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'

jest.mock('next/dynamic', () => ({
  __esModule: true,
  default: (
    loader: () => Promise<Record<string, unknown>>,
    options?: { loading?: () => React.ReactNode },
  ) => {
    const Lazy = (props: Record<string, unknown>) => {
      const [Loaded, setLoaded] = React.useState<React.ComponentType<
        Record<string, unknown>
      > | null>(null)
      React.useEffect(() => {
        let alive = true
        loader().then((mod) => {
          if (!alive) return
          const resolved = (mod.default ?? mod) as React.ComponentType<Record<string, unknown>>
          setLoaded(() => resolved)
        })
        return () => {
          alive = false
        }
      }, [])
      if (!Loaded) return options?.loading ? options.loading() : null
      return React.createElement(Loaded, props)
    }
    return Lazy
  },
}))

jest.mock('@/components/viewers/ExcelViewer', () => ({
  __esModule: true,
  default: (props: Record<string, unknown>) =>
    React.createElement('div', { 'data-testid': 'excel-viewer' }, JSON.stringify(props)),
}))

jest.mock('@/components/viewers/DocxViewer', () => ({
  __esModule: true,
  default: (props: Record<string, unknown>) =>
    React.createElement('div', { 'data-testid': 'docx-viewer' }, JSON.stringify(props)),
}))

jest.mock('@/components/viewers/VideoPlayer', () => ({
  __esModule: true,
  default: (props: Record<string, unknown>) =>
    React.createElement('div', { 'data-testid': 'video-player' }, JSON.stringify(props)),
}))

jest.mock('@/components/viewers/TextViewer', () => ({
  __esModule: true,
  default: (props: Record<string, unknown>) =>
    React.createElement('div', { 'data-testid': 'text-viewer' }, JSON.stringify(props)),
}))

beforeAll(() => {
  Element.prototype.getAnimations = () => []
  Element.prototype.scrollIntoView = jest.fn()
  HTMLElement.prototype.checkVisibility = function checkVisibility() {
    if (this.closest('[hidden]')) return false
    const style = getComputedStyle(this)
    return style.display !== 'none' && style.visibility !== 'hidden'
  }
  global.CSS = { ...(global.CSS || {}), supports: () => false } as typeof CSS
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

import { DocumentViewer } from '@/components/ui/document-viewer'
import {
  DocumentViewerProvider,
  useDocumentViewer,
  type ViewerAttachment,
} from '@/components/ui/document-viewer-context'

afterEach(() => {
  cleanup()
  jest.restoreAllMocks()
})

const attachments: ViewerAttachment[] = [
  {
    id: 'a1',
    fileName: 'photo.png',
    fileType: 'image/png',
    fileSize: 2048,
    contentUrl: '/files/photo.png',
    thumbnailPath: '/files/photo-thumb.png',
    category: 'Damage',
    description: 'Front bumper',
    createdAt: '2026-01-01T10:00:00.000Z',
    uploadedByUser: { fullName: 'Ada Owner' },
  },
  {
    id: 'a2',
    fileName: 'report.pdf',
    fileType: 'application/pdf',
    fileSize: 5 * 1024 * 1024,
    contentUrl: '/files/report.pdf',
    createdAt: '2026-01-02T10:00:00.000Z',
  },
  {
    id: 'a3',
    fileName: 'sheet.xlsx',
    fileType: 'application/octet-stream',
    fileSize: 1024,
    contentUrl: '/files/sheet.xlsx',
    createdAt: '2026-01-03T10:00:00.000Z',
  },
]

const lazyAttachments: ViewerAttachment[] = [
  {
    id: 'x1',
    fileName: 'book.docx',
    fileType: 'application/octet-stream',
    fileSize: 10,
    contentUrl: '/files/book.docx',
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'x2',
    fileName: 'clip.mp4',
    fileType: 'video/mp4',
    fileSize: 10,
    contentUrl: '/files/clip.mp4',
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'x3',
    fileName: 'data.csv',
    fileType: 'text/csv',
    fileSize: 10,
    contentUrl: '/files/data.csv',
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  {
    id: 'x4',
    fileName: 'notes.txt',
    fileType: 'text/plain',
    fileSize: 10,
    contentUrl: '/files/notes.txt',
    createdAt: '2026-01-01T00:00:00.000Z',
  },
]

function pressKeyOnPopup(key: string, init?: Record<string, unknown>) {
  const closeButton = screen.getByRole('button', { name: 'Close' })
  fireEvent.keyDown(closeButton, { key, ...(init ?? {}) })
}

function fullImage() {
  return document.querySelector('img[src="/files/photo.png"]') as HTMLImageElement
}

function Harness({ onClose, initialIndex }: { onClose: (...args: unknown[]) => void; initialIndex?: number }) {
  const [open, setOpen] = React.useState(true)
  return (
    <DocumentViewer
      isOpen={open}
      onClose={(...args: unknown[]) => {
        onClose(...args)
        setOpen(false)
      }}
      attachments={attachments}
      initialIndex={initialIndex}
    />
  )
}

function Probe() {
  const { openViewer, closeViewer, isOpen } = useDocumentViewer()
  return (
    <div>
      <span data-testid="state">{String(isOpen)}</span>
      <button type="button" onClick={() => openViewer(attachments)}>
        open default
      </button>
      <button type="button" onClick={() => openViewer(attachments, 1)}>
        open second
      </button>
      <button type="button" onClick={closeViewer}>
        close
      </button>
    </div>
  )
}

describe('DocumentViewer', () => {
  it('renders nothing when closed, when there are no attachments and when the index is out of range', () => {
    const onClose = jest.fn()
    const { container, rerender } = renderWithIntl(
      <DocumentViewer isOpen={false} onClose={onClose} attachments={attachments} />,
    )
    expect(container).toBeEmptyDOMElement()

    rerender(<DocumentViewer isOpen onClose={onClose} attachments={[]} />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    rerender(<DocumentViewer isOpen onClose={onClose} attachments={attachments} initialIndex={9} />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('opens on the default index and on an explicit index', async () => {
    const onClose = jest.fn()
    const { unmount } = renderWithIntl(
      <DocumentViewer isOpen onClose={onClose} attachments={attachments} />,
    )
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'photo.png' })).toBeInTheDocument()
    expect(screen.getByText('1 of 3')).toBeInTheDocument()
    unmount()

    renderWithIntl(<DocumentViewer isOpen onClose={onClose} attachments={attachments} initialIndex={1} />)
    expect(await screen.findByRole('heading', { name: 'report.pdf' })).toBeInTheDocument()
    expect(screen.getByText('2 of 3')).toBeInTheDocument()
  })

  it('navigates with Left and Right inside the popup and stays bounded at both ends', async () => {
    const onClose = jest.fn()
    renderWithIntl(<DocumentViewer isOpen onClose={onClose} attachments={attachments} />)
    await screen.findByRole('dialog')

    pressKeyOnPopup('ArrowRight')
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'report.pdf' })).toBeInTheDocument(),
    )
    pressKeyOnPopup('ArrowRight')
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'sheet.xlsx' })).toBeInTheDocument(),
    )
    pressKeyOnPopup('ArrowRight')
    expect(screen.getByRole('heading', { name: 'sheet.xlsx' })).toBeInTheDocument()

    pressKeyOnPopup('ArrowLeft')
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'report.pdf' })).toBeInTheDocument(),
    )
    pressKeyOnPopup('ArrowLeft')
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'photo.png' })).toBeInTheDocument(),
    )
    pressKeyOnPopup('ArrowLeft')
    expect(screen.getByRole('heading', { name: 'photo.png' })).toBeInTheDocument()
  })

  it('reverses Left and Right arrow navigation when the dialog direction is RTL', async () => {
    const prevDir = document.documentElement.dir
    document.documentElement.dir = 'rtl'
    try {
      renderWithIntl(<DocumentViewer isOpen onClose={jest.fn()} attachments={attachments} />, {
        locale: 'ar',
      })
      await screen.findByRole('dialog')

      const closeButton = screen.getByRole('button', { name: 'إغلاق' })
      fireEvent.keyDown(closeButton, { key: 'ArrowLeft' })
      await waitFor(() =>
        expect(screen.getByRole('heading', { name: 'report.pdf' })).toBeInTheDocument(),
      )

      fireEvent.keyDown(closeButton, { key: 'ArrowRight' })
      await waitFor(() =>
        expect(screen.getByRole('heading', { name: 'photo.png' })).toBeInTheDocument(),
      )
    } finally {
      document.documentElement.dir = prevDir
    }
  })

  it('does not navigate from a window keydown', async () => {
    const onClose = jest.fn()
    renderWithIntl(<DocumentViewer isOpen onClose={onClose} attachments={attachments} />)
    await screen.findByRole('dialog')

    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(screen.getByRole('heading', { name: 'photo.png' })).toBeInTheDocument()
  })

  it('selects an attachment from the thumbnail strip', async () => {
    const user = userEvent.setup({ delay: null })
    const onClose = jest.fn()
    renderWithIntl(<DocumentViewer isOpen onClose={onClose} attachments={attachments} />)
    await screen.findByRole('dialog')

    await user.click(screen.getByRole('button', { name: 'Show report.pdf' }))
    expect(await screen.findByRole('heading', { name: 'report.pdf' })).toBeInTheDocument()
    expect(screen.getByText('2 of 3')).toBeInTheDocument()
  })

  it('closes with zero arguments from the close button and from Escape inside the popup', async () => {
    const user = userEvent.setup({ delay: null })
    const onClose = jest.fn()
    const first = renderWithIntl(<Harness onClose={onClose} />)
    const dialog = await screen.findByRole('dialog')

    await user.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(onClose.mock.calls).toEqual([[]])
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    first.unmount()

    onClose.mockClear()
    const second = renderWithIntl(<Harness onClose={onClose} />)
    const reopened = await screen.findByRole('dialog')
    within(reopened).getByRole('button', { name: 'Close' }).focus()
    await user.keyboard('{Escape}')
    expect(onClose.mock.calls).toEqual([[]])
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    second.unmount()
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('zooms in 0.25 steps and stops at 300%', async () => {
    const user = userEvent.setup({ delay: null })
    const onClose = jest.fn()
    renderWithIntl(<DocumentViewer isOpen onClose={onClose} attachments={attachments} />)
    await screen.findByRole('dialog')

    expect(screen.getByText('100%')).toBeInTheDocument()
    const zoomIn = screen.getByRole('button', { name: 'Zoom in' })

    await user.click(zoomIn)
    expect(screen.getByText('125%')).toBeInTheDocument()

    for (let i = 0; i < 8; i += 1) {
      await user.click(zoomIn)
    }
    expect(screen.getByText('300%')).toBeInTheDocument()

    await user.click(zoomIn)
    expect(screen.getByText('300%')).toBeInTheDocument()
  })

  it('zooms out 0.25 steps and stops at 50%', async () => {
    const user = userEvent.setup({ delay: null })
    const onClose = jest.fn()
    renderWithIntl(<DocumentViewer isOpen onClose={onClose} attachments={attachments} />)
    await screen.findByRole('dialog')

    const zoomOut = screen.getByRole('button', { name: 'Zoom out' })

    await user.click(zoomOut)
    expect(screen.getByText('75%')).toBeInTheDocument()

    for (let i = 0; i < 10; i += 1) {
      await user.click(zoomOut)
    }
    expect(screen.getByText('50%')).toBeInTheDocument()

    await user.click(zoomOut)
    expect(screen.getByText('50%')).toBeInTheDocument()
  })

  it('rotates in 90 degree steps modulo 360', async () => {
    const user = userEvent.setup({ delay: null })
    const onClose = jest.fn()
    renderWithIntl(<DocumentViewer isOpen onClose={onClose} attachments={attachments} />)
    await screen.findByRole('dialog')

    const rotate = screen.getByRole('button', { name: 'Rotate' })
    await user.click(rotate)
    expect(fullImage().style.transform).toContain('rotate(90deg)')
    await user.click(rotate)
    await user.click(rotate)
    await user.click(rotate)
    expect(fullImage().style.transform).toContain('rotate(0deg)')
  })

  it('resets zoom and rotation when the index changes', async () => {
    const user = userEvent.setup({ delay: null })
    const onClose = jest.fn()
    renderWithIntl(<DocumentViewer isOpen onClose={onClose} attachments={attachments} />)
    await screen.findByRole('dialog')

    await user.click(screen.getByRole('button', { name: 'Rotate' }))
    await user.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(screen.getByText('125%')).toBeInTheDocument()

    pressKeyOnPopup('ArrowRight')
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'report.pdf' })).toBeInTheDocument(),
    )
    pressKeyOnPopup('ArrowLeft')
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'photo.png' })).toBeInTheDocument(),
    )

    expect(screen.getByText('100%')).toBeInTheDocument()
    expect(fullImage().style.transform).toContain('rotate(0deg)')
  })

  it('shows the thumbnail until the full image loads', async () => {
    const onClose = jest.fn()
    renderWithIntl(<DocumentViewer isOpen onClose={onClose} attachments={attachments} />)
    await screen.findByRole('dialog')

    // The progressive thumbnail and the footer strip both use the thumbnail path.
    expect(document.querySelectorAll('img[src="/files/photo-thumb.png"]')).toHaveLength(2)
    expect(fullImage().style.opacity).toBe('0')

    fireEvent.load(fullImage())
    await waitFor(() => expect(fullImage().style.opacity).toBe('1'))
    expect(document.querySelectorAll('img[src="/files/photo-thumb.png"]')).toHaveLength(1)
  })

  it('renders the PDF with its toolbar fragment', async () => {
    const onClose = jest.fn()
    renderWithIntl(<DocumentViewer isOpen onClose={onClose} attachments={attachments} initialIndex={1} />)

    const frame = await screen.findByTitle('report.pdf')
    expect(frame).toHaveAttribute('src', '/files/report.pdf#toolbar=1&navpanes=0')
  })

  it('routes by MIME first and by extension second, and passes props to the lazy viewers', async () => {
    const onClose = jest.fn()
    const { unmount } = renderWithIntl(
      <DocumentViewer isOpen onClose={onClose} attachments={lazyAttachments} />,
    )
    expect(await screen.findByTestId('docx-viewer')).toHaveTextContent('/files/book.docx')

    pressKeyOnPopup('ArrowRight')
    expect(await screen.findByTestId('video-player')).toHaveTextContent('/files/clip.mp4')
    pressKeyOnPopup('ArrowRight')
    expect(await screen.findByTestId('text-viewer')).toHaveTextContent('"mode":"csv"')
    pressKeyOnPopup('ArrowRight')
    expect(await screen.findByTestId('text-viewer')).toHaveTextContent('"mode":"text"')
    unmount()

    renderWithIntl(<DocumentViewer isOpen onClose={onClose} attachments={attachments} initialIndex={2} />)
    expect(await screen.findByTestId('excel-viewer')).toHaveTextContent('/files/sheet.xlsx')
  })

  it('lets a spreadsheet viewer keep its own shortcuts while arrows still navigate', async () => {
    const onClose = jest.fn()
    renderWithIntl(<DocumentViewer isOpen onClose={onClose} attachments={attachments} initialIndex={2} />)
    await screen.findByTestId('excel-viewer')

    // The key must reach document unhandled, otherwise the sub-viewer never sees Ctrl+F.
    const seen: { key: string; defaultPrevented: boolean }[] = []
    const onDocumentKeyDown = (event: KeyboardEvent) => {
      seen.push({ key: event.key, defaultPrevented: event.defaultPrevented })
    }
    document.addEventListener('keydown', onDocumentKeyDown)

    try {
      expect(screen.queryByRole('button', { name: 'Zoom in' })).not.toBeInTheDocument()
      pressKeyOnPopup('+')
      pressKeyOnPopup('f', { ctrlKey: true })
      expect(screen.getByRole('heading', { name: 'sheet.xlsx' })).toBeInTheDocument()
      expect(seen).toContainEqual({ key: 'f', defaultPrevented: false })
      expect(seen).toContainEqual({ key: '+', defaultPrevented: false })

      pressKeyOnPopup('ArrowLeft')
      await waitFor(() =>
        expect(screen.getByRole('heading', { name: 'report.pdf' })).toBeInTheDocument(),
      )
    } finally {
      document.removeEventListener('keydown', onDocumentKeyDown)
    }
  })

  it('wraps Tab and Shift+Tab inside the dialog', async () => {
    const user = userEvent.setup({ delay: null })
    const onClose = jest.fn()
    renderWithIntl(<DocumentViewer isOpen onClose={onClose} attachments={attachments} />)
    const dialog = await screen.findByRole('dialog')

    const focusables = within(dialog)
      .getAllByRole('button')
      .filter((button) => !(button as HTMLButtonElement).disabled)
    expect(focusables.length).toBeGreaterThan(1)

    const first = focusables[0]
    const last = focusables[focusables.length - 1]

    last.focus()
    await user.tab()
    expect(document.activeElement).toBe(first)

    await user.tab({ shift: true })
    expect(document.activeElement).toBe(last)
    expect(dialog.contains(document.activeElement)).toBe(true)
  })

  it('downloads an unsupported file with its path and filename', async () => {
    const user = userEvent.setup({ delay: null })
    const onClose = jest.fn()
    const zip: ViewerAttachment = {
      id: 'z1',
      fileName: 'archive.zip',
      fileType: 'application/zip',
      fileSize: 100,
      contentUrl: '/files/archive.zip',
      createdAt: '2026-01-01T00:00:00.000Z',
    }
    renderWithIntl(<DocumentViewer isOpen onClose={onClose} attachments={[zip]} />)
    expect(await screen.findByText('Cannot preview this file type')).toBeInTheDocument()

    const captured: { href?: string; download?: string } = {}
    const clickSpy = jest
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function mockClick(this: HTMLAnchorElement) {
        captured.href = this.href
        captured.download = this.download
      })

    await user.click(screen.getByRole('button', { name: 'Download File' }))
    expect(captured.download).toBe('archive.zip')
    expect(captured.href).toContain('/files/archive.zip')
    clickSpy.mockRestore()
  })

  it('shows the category and description of the current attachment', async () => {
    const onClose = jest.fn()
    renderWithIntl(<DocumentViewer isOpen onClose={onClose} attachments={attachments} />)
    await screen.findByRole('dialog')

    expect(screen.getByText('Damage')).toBeInTheDocument()
    expect(screen.getByText('Front bumper')).toBeInTheDocument()
    expect(screen.getByText(/Uploaded by Ada Owner/)).toBeInTheDocument()
  })
})

describe('DocumentViewerProvider', () => {
  it('throws the exact error outside a provider', () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    function Outside() {
      useDocumentViewer()
      return null
    }
    expect(() => renderWithIntl(<Outside />)).toThrow(
      'useDocumentViewer must be used within a DocumentViewerProvider',
    )
    errorSpy.mockRestore()
  })

  it('starts closed, opens at the default and at an explicit index, closes and reopens', async () => {
    const user = userEvent.setup({ delay: null })
    renderWithIntl(
      <DocumentViewerProvider>
        <Probe />
      </DocumentViewerProvider>,
    )

    expect(screen.getByTestId('state')).toHaveTextContent('false')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'open default' }))
    expect(await screen.findByRole('heading', { name: 'photo.png' })).toBeInTheDocument()
    expect(screen.getByTestId('state')).toHaveTextContent('true')

    // The modal dialog makes the rest of the page inert, so the viewer closes itself.
    const dialog = screen.getByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByTestId('state')).toHaveTextContent('false')

    await user.click(screen.getByRole('button', { name: 'open second' }))
    expect(await screen.findByRole('heading', { name: 'report.pdf' })).toBeInTheDocument()
  })
})
