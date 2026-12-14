/**
 * QA-025: the copy of the screens of the salon.
 *
 * Two sentences of the walk of the salon were wrong: the refusal of a sale
 * whose shares do not add up to a hundred, and the sentence of the payouts of
 * the commissions. And the examples of the identifiers of the staff were the
 * examples of another country (TIN, PAN, SSN, EPF, ETF, NIC): the form of the
 * staff of a company of the Gulf shows the examples of the Gulf.
 */

import arPosCheckout from '../../../messages/ar/posCheckout.json'
import arSettings from '../../../messages/ar/settings.json'
import arStaff from '../../../messages/ar/staff.json'
import enStaff from '../../../messages/en/staff.json'

/** The examples of the identifiers of a country that is not the Gulf. */
const FOREIGN_EXAMPLES = ['TIN', 'PAN', 'SSN', 'EPF', 'ETF', 'NIC']

describe('the copy of the screens of the salon', () => {
  it('asks for the sum of the shares in good Arabic', () => {
    expect(arPosCheckout.posPage.performerSharesIncomplete).toContain('يجب أن يكون مجموع')
    expect(arPosCheckout.posPage.performerSharesIncomplete).not.toContain('يجب أن مجموع')
  })

  it('names the payouts of the commissions with the right word', () => {
    expect(arSettings.commissionsPayouts.description).toContain('دفعات')
    expect(arSettings.commissionsPayouts.description).not.toContain('دفوات')
  })

  it('shows the examples of the Gulf in the form of the staff', () => {
    for (const catalog of [arStaff.employees.placeholders, enStaff.employees.placeholders]) {
      for (const value of Object.values(catalog as Record<string, string>)) {
        for (const example of FOREIGN_EXAMPLES) {
          expect(value).not.toContain(example)
        }
      }
    }

    expect(enStaff.employees.placeholders.taxIdType).toContain('Civil ID')
    expect(arStaff.employees.placeholders.taxIdType).toContain('الرقم المدني')
    expect(enStaff.employees.placeholders.accountNumber).toContain('IBAN')
    expect(arStaff.employees.placeholders.accountNumber).toContain('آيبان')
  })
})
