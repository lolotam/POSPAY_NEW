import { render } from '@testing-library/react'
import { ProductThemeScope } from '@/components/providers/ProductThemeScope'

const mockUsePathname = jest.fn<string | null, []>()
let mockPhase2Enabled = false

jest.mock('next/navigation', () => ({
  usePathname: () => mockUsePathname(),
}))

jest.mock('@/lib/navigation/product-theme', () => {
  const actual = jest.requireActual<typeof import('@/lib/navigation/product-theme')>(
    '@/lib/navigation/product-theme',
  )
  const mocked = Object.assign({}, actual)
  Object.defineProperty(mocked, 'POSPAY_PHASE2_ENABLED', {
    enumerable: true,
    configurable: true,
    get: () => mockPhase2Enabled,
  })
  return mocked
})

describe('ProductThemeScope', () => {
  afterEach(() => {
    delete document.documentElement.dataset.theme
    mockPhase2Enabled = false
    mockUsePathname.mockReset()
  })

  it('sets data-theme on /design-system and keeps it on the landing home', () => {
    mockPhase2Enabled = false
    mockUsePathname.mockReturnValue('/design-system')

    const { rerender } = render(<ProductThemeScope />)
    expect(document.documentElement.dataset.theme).toBe('pospay')

    // The landing carries the scope whatever the Phase 2 flag says.
    mockUsePathname.mockReturnValue('/')
    rerender(<ProductThemeScope />)
    expect(document.documentElement.dataset.theme).toBe('pospay')
  })

  it('removes data-theme on a route that is neither a landing path nor a product path', () => {
    mockPhase2Enabled = false
    mockUsePathname.mockReturnValue('/design-system')

    const { rerender } = render(<ProductThemeScope />)
    expect(document.documentElement.dataset.theme).toBe('pospay')

    mockUsePathname.mockReturnValue('/login')
    rerender(<ProductThemeScope />)
    expect(document.documentElement.dataset.theme).toBeUndefined()
  })

  it('does not set data-theme on /c/acme/pos when Phase 2 flag is off', () => {
    mockPhase2Enabled = false
    mockUsePathname.mockReturnValue('/c/acme/pos')

    render(<ProductThemeScope />)
    expect(document.documentElement.dataset.theme).toBeUndefined()
  })

  it('sets data-theme on /c/acme/pos and keeps it on /about when Phase 2 flag is on', () => {
    mockPhase2Enabled = true
    mockUsePathname.mockReturnValue('/c/acme/pos')

    const { rerender } = render(<ProductThemeScope />)
    expect(document.documentElement.dataset.theme).toBe('pospay')

    // /about is a landing path, so it keeps the scope.
    mockUsePathname.mockReturnValue('/about')
    rerender(<ProductThemeScope />)
    expect(document.documentElement.dataset.theme).toBe('pospay')
  })

  it('removes data-theme when the product scope is left for a plain route', () => {
    mockPhase2Enabled = true
    mockUsePathname.mockReturnValue('/c/acme/pos')

    const { rerender } = render(<ProductThemeScope />)
    expect(document.documentElement.dataset.theme).toBe('pospay')

    mockUsePathname.mockReturnValue('/login')
    rerender(<ProductThemeScope />)
    expect(document.documentElement.dataset.theme).toBeUndefined()
  })

  it('sets data-theme on the account portal and keeps it across /account pages', () => {
    mockPhase2Enabled = true
    mockUsePathname.mockReturnValue('/account')

    const { rerender } = render(<ProductThemeScope />)
    expect(document.documentElement.dataset.theme).toBe('pospay')

    mockUsePathname.mockReturnValue('/account/companies/new')
    rerender(<ProductThemeScope />)
    expect(document.documentElement.dataset.theme).toBe('pospay')

    mockUsePathname.mockReturnValue('/login')
    rerender(<ProductThemeScope />)
    expect(document.documentElement.dataset.theme).toBeUndefined()
  })
})
