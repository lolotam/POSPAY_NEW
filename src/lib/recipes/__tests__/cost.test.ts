/**
 * The cost of the lines of a recipe (review round 2, P1-3).
 *
 * The waste of an ingredient is worked out on exact decimals. A float of the
 * share that is left after a waste of 0.1% is 0.9990000000000001, a value
 * with more digits than a decimal can hold exactly: the money module refuses
 * it, the preview of the recipe falls over, and a recipe that is saved with
 * that waste answers 500.
 */

import { recipeLineCost, recipeTotalCost } from '@/lib/recipes/cost'

describe('The cost of a line of a recipe', () => {
  it('prices a line with a waste of 0.1% without falling over', () => {
    // 1.000 / 0.999 = 1.001001... -> 1.001 at the decimals of the dinar.
    expect(recipeLineCost({ costPrice: '1.000', quantity: '1', wastePercent: '0.1' }, 'KWD')).toBe('1.001')
  })

  it('prices a line with a waste of 0.01% without falling over', () => {
    // 1.000 / 0.9999 = 1.000100... -> 1.000 at the decimals of the dinar.
    expect(recipeLineCost({ costPrice: '1.000', quantity: '1', wastePercent: '0.01' }, 'KWD')).toBe('1.000')
  })

  it('prices a line with a waste of 5% with the exact division', () => {
    // 1.000 / 0.95 = 1.052631... -> 1.053.
    expect(recipeLineCost({ costPrice: '1.000', quantity: '1', wastePercent: '5' }, 'KWD')).toBe('1.053')
  })

  it('prices a line with a waste of 20% with the exact division', () => {
    // 2.500 / 0.80 = 3.125.
    expect(recipeLineCost({ costPrice: '1.250', quantity: '2', wastePercent: '20' }, 'KWD')).toBe('3.125')
  })

  it('prices a line without waste with the price times the quantity', () => {
    expect(recipeLineCost({ costPrice: '1.250', quantity: '2', wastePercent: '0' }, 'KWD')).toBe('2.500')
  })

  it('prices a line with a waste of 100% with the quantity of the recipe', () => {
    // Nothing is left of the ingredient: the quantity that has to be bought
    // is not finite, so the line is priced at the quantity of the recipe.
    expect(recipeLineCost({ costPrice: '1.250', quantity: '2', wastePercent: '100' }, 'KWD')).toBe('2.500')
  })

  it('reads the quantity at the decimals of its column', () => {
    // The quantity of the column has four decimals: 1.2346 x 100 is 123.460.
    expect(recipeLineCost({ costPrice: '1.000', quantity: '1.2346', wastePercent: '5' }, 'KWD')).toBe('1.300')
  })
})

describe('The cost of a recipe', () => {
  it('adds the rounded lines at the decimals of the currency', () => {
    const total = recipeTotalCost(
      [
        { costPrice: '1.000', quantity: '1', wastePercent: '0.1' },
        { costPrice: '2.000', quantity: '1', wastePercent: '0' },
      ],
      'KWD',
    )
    expect(total).toBe('3.001')
  })
})
