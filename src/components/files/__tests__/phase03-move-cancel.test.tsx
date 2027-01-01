import { fireEvent, screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import ar from '../../../../messages/ar/workspace.json'
import en from '../../../../messages/en/workspace.json'
import { MoveToFolderModal } from '../MoveToFolderModal'

const originalFetch = global.fetch
const originalCss = global.CSS
const folder = { id: 'folder-03', fileName: 'مجلد اختباري 03', folderId: null, isFolder: true }

beforeAll(() => {
  global.CSS = { ...originalCss, supports: () => false } as typeof CSS
})

afterEach(() => { global.fetch = originalFetch })
afterAll(() => { global.CSS = originalCss })

it.each([{ locale: 'ar', labels: ar }, { locale: 'en', labels: en }] as const)(
  '$locale can select a destination and cancel without writing or completing the move',
  async ({ locale, labels }) => {
    const fetchMock = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => ({
      ok: true, status: 200, json: async () => [folder],
    }) as Response)
    global.fetch = fetchMock
    const onClose = jest.fn()
    const onMoved = jest.fn()
    renderWithIntl(<MoveToFolderModal isOpen fileIds={['file-03']} onClose={onClose} onMoved={onMoved} />, { locale })

    fireEvent.click(await screen.findByText(folder.fileName))
    expect(screen.getByRole('button', { name: labels.moveToFolderModal.moveHere })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: labels.collectionSidebar.cancel }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onMoved).not.toHaveBeenCalled()
    expect(fetchMock.mock.calls.map(([url, init]) => [String(url), init?.method ?? 'GET'])).toEqual([
      ['/api/files?all=true', 'GET'],
    ])
  },
)
