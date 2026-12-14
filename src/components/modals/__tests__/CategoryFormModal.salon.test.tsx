/**
 * QA-024: the example of the name of a category follows the business type.
 *
 * The window of a new category offered the example of the parts of a car
 * ("engine parts, brake parts") to a salon, whose categories are the services
 * of the company.
 */

import { screen } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { CompanyContextProvider, type CompanyContext } from '@/components/providers/CompanyContextProvider'
import { CategoryFormModal } from '@/components/modals/CategoryFormModal'
import enInventory from '../../../../messages/en/inventory.json'

const BASE_COMPANY: CompanyContext = {
  tenantId: 'tenant-1',
  tenantSlug: 'test-shop',
  tenantName: 'Test Shop',
  businessType: 'retail',
  role: 'owner',
  isOwner: true,
  currency: 'KWD',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

function renderInCompany(businessType: string) {
  global.fetch = jest.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => [],
  })) as unknown as typeof fetch

  return renderWithIntl(
    <CompanyContextProvider value={{ ...BASE_COMPANY, businessType }}>
      <CategoryFormModal isOpen onClose={jest.fn()} onSaved={jest.fn()} />
    </CompanyContextProvider>,
    { locale: 'en' },
  )
}

describe('the window of a new category', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('offers the example of a salon to a salon', async () => {
    renderInCompany('salon')

    const name = await screen.findByPlaceholderText(
      enInventory.business.salon.namePlaceholder,
    )
    expect(name).toBeInTheDocument()
    expect(
      screen.queryByPlaceholderText(enInventory.business.retail.namePlaceholder),
    ).toBeNull()
  })

  it('offers the example of a retail company to a retail company', async () => {
    renderInCompany('retail')

    const name = await screen.findByPlaceholderText(
      enInventory.business.retail.namePlaceholder,
    )
    expect(name).toBeInTheDocument()
  })
})
