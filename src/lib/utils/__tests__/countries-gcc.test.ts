import {
  GCC_COUNTRY_CODES,
  gccCountries,
  countries,
  getCountryByCode,
  isGccCountry,
  resolveGccCountry,
  toGccCountryCode,
} from '@/lib/utils/countries'

describe('GCC country list', () => {
  it('exposes the six GCC country codes', () => {
    expect([...GCC_COUNTRY_CODES]).toEqual(['KW', 'SA', 'AE', 'QA', 'BH', 'OM'])
  })

  it('lists the six GCC countries with Kuwait first', () => {
    expect(gccCountries.map(c => c.code)).toEqual(['KW', 'SA', 'AE', 'QA', 'BH', 'OM'])
    expect(gccCountries[0].name).toBe('Kuwait')
  })

  it('keeps every country in the full list so existing companies still resolve', () => {
    expect(countries.length).toBeGreaterThan(gccCountries.length)
    expect(getCountryByCode('LK')?.name).toBe('Sri Lanka')
    expect(getCountryByCode('US')?.currency).toBe('USD')
  })

  it('recognises only the GCC codes as GCC', () => {
    expect(isGccCountry('KW')).toBe(true)
    expect(isGccCountry('OM')).toBe(true)
    expect(isGccCountry('LK')).toBe(false)
    expect(isGccCountry('US')).toBe(false)
  })

  it('falls back to Kuwait for a missing or non-GCC detection', () => {
    expect(resolveGccCountry('SA')).toBe('SA')
    expect(resolveGccCountry('LK')).toBe('KW')
    expect(resolveGccCountry(null)).toBe('KW')
    expect(resolveGccCountry(undefined)).toBe('KW')
  })
})

describe('the GCC country of a value', () => {
  it('reads a country code', () => {
    expect(toGccCountryCode('QA')).toBe('QA')
    expect(toGccCountryCode('qa')).toBe('QA')
    expect(toGccCountryCode(' SA ')).toBe('SA')
  })

  it('reads a country name', () => {
    expect(toGccCountryCode('Qatar')).toBe('QA')
    expect(toGccCountryCode('United Arab Emirates')).toBe('AE')
    expect(toGccCountryCode('kuwait')).toBe('KW')
  })

  it('knows no country for a country outside the GCC', () => {
    expect(toGccCountryCode('LK')).toBeNull()
    expect(toGccCountryCode('')).toBeNull()
    expect(toGccCountryCode('   ')).toBeNull()
    expect(toGccCountryCode(null)).toBeNull()
    expect(toGccCountryCode(undefined)).toBeNull()
  })
})
