/**
 * Fix round 1 (P1-2): the sentence of the 403 `PROFILE_USER_MISSING`.
 *
 * The server raises that refusal when the cashier is not assigned to the
 * register of the shift (the row of `pos_profile_users` is missing), and the
 * sentence the project already approved for it is
 * `settings.reasons.PROFILE_USER_MISSING`. The screens of the checkout used
 * to answer it with a sentence about a staff profile, which is another thing
 * altogether: an owner who linked a staff profile still got the refusal and
 * had no idea what to fix.
 */
import arPosCheckout from '../../../messages/ar/posCheckout.json'
import arSales from '../../../messages/ar/sales.json'
import arSettings from '../../../messages/ar/settings.json'
import enPosCheckout from '../../../messages/en/posCheckout.json'
import enSales from '../../../messages/en/sales.json'
import enSettings from '../../../messages/en/settings.json'

/** The sentences of the register and of the list of the sales, per language. */
const SENTENCES = [
  {
    language: 'ar',
    sentences: [arPosCheckout.posPage.staffProfileMissing, arSales.salesList.staffProfileMissing],
    approved: arSettings.reasons.PROFILE_USER_MISSING,
  },
  {
    language: 'en',
    sentences: [enPosCheckout.posPage.staffProfileMissing, enSales.salesList.staffProfileMissing],
    approved: enSettings.reasons.PROFILE_USER_MISSING,
  },
]

describe('the sentence of a cashier who is not assigned to the register of the shift', () => {
  it('says what the approved sentence of the refusal says', () => {
    for (const { sentences, approved } of SENTENCES) {
      for (const sentence of sentences) {
        expect(sentence).toContain(approved.replace(/\.$/, ''))
      }
    }
  })

  it('sends the owner to the POS register, never to a staff profile', () => {
    for (const sentence of SENTENCES[0].sentences) {
      expect(sentence).toContain('ملف نقطة البيع')
      expect(sentence).not.toContain('ملف موظف')
    }
    for (const sentence of SENTENCES[1].sentences) {
      expect(sentence).toContain('POS register')
      expect(sentence).not.toMatch(/staff profile/i)
    }
  })

  it('is the same sentence on the register and on the list of the sales', () => {
    expect(arPosCheckout.posPage.staffProfileMissing).toBe(arSales.salesList.staffProfileMissing)
    expect(enPosCheckout.posPage.staffProfileMissing).toBe(enSales.salesList.staffProfileMissing)
  })
})
