/**
 * @jest-environment jsdom
 *
 * The location answer arrives late. When the visitor has already picked a
 * country, a date format or a time format, the answer must leave the form
 * alone, and an answer that names the country the form already shows must
 * change nothing either.
 */

import { act, renderHook } from '@testing-library/react'
import {
  resolveGeoCountryPreselect,
  useGeoCountryPreselect,
  type GeoCountryForm,
  type GeoCountryTouched,
} from '../useGeoCountryPreselect'

interface FormState extends GeoCountryForm {
  name: string
}

const initialState: FormState = {
  name: 'Al Shaya Trading',
  country: 'KW',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '12h',
}

const untouched: GeoCountryTouched = { country: false, dateFormat: false, timeFormat: false }

describe('the country a location answer preselects', () => {
  it('fills in the country and the formats of the detected country', () => {
    const next = resolveGeoCountryPreselect(initialState, 'SA', untouched)

    expect(next.country).toBe('SA')
    expect(next.dateFormat).toBe('DD/MM/YYYY')
    expect(next.timeFormat).toBe('12h')
    expect(next.name).toBe('Al Shaya Trading')
  })

  it('keeps the Kuwait default for a country outside the GCC', () => {
    const next = resolveGeoCountryPreselect(initialState, 'US', untouched)

    expect(next.country).toBe('KW')
  })

  it('changes nothing when the detected country is the one the form shows', () => {
    const next = resolveGeoCountryPreselect(initialState, 'KW', untouched)

    expect(next).toBe(initialState)
  })

  it('changes nothing when the visitor has picked the country', () => {
    const current = { ...initialState, country: 'AE' }
    const next = resolveGeoCountryPreselect(current, 'SA', { ...untouched, country: true })

    expect(next).toBe(current)
  })

  it('changes nothing when the visitor has picked a date format', () => {
    const current = { ...initialState, dateFormat: 'YYYY-MM-DD' }
    const next = resolveGeoCountryPreselect(current, 'SA', { ...untouched, dateFormat: true })

    expect(next).toBe(current)
  })

  it('changes nothing when the visitor has picked a time format', () => {
    const current = { ...initialState, timeFormat: '24h' }
    const next = resolveGeoCountryPreselect(current, 'SA', { ...untouched, timeFormat: true })

    expect(next).toBe(current)
  })

  it('changes nothing when the answer holds no country', () => {
    const next = resolveGeoCountryPreselect(initialState, null, untouched)

    expect(next).toBe(initialState)
  })
})

describe('a late location answer', () => {
  const originalFetch = global.fetch

  interface Deferred<T> {
    promise: Promise<T>
    resolve: (value: T) => void
  }

  function deferred<T>(): Deferred<T> {
    let resolve!: (value: T) => void
    const promise = new Promise<T>((res) => {
      resolve = res
    })

    return { promise, resolve }
  }

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('does not overwrite the date format the visitor picked while it was on its way', async () => {
    const response = deferred<Response>()
    global.fetch = jest.fn(() => response.promise) as unknown as typeof fetch

    const touched = { current: { ...untouched } }
    let state: FormState = { ...initialState }

    const setFormData = (updater: (previous: FormState) => FormState) => {
      state = updater(state)
    }

    renderHook(() => useGeoCountryPreselect(setFormData, touched))

    // The visitor picks a date format before the location answers.
    touched.current.dateFormat = true
    state = { ...state, dateFormat: 'YYYY-MM-DD' }

    await act(async () => {
      response.resolve({
        ok: true,
        json: () => Promise.resolve({ country: 'SA' }),
      } as unknown as Response)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(state.country).toBe('KW')
    expect(state.dateFormat).toBe('YYYY-MM-DD')
  })

  it('preselects the country when nothing was touched before the answer arrived', async () => {
    const response = deferred<Response>()
    global.fetch = jest.fn(() => response.promise) as unknown as typeof fetch

    const touched = { current: { ...untouched } }
    let state: FormState = { ...initialState }

    const setFormData = (updater: (previous: FormState) => FormState) => {
      state = updater(state)
    }

    renderHook(() => useGeoCountryPreselect(setFormData, touched))

    await act(async () => {
      response.resolve({
        ok: true,
        json: () => Promise.resolve({ country: 'SA' }),
      } as unknown as Response)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })

    expect(state.country).toBe('SA')
  })
})
