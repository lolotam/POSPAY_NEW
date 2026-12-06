import { getTerms } from '../terminology'

describe('salon terminology', () => {
  it('names items services, customers clients and sales visits', () => {
    const terms = getTerms('salon')
    expect(terms.item).toBe('Service')
    expect(terms.items).toBe('Services')
    expect(terms.addItem).toBe('Add Service')
    expect(terms.category).toBe('Service Category')
    expect(terms.categories).toBe('Service Categories')
    expect(terms.customer).toBe('Client')
    expect(terms.customers).toBe('Clients')
    expect(terms.newCustomer).toBe('New Client')
    expect(terms.sale).toBe('Visit')
    expect(terms.sales).toBe('Visits')
    expect(terms.newSale).toBe('New Visit')
  })

  it('leaves the other business types untouched', () => {
    expect(getTerms('retail').items).toBe('Products')
    expect(getTerms('restaurant').items).toBe('Menu Items')
    expect(getTerms('auto_service').items).toBe('Parts')
    expect(getTerms('dealership').items).toBe('Vehicles')
  })

  it('falls back to the retail terms for an unknown business type', () => {
    expect(getTerms('laundry')).toEqual(getTerms('retail'))
  })
})
