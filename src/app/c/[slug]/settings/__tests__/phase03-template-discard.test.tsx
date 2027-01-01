import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { LabelDesigner } from '@/components/labels/LabelDesigner'
import type { LabelTemplate } from '@/lib/labels/types'
import { renderWithIntl } from '@/test-utils/intl'
import ar from '../../../../../../messages/ar/print.json'
import en from '../../../../../../messages/en/print.json'
import PrintTemplatesPage from '../print-templates/page'

jest.mock('next/server', () => ({ NextResponse: { json: jest.fn() } }))
jest.mock('@/components/print/AITemplateDesigner', () => ({ AITemplateDesigner: () => null }))
jest.mock('@/hooks', () => {
  const { useEffect } = jest.requireActual<typeof import('react')>('react')
  return {
    useRealtimeData: (refresh: () => void | Promise<void>) => { useEffect(() => { void refresh() }, [refresh]) },
    useUnsavedChangesWarning: jest.requireActual('@/hooks/useUnsavedChangesWarning').useUnsavedChangesWarning,
  }
})
jest.mock('@/hooks/useCurrency', () => ({ useCurrency: () => ({ currency: 'KWD', currencySymbol: 'د.ك' }) }))

const originalFetch = global.fetch
const originalCss = global.CSS
const company: CompanyContext = {
  tenantId: 'company-03', tenantSlug: 'phase03-04', tenantName: 'QA Salon', businessType: 'salon',
  role: 'owner', isOwner: true, currency: 'KWD', dateFormat: 'DD/MM/YYYY', timeFormat: '12h',
}
const printTemplate = {
  id: 'template-03', name: 'QA receipt saved', documentType: 'receipt', paperSize: 'a4', orientation: 'portrait',
  margins: { top: 10, right: 12, bottom: 10, left: 12 }, showLogo: true, showHeader: true, showFooter: true,
  isDefault: true, isActive: true, letterHeadId: null,
}
const labelTemplate: LabelTemplate = {
  id: 'label-03', tenantId: company.tenantId, name: 'QA label saved', description: null, widthMm: 50, heightMm: 28,
  labelShape: 'rectangle', elements: [], isDefault: false, isActive: true, createdBy: null, createdAt: '', updatedAt: '',
}

beforeAll(() => {
  global.CSS = { ...originalCss, supports: () => false } as typeof CSS
})

afterEach(() => { global.fetch = originalFetch })
afterAll(() => { global.CSS = originalCss })

function stubReads() {
  const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response
    if ((init?.method ?? 'GET') !== 'GET') throw new Error('Discard must not send a write')
    if (String(input) === '/api/print-templates') return response([printTemplate])
    if (String(input) === '/api/letter-heads') return response([])
    if (String(input) === '/api/label-settings') return response({ codeWord: '' })
    throw new Error('Unexpected mocked template request')
  })
  global.fetch = fetchMock
  return fetchMock
}

it.each([{ locale: 'ar', labels: ar }, { locale: 'en', labels: en }] as const)(
  '$locale keeps the saved print template after editing and canceling',
  async ({ locale, labels }) => {
    const fetchMock = stubReads()
    renderWithIntl(<CompanyContextProvider value={company}><PrintTemplatesPage /></CompanyContextProvider>, { locale })
    expect(await screen.findByText(printTemplate.name)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: labels.printTemplates.edit }))
    const dialog = within(await screen.findByRole('dialog', { name: labels.printTemplates.modalEditTitle }))
    fireEvent.change(dialog.getByDisplayValue(printTemplate.name), { target: { value: 'QA unsaved draft' } })
    expect(dialog.getByDisplayValue('QA unsaved draft')).toBeVisible()
    fireEvent.click(dialog.getByRole('button', { name: labels.preview.cancel }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.getByText(printTemplate.name)).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: labels.printTemplates.edit }))
    const reopened = within(await screen.findByRole('dialog', { name: labels.printTemplates.modalEditTitle }))
    expect(reopened.getByDisplayValue(printTemplate.name)).toBeVisible()
    expect(reopened.queryByDisplayValue('QA unsaved draft')).toBeNull()
    expect(fetchMock.mock.calls.map(([url, init]) => [String(url), init?.method ?? 'GET'])).toEqual([
      ['/api/print-templates', 'GET'], ['/api/letter-heads', 'GET'],
    ])
  },
)

it('warns on closing a dirty label editor and reopens the unchanged saved template after discard', () => {
  const fetchMock = stubReads()
  const template = <LabelDesigner templateId={labelTemplate.id} initialData={labelTemplate} tenantSlug={company.tenantSlug} />
  const view = renderWithIntl(template)
  const name = screen.getByDisplayValue(labelTemplate.name)
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true)
  fireEvent.change(name, { target: { value: 'QA unsaved label' } })
  expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false)
  view.unmount()

  renderWithIntl(template)
  expect(screen.getByDisplayValue(labelTemplate.name)).toBeVisible()
  expect(screen.queryByDisplayValue('QA unsaved label')).toBeNull()
  expect(fetchMock.mock.calls.map(([url, init]) => [String(url), init?.method ?? 'GET'])).toEqual([
    ['/api/label-settings', 'GET'], ['/api/label-settings', 'GET'],
  ])
})
