import type { ComponentType } from 'react'

/** The props the six configs share in these tests. */
type ConfigProps = Record<string, unknown>
import { fireEvent, screen } from '@testing-library/react'
import { renderWithIntl as render } from '@/test-utils/intl'
import { RetailConfig } from '../RetailConfig'
import { RestaurantConfig } from '../RestaurantConfig'
import { SupermarketConfig } from '../SupermarketConfig'
import { AutoServiceConfig } from '../AutoServiceConfig'
import { DealershipConfig } from '../DealershipConfig'
import { StepBusinessConfig } from '../StepBusinessConfig'

// jsdom has no performance.getEntriesByType, which ui-sdk reads when it places a popup.
if (typeof performance.getEntriesByType !== 'function') {
  Object.defineProperty(performance, 'getEntriesByType', { value: () => [], writable: true })
}

/**
 * QA-007: a company may start with no category. The default categories are offered once, when
 * the step opens empty. Unticking every category afterwards must stay empty, not fill itself again.
 */
const CONFIGS: Array<[string, ComponentType<ConfigProps>]> = [
  ['retail', RetailConfig as unknown as ComponentType<ConfigProps>],
  ['restaurant', RestaurantConfig as unknown as ComponentType<ConfigProps>],
  ['supermarket', SupermarketConfig as unknown as ComponentType<ConfigProps>],
  ['auto service', AutoServiceConfig as unknown as ComponentType<ConfigProps>],
  ['dealership', DealershipConfig as unknown as ComponentType<ConfigProps>],
]

function props(selectedCategories: string[], onChange: jest.Mock, categoriesOffered = false): ConfigProps {
  return {
    data: {
      selectedCategories,
      categoriesOffered,
      selectedServiceGroups: [],
      tableAreas: [],
      paymentMethods: ['cash'],
    },
    onChange,
    currency: 'KWD',
    suggestions: null,
    suggestionsLoading: false,
    dismissed: new Set<string>(),
    onDismiss: jest.fn(),
  }
}

describe('default categories are offered once (QA-007)', () => {
  it.each([
    ['ar', 'الصالة الرئيسية', 'المنطقة الخارجية', 'كبار الشخصيات', 'إزالة الصالة الرئيسية'],
    ['en', 'Main Hall', 'Outdoor', 'VIP', 'Remove Main Hall'],
  ] as const)('localizes default areas in %s and removes by the stored name', (locale, hall, outdoor, vip, remove) => {
    const onChange = jest.fn()
    const data: Parameters<typeof RestaurantConfig>[0]['data'] = {
      coaTemplate: 'numbered',
      selectedCategories: [], categoriesOffered: true,
      tableAreas: ['Main Hall', 'Outdoor', 'VIP', 'Garden'],
      paymentMethods: ['cash'],
      posProfileName: 'Default POS',
      receiptFormat: '80mm',
    }
    render(<RestaurantConfig data={data} onChange={onChange} />, { locale })

    for (const label of [hall, outdoor, vip, 'Garden']) expect(screen.getByText(label)).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: remove }))
    expect(onChange).toHaveBeenCalledWith({ tableAreas: ['Outdoor', 'VIP', 'Garden'] })
  })

  it.each(CONFIGS)('%s: offers the defaults when the step opens empty', (_name, Config) => {
    const onChange = jest.fn()
    render(<Config {...props([], onChange)} />)

    const seeded = onChange.mock.calls.find(([u]) => Array.isArray(u?.selectedCategories) && u.selectedCategories.length > 0)
    expect(seeded).toBeDefined()
  })

  it.each(CONFIGS)('%s: stays empty after the user unticks every category', (_name, Config) => {
    const onChange = jest.fn()
    const view = render(<Config {...props(['Chosen'], onChange)} />)
    // Opening with a category only marks the defaults as offered; it changes no category.
    expect(onChange.mock.calls.every(([u]) => u.selectedCategories === undefined)).toBe(true)

    view.rerender(<Config {...props([], onChange)} />)

    const refilled = onChange.mock.calls.find(([u]) => Array.isArray(u?.selectedCategories) && u.selectedCategories.length > 0)
    expect(refilled).toBeUndefined()
  })

  it.each(CONFIGS)('%s: opening the step again does not fill a list the user emptied', (_name, Config) => {
    const onChange = jest.fn()
    render(<Config {...props([], onChange, true)} />)

    const refilled = onChange.mock.calls.find(([u]) => Array.isArray(u?.selectedCategories) && u.selectedCategories.length > 0)
    expect(refilled).toBeUndefined()
  })

  it('auto service: keeps the form after the last service group is unticked', () => {
    const onChange = jest.fn()
    const AutoService = AutoServiceConfig as unknown as ComponentType<ConfigProps>
    render(<AutoService {...props([], onChange, true)} />)
    expect(screen.queryByText(/loading/i)).not.toBeInTheDocument()
    expect(screen.getByText(/service groups/i)).toBeInTheDocument()
  })

  it('salon: never shows the hint, because a salon always gets its service categories', () => {
    render(
      <StepBusinessConfig
        data={{ selectedCategories: [], paymentMethods: ['cash'] } as never}
        businessType="salon"
        companySlug="acme"
        country="KW"
        countryName="Kuwait"
        currency="KWD"
        onChange={jest.fn()}
      />,
    )
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
  })
})
