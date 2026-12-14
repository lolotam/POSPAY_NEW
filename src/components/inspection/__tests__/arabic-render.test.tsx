import { fireEvent, screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { ChecklistForm } from '../ChecklistForm'
import { DamageMarkModal } from '../DamageMarkModal'
import { FuelGauge } from '../FuelGauge'
import { ImageDiagramViewer } from '../ImageDiagramViewer'
import { InspectionModal } from '../InspectionModal'
import { InspectionSummaryCard } from '../InspectionSummaryCard'
import { SignaturePad } from '../SignaturePad'

const workOrder = {
  id: 'wo-1',
  orderNo: 'WO-1',
  status: 'draft',
  vehicleId: 'vehicle-1',
  vehicle: {
    id: 'vehicle-1',
    make: 'Toyota',
    model: 'Camry',
    year: 2024,
    licensePlate: 'ABC-123',
    vehicleTypeId: null,
    vehicleType: null,
  },
}

afterEach(() => jest.restoreAllMocks())

it('renders the summary card in Arabic', () => {
  renderWithIntl(
    <InspectionSummaryCard
      workOrderId={workOrder.id}
      totalChecklistItems={4}
      inspection={{
        id: 'inspection-1',
        inspectionType: 'check_in',
        status: 'draft',
        fuelLevel: 50,
        odometerReading: '1234',
        startedAt: '2026-01-02T12:00:00Z',
        completedAt: null,
      }}
    />,
    { locale: 'ar' },
  )

  expect(screen.getByRole('heading', { name: 'فحص الاستلام' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'متابعة الفحص' })).toBeInTheDocument()
  expect(screen.getByText('تقدّم قائمة الفحص')).toBeInTheDocument()
  expect(screen.getByText('0/4')).toBeInTheDocument()
  expect(screen.queryByText('Check-in Inspection')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Continue Inspection' })).not.toBeInTheDocument()
})

it('translates checklist controls and renders template text as stored', () => {
  renderWithIntl(
    <ChecklistForm
      categories={[{
        id: 'category-1',
        name: 'Template category',
        items: [{
          id: 'item-1',
          itemName: 'Template item',
          itemType: 'select',
          options: 'Template option',
          isRequired: true,
        }],
      }]}
      responses={[]}
      onResponseChange={jest.fn()}
      onTakePhoto={jest.fn()}
    />,
    { locale: 'ar' },
  )

  expect(screen.getByText('Template item')).toBeInTheDocument()
  expect(screen.getByRole('option', { name: 'Template option' })).toHaveValue('Template option')
  expect(screen.getByRole('option', { name: 'اختر...' })).toHaveValue('')
  expect(screen.getByTitle('سليم')).toBeInTheDocument()
  expect(screen.getByTitle('التقاط صورة')).toBeInTheDocument()
  expect(screen.queryByTitle('OK')).not.toBeInTheDocument()
  expect(screen.queryByRole('option', { name: 'Select...' })).not.toBeInTheDocument()
})

it('renders the damage form in Arabic and submits the original enum values', () => {
  const onConfirm = jest.fn()
  renderWithIntl(
    <DamageMarkModal
      isOpen
      position={{ x: 25, y: 75 }}
      onClose={jest.fn()}
      onConfirm={onConfirm}
    />,
    { locale: 'ar' },
  )

  expect(screen.getByRole('heading', { name: 'إضافة موضع ضرر' })).toBeInTheDocument()
  expect(screen.getByText('شدة الضرر')).toBeInTheDocument()
  expect(screen.getByText('25.0%, 75.0%')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /انبعاج/ }))
  fireEvent.click(screen.getByRole('button', { name: 'متوسطة' }))
  fireEvent.click(screen.getByRole('button', { name: 'إضافة الموضع' }))
  expect(onConfirm).toHaveBeenCalledWith({
    damageType: 'dent',
    severity: 'moderate',
    description: '',
    isPreExisting: false,
  })
  expect(screen.queryByText('Add Damage Mark')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Add Mark' })).not.toBeInTheDocument()
})

it('renders Arabic fuel labels and preserves the numeric preset', () => {
  const onChange = jest.fn()
  renderWithIntl(<FuelGauge value={50} onChange={onChange} />, { locale: 'ar' })

  expect(screen.getByText('مستوى الوقود:')).toBeInTheDocument()
  expect(screen.getByText('50٪')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'ممتلئ' }))
  expect(onChange).toHaveBeenCalledWith(100)
  expect(screen.queryByText('Fuel Level:')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'F' })).not.toBeInTheDocument()
})

it('renders the signature prompt and actions in Arabic', () => {
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null)
  renderWithIntl(<SignaturePad onSave={jest.fn()} />, { locale: 'ar' })

  expect(screen.getByText('وقّع هنا')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'مسح' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'حفظ التوقيع' })).toBeDisabled()
  expect(screen.queryByText('Sign here')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Save Signature' })).not.toBeInTheDocument()
})

it('renders Arabic diagram labels and preserves an unlisted damage value', () => {
  renderWithIntl(
    <ImageDiagramViewer
      imageUrl="/vehicle.png"
      damageMarks={[{
        id: 'mark-1',
        diagramViewId: null,
        positionX: '20',
        positionY: '30',
        damageType: 'custom damage',
        severity: 'minor',
        isPreExisting: false,
        description: 'Stored note',
      }]}
    />,
    { locale: 'ar' },
  )

  expect(screen.getByAltText('مخطط المركبة')).toBeInTheDocument()
  expect(screen.getByText('تلف الطلاء')).toBeInTheDocument()
  expect(screen.getByTitle('custom damage: Stored note')).toBeInTheDocument()
  expect(screen.queryByTitle('Zoom in')).not.toBeInTheDocument()
})

it('renders the loaded inspection modal in Arabic', async () => {
  const inspection = {
    id: 'inspection-1',
    inspectionType: 'check_in',
    status: 'draft',
    template: null,
    diagramViews: [],
  }
  const fetchMock = jest.fn(async (url: string) => ({
    ok: true,
    json: async () => url.endsWith('/inspection-1') ? inspection : [],
  } as Response))
  const originalFetch = global.fetch
  global.fetch = fetchMock as unknown as typeof fetch
  try {
    renderWithIntl(
      <InspectionModal
        isOpen
        workOrder={workOrder}
        inspectionType="check_in"
        existingInspectionId={inspection.id}
        onClose={jest.fn()}
      />,
      { locale: 'ar' },
    )

    expect(await screen.findByText('لا يتوفر قالب لقائمة الفحص')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'فحص الاستلام' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'حفظ المسودة' })).toBeInTheDocument()
    expect(screen.getByText(workOrder.vehicle.licensePlate)).toBeInTheDocument()
    expect(screen.queryByText('Check-in Inspection')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save Draft' })).not.toBeInTheDocument()
  } finally {
    global.fetch = originalFetch
  }
})

it('keeps English fuel text, spacing, and presets', () => {
  const { container } = renderWithIntl(<FuelGauge value={50} />)

  expect(screen.getByRole('button', { name: '1/2' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'E' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'F' })).toBeInTheDocument()
  expect(container.textContent).toContain('Fuel Level: 50%')
})
