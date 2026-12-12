import { renderWithIntl as render } from '@/test-utils/intl'
import type { SetupWizardData } from '@/lib/setup/create-seed-data'
import { StepPOS } from '../StepPOS'

// jsdom has no performance.getEntriesByType, which ui-sdk reads when it places a popup.
if (typeof performance.getEntriesByType !== 'function') {
  Object.defineProperty(performance, 'getEntriesByType', { value: () => [], writable: true })
}

jest.mock('../useStepSuggestions', () => ({
  useStepSuggestions: () => ({ suggestions: null, loading: false, dismissed: new Set<string>(), dismiss: jest.fn() }),
}))

function renderStep(data: Partial<SetupWizardData>, onChange = jest.fn()) {
  render(
    <StepPOS
      data={{ paymentMethods: ['cash'], ...data } as SetupWizardData}
      companySlug="acme"
      businessType="retail"
      country="KW"
      countryName="Kuwait"
      currency="KWD"
      onChange={onChange}
    />,
  )
  return onChange
}

/**
 * QA-006: the warehouse and cost center dropdowns show a pre-selected value, so the data
 * must hold it even when the user never opens the dropdown. A cashier who clicks Continue
 * straight away must not save an empty warehouse or cost center.
 */
describe('StepPOS defaults for the POS warehouse and cost center (QA-006)', () => {
  it('writes the default warehouse and the default cost center into the data without a click', () => {
    const onChange = renderStep({
      warehouses: [
        { name: 'Second', code: 'SEC', isDefault: false },
        { name: 'Main Warehouse', code: 'MAIN', isDefault: true },
      ],
      costCenters: ['Branch', 'Main'],
      defaultCostCenter: 'Main',
    })

    expect(onChange).toHaveBeenCalledWith({
      posWarehouseName: 'Main Warehouse',
      posCostCenter: 'Main',
    })
  })

  it('falls back to the first warehouse and the first cost center when none is marked default', () => {
    const onChange = renderStep({
      warehouses: [{ name: 'Only', code: 'ONE', isDefault: false }],
      costCenters: ['Branch'],
    })

    expect(onChange).toHaveBeenCalledWith({ posWarehouseName: 'Only', posCostCenter: 'Branch' })
  })

  it('keeps a choice the user already made', () => {
    const onChange = renderStep({
      warehouses: [{ name: 'Main Warehouse', code: 'MAIN', isDefault: true }],
      costCenters: ['Main'],
      defaultCostCenter: 'Main',
      posWarehouseName: 'Chosen',
      posCostCenter: 'Picked',
    })

    expect(onChange).not.toHaveBeenCalled()
  })
})
