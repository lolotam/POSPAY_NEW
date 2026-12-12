import type { ComponentType } from 'react'

/** The props the six configs share in these tests. */
type ConfigProps = Record<string, unknown>
import { renderWithIntl as render } from '@/test-utils/intl'
import { RetailConfig } from '../RetailConfig'
import { RestaurantConfig } from '../RestaurantConfig'
import { SupermarketConfig } from '../SupermarketConfig'
import { AutoServiceConfig } from '../AutoServiceConfig'
import { DealershipConfig } from '../DealershipConfig'
import { SalonConfig } from '../SalonConfig'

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
  ['salon', SalonConfig as unknown as ComponentType<ConfigProps>],
]

function props(selectedCategories: string[], onChange: jest.Mock): ConfigProps {
  return {
    data: {
      selectedCategories,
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
  it.each(CONFIGS)('%s: offers the defaults when the step opens empty', (_name, Config) => {
    const onChange = jest.fn()
    render(<Config {...props([], onChange)} />)

    const seeded = onChange.mock.calls.find(([u]) => Array.isArray(u?.selectedCategories) && u.selectedCategories.length > 0)
    expect(seeded).toBeDefined()
  })

  it.each(CONFIGS)('%s: stays empty after the user unticks every category', (_name, Config) => {
    const onChange = jest.fn()
    const view = render(<Config {...props(['Chosen'], onChange)} />)
    expect(onChange).not.toHaveBeenCalled()

    view.rerender(<Config {...props([], onChange)} />)

    const refilled = onChange.mock.calls.find(([u]) => Array.isArray(u?.selectedCategories) && u.selectedCategories.length > 0)
    expect(refilled).toBeUndefined()
  })
})
