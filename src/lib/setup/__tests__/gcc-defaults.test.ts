import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { defaultGccInsurers, GCC_CLAIM_HOTLINE_PLACEHOLDER } from '@/lib/data/default-gcc-insurers'
import { defaultVehicleTypes as globalVehicleTypes } from '@/lib/data/default-vehicle-types'
import { defaultInsuranceCompanies, defaultVehicleTypes } from '@/lib/setup/seed-data'

const REPO_ROOT = join(__dirname, '..', '..', '..', '..')

function readSource(relativePath: string): string {
  return readFileSync(join(REPO_ROOT, relativePath), 'utf8')
}

describe('the insurers a new company starts with', () => {
  it('names the insurers of the Gulf, Kuwait first', () => {
    const names = defaultGccInsurers.map((insurer) => insurer.name)

    expect(names).toContain('Gulf Insurance Group')
    expect(names).toContain('Warba Insurance')
    expect(names).toContain('Kuwait Insurance Company')
    expect(names).toContain('Al Ahleia Insurance Group')
    expect(names).toContain('Burgan Takaful Insurance')
    expect(defaultGccInsurers.length).toBeGreaterThanOrEqual(10)
  })

  it('carries no insurer of another market', () => {
    const names = defaultGccInsurers.map((insurer) => insurer.name.toLowerCase()).join(' ')

    expect(names).not.toMatch(/sri lanka/)
    expect(names).not.toMatch(/ceylinco/)
    expect(names).not.toMatch(/lanka/)
    expect(names).not.toMatch(/allianz/)
  })

  it('carries a neutral placeholder of the claim number', () => {
    for (const insurer of defaultGccInsurers) {
      expect(insurer.claimHotline).toBe(GCC_CLAIM_HOTLINE_PLACEHOLDER)
      expect(insurer.claimHotline).toMatch(/^\+965 XXXX XXXX$/)
    }
  })

  it('is the list the seed of a new company writes', () => {
    expect(defaultInsuranceCompanies.map((insurer) => insurer.name)).toEqual(
      defaultGccInsurers.map((insurer) => insurer.name),
    )
  })
})

describe('the vehicle types a new company starts with', () => {
  it('carries no three-wheeler and no lorry', () => {
    const names = defaultVehicleTypes.map((type) => type.name.toLowerCase())

    expect(names).not.toContain('three wheeler')
    expect(names).not.toContain('three-wheeler')
    expect(names).not.toContain('lorry')
  })

  it('carries the types of the market of the product', () => {
    const names = defaultVehicleTypes.map((type) => type.name.toLowerCase())

    expect(names).toContain('suv')
    expect(names).toContain('pickup truck')
    expect(names).toContain('van')
    expect(names).toContain('coupe')
  })

  it('carries no three-wheeler and no lorry in the system defaults either', () => {
    const names = globalVehicleTypes.map((type) => type.name.toLowerCase())

    expect(names).not.toContain('three-wheeler')
    expect(names).not.toContain('lorry')
    expect(names).toContain('suv')
    expect(names).toContain('pickup')
    expect(names).toContain('van')
    expect(names).toContain('coupe')
  })
})

describe('the screen of the insurance companies', () => {
  // The screen of the company is the one under the tenant path: the copy
  // under the legacy dashboard path is never rendered, because the layout of
  // that group redirects every request to the tenant path.
  it.each([
    'src/app/c/[slug]/insurance-companies/page.tsx',
  ])('%s offers the insurers of the Gulf and names no market of another one', (relativePath) => {
    const source = readSource(relativePath)

    expect(source).not.toMatch(/sri\s*lank/i)
    expect(source).not.toMatch(/011-/)
    // The label lives in the catalog since the text sweep; the page reads it from there.
    expect(readSource('messages/en/autoService.json')).toContain('Add default GCC insurers')
    expect(source).toContain('defaultGccInsurers')
  })
})
