import { computeSalarySlip } from '../compute-salary-slip'
import type { TenantDb } from '@/lib/db'

jest.mock('drizzle-orm', () => ({
  ...jest.requireActual('drizzle-orm'),
  eq: jest.fn(),
  and: jest.fn(),
  asc: jest.fn(),
  or: jest.fn(),
}))

describe('computeSalarySlip formula proration rounding', () => {
  it('carries unrounded formula output into proration and rounds once at the component boundary', async () => {
    const structureComponentsRows = [
      {
        componentId: 'comp-earn',
        overrideFormula: null,
        overrideAmount: null,
        sortOrder: 0,
        name: 'Prorated Bonus',
        abbreviation: 'PB',
        componentType: 'earning' as const,
        formulaExpression: 'base * 0.001145',
        defaultAmount: '0',
        isStatutory: false,
        isFlexibleBenefit: false,
        dependsOnPaymentDays: true,
        doNotIncludeInTotal: false,
        isPayableByEmployer: false,
      },
      {
        componentId: 'comp-ded',
        overrideFormula: null,
        overrideAmount: null,
        sortOrder: 1,
        name: 'Prorated Deduction',
        abbreviation: 'PD',
        componentType: 'deduction' as const,
        formulaExpression: 'base * 0.001145',
        defaultAmount: '0',
        isStatutory: false,
        isFlexibleBenefit: false,
        dependsOnPaymentDays: true,
        doNotIncludeInTotal: false,
        isPayableByEmployer: false,
      },
    ]

    const mockDb = {
      query: {
        employeeProfiles: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'emp-1',
            tenantId: 'tenant-1',
            baseSalary: '1000.00',
            salaryStructureId: 'struct-1',
          }),
        },
        salaryStructures: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'struct-1',
            name: 'Monthly',
            isActive: true,
          }),
        },
        employeeAdvances: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        tenants: {
          findFirst: jest.fn().mockResolvedValue({ currency: 'SAR' }),
        },
      },
      select: jest.fn().mockReturnValue({
        from: jest.fn().mockReturnValue({
          where: jest.fn().mockReturnValue({
            limit: jest.fn().mockResolvedValue([{ currency: 'SAR' }]),
          }),
          innerJoin: jest.fn().mockReturnValue({
            where: jest.fn().mockReturnValue({
              orderBy: jest.fn().mockResolvedValue(structureComponentsRows),
            }),
          }),
        }),
      }),
    } as unknown as TenantDb

    // 1000 * 0.001145 = 1.145; half attendance (15 / 30) = 0.5725 -> rounds once to 0.57 (not 0.58).
    const slip = await computeSalarySlip(mockDb, {
      employeeProfileId: 'emp-1',
      payrollMonth: 6,
      payrollYear: 2026,
      totalWorkingDays: 30,
      paymentDays: 15,
      includeAdvanceRecovery: false,
    })

    expect(slip.components[0].amount).toBe(0.57)
    expect(slip.components[1].amount).toBe(0.57)
    expect(slip.grossPay).toBe(0.57)
    expect(slip.totalDeductions).toBe(0.57)
    expect(slip.netPay).toBe(0)
  })
})
