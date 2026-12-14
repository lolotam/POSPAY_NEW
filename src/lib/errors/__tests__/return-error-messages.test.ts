/** @jest-environment node */

/**
 * The sentence of the refusal of a return (station QA, P3).
 *
 * The refusal of a return that asks for more than what is left of a line
 * used to reach the Arabic screen as the English sentence of the server. It
 * is now a code of the catalogue, and every code of the catalogue has a
 * sentence in both languages.
 */

import fs from 'node:fs'
import path from 'node:path'
import { ERROR_CATALOGUE } from '../catalogue'
import { ERROR_MESSAGE_KEYS } from '../message-keys'
import { resolveErrorDescriptor } from '../resolve'

const MESSAGES_DIR = path.join(process.cwd(), 'messages')

function codesOf(locale: string): Record<string, string> {
  const file = path.join(MESSAGES_DIR, locale, 'errors.json')
  return (JSON.parse(fs.readFileSync(file, 'utf8')) as { codes: Record<string, string> }).codes
}

describe('the sentence of the refusal of a return', () => {
  it('names the refusal of a quantity that is over what is left of a line', () => {
    expect(ERROR_CATALOGUE.RETURN_ITEM_OVER_QUANTITY).toBeDefined()
    expect(ERROR_MESSAGE_KEYS.RETURN_ITEM_OVER_QUANTITY).toBe('codes.RETURN_ITEM_OVER_QUANTITY')

    const en = codesOf('en')
    const ar = codesOf('ar')

    expect(typeof en.RETURN_ITEM_OVER_QUANTITY).toBe('string')
    expect(en.RETURN_ITEM_OVER_QUANTITY.trim().length).toBeGreaterThan(0)
    expect(typeof ar.RETURN_ITEM_OVER_QUANTITY).toBe('string')
    expect(ar.RETURN_ITEM_OVER_QUANTITY.trim().length).toBeGreaterThan(0)
    // The Arabic sentence is Arabic, not the English one.
    expect(ar.RETURN_ITEM_OVER_QUANTITY).toMatch(/[\u0600-\u06FF]/)
    expect(ar.RETURN_ITEM_OVER_QUANTITY).not.toBe(en.RETURN_ITEM_OVER_QUANTITY)
  })

  it('reads the code of the refusal out of the body of the server', () => {
    const descriptor = resolveErrorDescriptor({
      error: 'Cannot return 3 of "Service". Only 1 remaining',
      code: 'RETURN_ITEM_OVER_QUANTITY',
    })

    expect(descriptor).toEqual({ code: 'RETURN_ITEM_OVER_QUANTITY' })
  })

  it('names the refusal of the forfeiture of a layaway that is paid in full', () => {
    expect(ERROR_CATALOGUE.LAYAWAY_FULLY_PAID_CANNOT_FORFEIT).toBeDefined()
    expect(ERROR_MESSAGE_KEYS.LAYAWAY_FULLY_PAID_CANNOT_FORFEIT).toBe(
      'codes.LAYAWAY_FULLY_PAID_CANNOT_FORFEIT',
    )

    const en = codesOf('en')
    const ar = codesOf('ar')

    expect(en.LAYAWAY_FULLY_PAID_CANNOT_FORFEIT.trim().length).toBeGreaterThan(0)
    expect(ar.LAYAWAY_FULLY_PAID_CANNOT_FORFEIT.trim().length).toBeGreaterThan(0)
    expect(ar.LAYAWAY_FULLY_PAID_CANNOT_FORFEIT).toMatch(/[\u0600-\u06FF]/)
  })
})
