import {
  categoryNameKey,
  dedupeCategoryNames,
  normalizeCategoryName,
} from '@/lib/setup/category-name'

describe('category name normalisation', () => {
  it('trims the name and collapses its inner whitespace', () => {
    expect(normalizeCategoryName('  Hair   Services  ')).toBe('Hair Services')
    expect(normalizeCategoryName('Hair\tServices')).toBe('Hair Services')
  })

  it('builds the same key for names that differ in case or spacing', () => {
    expect(categoryNameKey('  Hair   Services ')).toBe(categoryNameKey('hair services'))
    expect(categoryNameKey('HAIR SERVICES')).toBe(categoryNameKey('hair services'))
  })

  it('keeps the first spelling and drops the empty names', () => {
    expect(
      dedupeCategoryNames([
        '  Bridal Makeup  ',
        'bridal makeup',
        'Bridal  Makeup',
        '   ',
        'Nail Care',
        'nail care',
      ])
    ).toEqual(['Bridal Makeup', 'Nail Care'])
  })

  it('keeps the order of the list', () => {
    expect(dedupeCategoryNames(['B', 'A', 'C'])).toEqual(['B', 'A', 'C'])
  })

  // Regression: the dedupe used to compare every name with every name it had
  // already kept, so a long list of names blocked the event loop for seconds.
  it('deduplicates a long list in one pass', () => {
    const names = Array.from({ length: 50_000 }, (_, index) => 'Category ' + index)

    const startedAt = performance.now()
    const unique = dedupeCategoryNames(names)
    const elapsed = performance.now() - startedAt

    expect(unique).toHaveLength(50_000)
    // A quadratic dedupe of this list takes minutes, so a second is a wide
    // margin for a single pass.
    expect(elapsed).toBeLessThan(1000)
  })
})
