import { screen } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import type { SetupWizardData } from '@/lib/setup/create-seed-data'
import { StepBusinessConfig } from '../StepBusinessConfig'

// jsdom has no performance.getEntriesByType, which ui-sdk reads when it places a popup.
if (typeof performance.getEntriesByType !== 'function') {
  Object.defineProperty(performance, 'getEntriesByType', { value: () => [], writable: true })
}

jest.mock('../useStepSuggestions', () => ({
  useStepSuggestions: () => ({ suggestions: null, loading: false, dismissed: new Set<string>(), dismiss: jest.fn() }),
}))

function renderStep(selectedCategories: string[], locale: 'en' | 'ar') {
  return render(
    <StepBusinessConfig
      data={{ selectedCategories, paymentMethods: ['cash'] } as unknown as SetupWizardData}
      businessType="retail"
      companySlug="acme"
      country="KW"
      countryName="Kuwait"
      currency="KWD"
      onChange={jest.fn()}
    />,
    { locale },
  )
}

/**
 * QA-007: a company may start with no category. The step shows a short hint instead of
 * blocking: the user can continue and add categories later.
 */
describe('StepBusinessConfig with no category selected (QA-007)', () => {
  it.each([
    ['en', 'No categories selected yet. You can continue now and add categories later.'],
    ['ar', 'لم تختر أي فئة بعد. يمكنك المتابعة الآن وإضافة الفئات لاحقًا.'],
  ] as const)('tells the user in %s that categories can be added later', (locale, text) => {
    renderStep([], locale)
    expect(screen.getByRole('note')).toHaveTextContent(text)
  })

  it('shows no hint once a category is selected', () => {
    renderStep(['Electronics'], 'en')
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
  })
})
