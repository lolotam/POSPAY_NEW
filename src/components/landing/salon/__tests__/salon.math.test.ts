/** @jest-environment node */
import {
  calculateSalonSplit,
  formatFils,
  type SalonSplitInput,
} from '../salon.math'

const visit: SalonSplitInput = {
  serviceFils: 30000,
  salmaSharePercent: 60,
  salmaRatePercent: 20,
  nouraRatePercent: 10,
  includeShampoo: true,
  returnedFullService: false,
}

describe('salon service illustration', () => {
  it('applies the personal rates to each stylist’s own share', () => {
    const sale = calculateSalonSplit(visit)
    expect(sale.salma).toMatchObject({ shareFils: 18000, commissionFils: 3600 })
    expect(sale.noura).toMatchObject({ shareFils: 12000, commissionFils: 1200 })
    expect(sale.invoiceFils).toBe(36000)
    expect(sale.totalCommissionFils).toBe(4800)
    const serviceOnly = calculateSalonSplit({ ...visit, includeShampoo: false })
    expect(serviceOnly.invoiceFils).toBe(30000)
    expect(serviceOnly.totalCommissionFils).toBe(4800)
  })

  it.each([true, false])('reverses the service alone when a product is included: %s', includeShampoo => {
    const credit = calculateSalonSplit({ ...visit, includeShampoo, returnedFullService: true })
    expect(credit.invoiceFils).toBe(includeShampoo ? 6000 : 0)
    expect(credit.reversalFils).toBe(30000)
    expect(credit.salma.originalCommissionFils).toBe(3600)
    expect(credit.noura.originalCommissionFils).toBe(1200)
    expect(credit.salma.commissionFils).toBe(0)
    expect(credit.noura.commissionFils).toBe(0)
    expect(credit.totalCommissionFils).toBe(0)
  })

  it.each([20000, 30000, 50000])('conserves every fils at all slider positions for %i', serviceFils => {
    for (let share = 5; share <= 95; share += 5) {
      const { salma, noura, totalCommissionFils } = calculateSalonSplit({
        ...visit, serviceFils, salmaSharePercent: share, salmaRatePercent: 5, nouraRatePercent: 50,
      })
      expect(salma.shareFils + noura.shareFils).toBe(serviceFils)
      expect(salma.sharePercent + noura.sharePercent).toBe(100)
      expect(salma.commissionFils * 20).toBe(salma.shareFils)
      expect(noura.commissionFils * 2).toBe(noura.shareFils)
      expect(Number.isInteger(totalCommissionFils)).toBe(true)
    }
  })

  it.each([[0, '0.000'], [5, '0.005'], [-3600, '-3.600'], [12345, '12.345']] as const)(
    'writes %i fils as %s dinars', (fils, value) => expect(formatFils(fils)).toBe(value),
  )
})
