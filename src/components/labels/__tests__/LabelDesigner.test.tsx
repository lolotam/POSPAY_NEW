import { screen, waitFor } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import userEvent from '@testing-library/user-event'

jest.mock('next/server', () => ({
  NextResponse: {
    json: jest.fn(),
  },
}))

jest.mock('next-auth/react', () => ({
  useSession: jest.fn(() => ({ data: null, status: 'unauthenticated' })),
}))

jest.mock('@/hooks', () => ({
  useUnsavedChangesWarning: jest.fn(),
}))

jest.mock('@/hooks/useCurrency', () => ({
  useCurrency: () => ({ currency: 'KWD', currencySymbol: 'د.ك', fCurrency: jest.fn() }),
}))

jest.mock('@/lib/labels/barcode-renderer', () => ({
  renderBarcodeDataUrl: jest.fn(async () => 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='),
  getBarcodeFallbackData: jest.fn(() => '0000000000000'),
  validateBarcodeData: jest.fn(() => null),
}))

jest.mock('@/lib/labels/label-renderer', () => ({
  renderLabelHtml: jest.fn(async () => '<div>Designer Preview</div>'),
  encodePriceCode: jest.fn((v: number) => String(v)),
  calculateAutoFitFontSize: jest.fn(() => 8),
}))

jest.mock('@/components/ui/toast', () => ({
  toast: {
    success: jest.fn(),
    error: jest.fn(),
    warning: jest.fn(),
    info: jest.fn(),
  },
}))

import { LabelDesigner } from '@/components/labels/LabelDesigner'
import { toast } from '@/components/ui/toast'
import type { LabelTemplate } from '@/lib/labels/types'

const EXISTING_TEMPLATE: LabelTemplate = {
  id: 'tpl-edit-1',
  tenantId: 'tenant-1',
  name: 'Shelf Label',
  description: 'Aisle 3',
  widthMm: 58,
  heightMm: 40,
  labelShape: 'rounded-rectangle',
  cornerRadius: 4,
  elements: [
    {
      id: 'el-1',
      type: 'text',
      x: 2,
      y: 2,
      width: 40,
      height: 6,
      rotation: 0,
      zIndex: 10,
      dataField: 'item.name',
      fontSize: 10,
      fontWeight: 'bold',
      textAlign: 'left',
      maxLines: 1,
    },
  ],
  isDefault: false,
  isActive: true,
  createdBy: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
}

describe('LabelDesigner', () => {
  const originalFetch = global.fetch

  beforeEach(() => {
    jest.clearAllMocks()
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/label-settings') {
        return { ok: true, status: 200, json: async () => ({ codeWord: 'MAKEPROFIT' }) } as Response
      }
      if (url === '/api/label-templates/tpl-edit-1' && init?.method === 'PUT') {
        return { ok: true, status: 200, json: async () => ({ id: 'tpl-edit-1' }) } as Response
      }
      if (url === '/api/label-templates' && init?.method === 'POST') {
        return { ok: true, status: 201, json: async () => ({}) } as Response
      }
      return { ok: false, status: 404, json: async () => ({ error: `Unexpected URL: ${url}` }) } as Response
    })
  })

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('adds elements via toolbox, supports undo, zoom controls, and preview toggle', async () => {
    const user = userEvent.setup({ delay: null })
    render(<LabelDesigner tenantSlug="test-shop" />)

    const undoButton = screen.getByTitle('Undo (Ctrl+Z)')
    expect(undoButton).toBeDisabled()
    expect(screen.getByText('100%')).toBeInTheDocument()

    // Add a Text element -> selects it in ElementProperties and pushes undo history
    await user.click(screen.getByRole('button', { name: 'Text' }))
    expect(screen.getByRole('heading', { name: 'Text', level: 3 })).toBeInTheDocument()
    expect(undoButton).toBeEnabled()

    await user.click(undoButton)
    expect(undoButton).toBeDisabled()

    // Zoom in and zoom out around 100%
    const zoomOutBtn = screen.getByRole('button', { name: 'Zoom out' })
    const zoomInBtn = screen.getByRole('button', { name: 'Zoom in' })

    await user.click(zoomInBtn)
    expect(screen.getByText('150%')).toBeInTheDocument()

    await user.click(zoomOutBtn)
    expect(screen.getByText('100%')).toBeInTheDocument()

    // Toggle grid
    const gridBtn = screen.getByRole('button', { name: 'Toggle grid' })
    expect(gridBtn).toHaveAttribute('aria-pressed', 'true')
    await user.click(gridBtn)
    expect(gridBtn).toHaveAttribute('aria-pressed', 'false')
    await user.click(gridBtn)
    expect(gridBtn).toHaveAttribute('aria-pressed', 'true')

    // Toggle preview panel
    const previewBtn = screen.getByTitle('Toggle preview')
    expect(previewBtn).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByRole('heading', { name: 'Preview (sample data)' })).not.toBeInTheDocument()
    await user.click(previewBtn)
    expect(previewBtn).toHaveAttribute('aria-pressed', 'true')
    expect(await screen.findByRole('heading', { name: 'Preview (sample data)' })).toBeInTheDocument()
    await user.click(previewBtn)
    expect(previewBtn).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByRole('heading', { name: 'Preview (sample data)' })).not.toBeInTheDocument()
  }, 15000)

  it('sends PUT /api/label-templates/:id with edited fields, cornerRadius, and elements on Save', async () => {
    const user = userEvent.setup({ delay: null })
    render(
      <LabelDesigner
        templateId="tpl-edit-1"
        initialData={EXISTING_TEMPLATE}
        tenantSlug="test-shop"
      />,
    )

    const nameInput = screen.getByPlaceholderText('Template name')
    const descInput = screen.getByPlaceholderText('Description (optional)')
    expect(nameInput).toHaveValue('Shelf Label')
    expect(descInput).toHaveValue('Aisle 3')

    await user.clear(nameInput)
    await user.type(nameInput, 'Updated Shelf Label')
    await user.click(screen.getByRole('button', { name: 'Barcode' }))

    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/label-templates/tpl-edit-1',
        expect.objectContaining({
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
        }),
      )
    })

    const putCall = (global.fetch as jest.Mock).mock.calls.find(
      ([url, init]) => url === '/api/label-templates/tpl-edit-1' && init?.method === 'PUT',
    )
    const payload = JSON.parse(putCall[1].body)
    expect(payload).toMatchObject({
      name: 'Updated Shelf Label',
      description: 'Aisle 3',
      widthMm: 58,
      heightMm: 40,
      labelShape: 'rounded-rectangle',
      cornerRadius: 4,
    })
    expect(payload.elements).toHaveLength(2)
    expect(payload.elements[0].id).toBe('el-1')
    expect(payload.elements[1]).toMatchObject({
      type: 'barcode',
      format: 'code128',
      dataField: 'item.barcode',
    })
    expect(toast.success).toHaveBeenCalledWith('Template saved successfully')
  })

  it('sends POST /api/label-templates from presetData and shows error toast on failed save', async () => {
    const user = userEvent.setup({ delay: null })
    render(
      <LabelDesigner
        tenantSlug="test-shop"
        presetData={{
          name: 'Preset Tag',
          description: '',
          widthMm: 50,
          heightMm: 25,
          labelShape: 'rectangle',
          cornerRadius: 5,
          elements: [],
        }}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith(
        '/api/label-templates',
        expect.objectContaining({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        }),
      )
    })

    const postCall = (global.fetch as jest.Mock).mock.calls.find(
      ([url, init]) => url === '/api/label-templates' && init?.method === 'POST',
    )
    // Rectangle shape strips cornerRadius and empty description becomes undefined
    expect(JSON.parse(postCall[1].body)).toEqual({
      name: 'Preset Tag',
      widthMm: 50,
      heightMm: 25,
      labelShape: 'rectangle',
      elements: [],
    })

    // Test server error on save
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/label-templates' && init?.method === 'POST') {
        return {
          ok: false,
          status: 400,
          json: async () => ({ error: 'Duplicate template name' }),
        } as Response
      }
      return { ok: true, status: 200, json: async () => ({}) } as Response
    })

    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('Duplicate template name')
    })
  })
})
