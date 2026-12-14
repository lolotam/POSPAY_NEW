/** @jest-environment node */
import { acceptInviteSchema } from '@/lib/validation/schemas/auth'
import { setupCompleteSchema } from '@/lib/validation/schemas/settings'
import { userRoleValues } from '@/lib/validation/schemas/common'

describe('Invite and setup validation schemas', () => {
  // Regression: I-4 acceptInviteSchema allows existing-account credential lengths without full complexity rules
  describe('I-4: acceptInviteSchema password rules', () => {
    it('accepts a short non-empty password for existing-account verification', () => {
      const result = acceptInviteSchema.safeParse({ password: 'abc' })
      expect(result.success).toBe(true)
    })

    it('allows password to be omitted', () => {
      const result = acceptInviteSchema.safeParse({ fullName: 'Jane Doe' })
      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data.password).toBeUndefined()
      }
    })

    it('rejects an empty password string', () => {
      const result = acceptInviteSchema.safeParse({ password: '' })
      expect(result.success).toBe(false)
    })

    it('rejects a password exceeding 128 characters', () => {
      const result = acceptInviteSchema.safeParse({ password: 'a'.repeat(129) })
      expect(result.success).toBe(false)
    })
  })

  // Regression: C-1(d) setupUserSchema (via setupCompleteSchema.users) blocks owner and unknown roles
  describe('C-1(d): setupUserSchema role restrictions', () => {
    const assignableRoles = userRoleValues.filter((role) => role !== 'owner')

    it('rejects the owner role', () => {
      const result = setupCompleteSchema.safeParse({
        users: [{ email: 'staff@example.com', role: 'owner' }],
      })
      expect(result.success).toBe(false)
    })

    it('rejects an unknown role like superuser', () => {
      const result = setupCompleteSchema.safeParse({
        users: [{ email: 'staff@example.com', role: 'superuser' }],
      })
      expect(result.success).toBe(false)
    })

    it.each(assignableRoles)('accepts assignable role %s', (role) => {
      const result = setupCompleteSchema.safeParse({
        users: [{ email: 'staff@example.com', role }],
      })
      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data.users?.[0]?.role).toBe(role)
      }
    })

    it('leaves role undefined when omitted (no default applied by schema)', () => {
      const result = setupCompleteSchema.safeParse({
        users: [{ email: 'staff@example.com' }],
      })
      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data.users?.[0]?.role).toBeUndefined()
      }
    })
  })

  // Security P1: the categories of a new company are bounded, so a single
  // request cannot flood the seed and every name fits the categories.name
  // column, which is a varchar(255).
  describe('C-1(e): setupCompleteSchema selectedCategories bounds', () => {
    it('accepts fifty categories', () => {
      const result = setupCompleteSchema.safeParse({
        selectedCategories: Array.from({ length: 50 }, (_, index) => 'Category ' + index),
      })
      expect(result.success).toBe(true)
    })

    it('rejects more than fifty categories', () => {
      const result = setupCompleteSchema.safeParse({
        selectedCategories: Array.from({ length: 51 }, (_, index) => 'Category ' + index),
      })
      expect(result.success).toBe(false)
    })

    it('accepts a name of 255 characters', () => {
      const result = setupCompleteSchema.safeParse({
        selectedCategories: ['a'.repeat(255)],
      })
      expect(result.success).toBe(true)
    })

    it('rejects a name of 256 characters', () => {
      const result = setupCompleteSchema.safeParse({
        selectedCategories: ['a'.repeat(256)],
      })
      expect(result.success).toBe(false)
    })

    it('rejects an empty name', () => {
      const result = setupCompleteSchema.safeParse({
        selectedCategories: ['   '],
      })
      expect(result.success).toBe(false)
    })

    it('trims the name and collapses its inner whitespace', () => {
      const result = setupCompleteSchema.safeParse({
        selectedCategories: ['  Hair   Services  '],
      })
      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data.selectedCategories?.[0]).toBe('Hair Services')
      }
    })

    it('accepts a name of 255 characters with spaces around it', () => {
      const result = setupCompleteSchema.safeParse({
        selectedCategories: ['  ' + 'a'.repeat(255) + '  '],
      })
      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data.selectedCategories?.[0]).toHaveLength(255)
      }
    })

    it('rejects a name that is longer than 255 characters once the spaces are collapsed', () => {
      const result = setupCompleteSchema.safeParse({
        selectedCategories: ['a'.repeat(100) + '    ' + 'b'.repeat(155)],
      })
      expect(result.success).toBe(false)
    })
  })

  // Security: every list the setup wizard sends is bounded, so a single
  // request cannot flood the seed, and every string it sends fits the column
  // the seed writes it to.
  describe('setupCompleteSchema list bounds', () => {
    const listCases: Array<{
      field: string
      cap: number
      message: string
      build: (count: number) => Record<string, unknown>
    }> = [
      {
        field: 'warehouses',
        cap: 20,
        message: 'A company can start with at most 20 warehouses',
        build: (count) => ({
          warehouses: Array.from({ length: count }, (_, index) => ({
            name: 'Warehouse ' + index,
            code: 'WH' + index,
          })),
        }),
      },
      {
        field: 'costCenters',
        cap: 50,
        message: 'A company can start with at most 50 cost centers',
        build: (count) => ({
          costCenters: Array.from({ length: count }, (_, index) => 'Cost Center ' + index),
        }),
      },
      {
        field: 'bankAccounts',
        cap: 9,
        message: 'A company can start with at most 9 bank accounts',
        build: (count) => ({
          bankAccounts: Array.from({ length: count }, (_, index) => ({
            accountName: 'Account ' + index,
          })),
        }),
      },
      {
        field: 'paymentMethods',
        cap: 20,
        message: 'A POS profile can enable at most 20 payment methods',
        build: (count) => ({
          paymentMethods: Array.from({ length: count }, (_, index) => 'method_' + index),
        }),
      },
      {
        field: 'selectedServiceGroups',
        cap: 20,
        message: 'A company can start with at most 20 service groups',
        build: (count) => ({
          selectedServiceGroups: Array.from({ length: count }, (_, index) => ({
            name: 'Group ' + index,
            services: [],
          })),
        }),
      },
      {
        field: 'tableAreas',
        cap: 50,
        message: 'A restaurant can start with at most 50 table areas',
        build: (count) => ({
          tableAreas: Array.from({ length: count }, (_, index) => 'Area ' + index),
        }),
      },
      {
        field: 'users',
        cap: 50,
        message: 'A company can invite at most 50 users',
        build: (count) => ({
          users: Array.from({ length: count }, (_, index) => ({
            email: 'staff' + index + '@example.com',
            role: 'cashier',
          })),
        }),
      },
    ]

    it.each(listCases)('accepts $field at the cap of $cap', ({ cap, build }) => {
      const result = setupCompleteSchema.safeParse(build(cap))
      expect(result.success).toBe(true)
    })

    it.each(listCases)('refuses $field one over the cap of $cap', ({ cap, message, field, build }) => {
      const result = setupCompleteSchema.safeParse(build(cap + 1))
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.issues.map((issue) => issue.path.join('.'))).toContain(field)
        expect(result.error.issues[0].message).toBe(message)
      }
    })
  })

  // Security: every string of the setup wizard fits the column the seed
  // writes it to, so a request can never fail on a truncated value.
  describe('setupCompleteSchema field bounds', () => {
    const stringCases: Array<{
      field: string
      max: number
      build: (value: string) => Record<string, unknown>
      // The value that fills the column, for the fields that need a valid
      // value and not only a long one.
      value?: (length: number) => string
    }> = [
      {
        field: 'warehouses.0.name',
        max: 255,
        build: (value) => ({ warehouses: [{ name: value }] }),
      },
      {
        field: 'warehouses.0.code',
        max: 50,
        build: (value) => ({ warehouses: [{ code: value }] }),
      },
      {
        field: 'warehouses.0.address',
        max: 500,
        build: (value) => ({ warehouses: [{ address: value }] }),
      },
      {
        field: 'warehouses.0.phone',
        max: 50,
        build: (value) => ({ warehouses: [{ phone: value }] }),
      },
      {
        field: 'warehouses.0.email',
        max: 255,
        build: (value) => ({ warehouses: [{ email: value }] }),
      },
      {
        field: 'costCenters.0',
        max: 255,
        build: (value) => ({ costCenters: [value] }),
      },
      {
        field: 'bankAccounts.0.accountName',
        max: 255,
        build: (value) => ({ bankAccounts: [{ accountName: value }] }),
      },
      {
        field: 'bankAccounts.0.bankName',
        max: 255,
        build: (value) => ({ bankAccounts: [{ bankName: value }] }),
      },
      {
        field: 'bankAccounts.0.accountNumber',
        max: 100,
        build: (value) => ({ bankAccounts: [{ accountNumber: value }] }),
      },
      {
        field: 'bankAccounts.0.branchCode',
        max: 50,
        build: (value) => ({ bankAccounts: [{ branchCode: value }] }),
      },
      {
        field: 'paymentMethods.0',
        max: 30,
        build: (value) => ({ paymentMethods: [value] }),
      },
      {
        field: 'selectedServiceGroups.0.name',
        max: 255,
        build: (value) => ({ selectedServiceGroups: [{ name: value, services: [] }] }),
      },
      {
        field: 'selectedServiceGroups.0.description',
        max: 1000,
        build: (value) => ({ selectedServiceGroups: [{ name: 'Group', description: value, services: [] }] }),
      },
      {
        field: 'selectedServiceGroups.0.services.0.name',
        max: 255,
        build: (value) => ({ selectedServiceGroups: [{ name: 'Group', services: [{ name: value }] }] }),
      },
      {
        field: 'tableAreas.0',
        max: 100,
        build: (value) => ({ tableAreas: [value] }),
      },
      {
        field: 'users.0.email',
        max: 255,
        build: (value) => ({ users: [{ email: value }] }),
        // The address has to be a valid one, so only its tail is repeated.
        value: (length) => 'a'.repeat(length - '@example.com'.length) + '@example.com',
      },
    ]

    it.each(stringCases)('accepts a $field of $max characters', ({ max, build, value }) => {
      const result = setupCompleteSchema.safeParse(build(value ? value(max) : 'a'.repeat(max)))
      expect(result.success).toBe(true)
    })

    it.each(stringCases)('refuses a $field of one character over the column', ({ max, field, build, value }) => {
      const over = value ? value(max + 1) : 'a'.repeat(max + 1)
      const result = setupCompleteSchema.safeParse(build(over))
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.issues.map((issue) => issue.path.join('.'))).toContain(field)
      }
    })
  })

  // Security: the account overrides are a small map of setting names to
  // account numbers, so the keys, the values and the size of the map are
  // bounded too.
  describe('setupCompleteSchema accountOverrides bounds', () => {
    const accountNumber = (index: number) => String(1000 + index)

    it('accepts thirty overrides', () => {
      const overrides: Record<string, string> = {}
      for (let index = 0; index < 30; index += 1) {
        overrides['setting' + index] = accountNumber(index)
      }
      const result = setupCompleteSchema.safeParse({ accountOverrides: overrides })
      expect(result.success).toBe(true)
    })

    it('refuses thirty-one overrides', () => {
      const overrides: Record<string, string> = {}
      for (let index = 0; index < 31; index += 1) {
        overrides['setting' + index] = accountNumber(index)
      }
      const result = setupCompleteSchema.safeParse({ accountOverrides: overrides })
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.issues[0].message).toBe('A company can override at most 30 system accounts')
      }
    })

    it('accepts a setting name of 64 characters and refuses 65', () => {
      const accepted = setupCompleteSchema.safeParse({
        accountOverrides: { ['s'.repeat(64)]: '1110' },
      })
      expect(accepted.success).toBe(true)

      const refused = setupCompleteSchema.safeParse({
        accountOverrides: { ['s'.repeat(65)]: '1110' },
      })
      expect(refused.success).toBe(false)
    })

    it('accepts an account number of 20 characters and refuses 21', () => {
      const accepted = setupCompleteSchema.safeParse({
        accountOverrides: { defaultCashAccountId: '1'.repeat(20) },
      })
      expect(accepted.success).toBe(true)

      const refused = setupCompleteSchema.safeParse({
        accountOverrides: { defaultCashAccountId: '1'.repeat(21) },
      })
      expect(refused.success).toBe(false)
    })
  })

  // The wizard sends partial rows: an empty name is dropped before Zod runs
  // and a half-filled row has to stay valid.
  describe('setupCompleteSchema accepts the wizard payload', () => {
    it('accepts the rows the setup wizard builds', () => {
      const result = setupCompleteSchema.safeParse({
        warehouses: [{ name: '', code: '', isDefault: false }],
        costCenters: ['', 'Main'],
        bankAccounts: [{ accountName: '', bankName: '', accountNumber: '', isDefault: false }],
        paymentMethods: ['cash', 'card', 'bank_transfer'],
        selectedServiceGroups: [
          {
            name: 'Engine & Mechanical',
            description: 'Engine repairs and mechanical services',
            services: [{ name: 'Oil Change', defaultHours: 0.5, defaultRate: 30 }],
          },
        ],
        tableAreas: ['Main Hall', 'Outdoor', 'VIP'],
        users: [{ email: 'staff@example.com', role: 'cashier', sendInvite: true }],
        accountOverrides: { defaultCashAccountId: '1110' },
      })
      expect(result.success).toBe(true)
    })

    it('trims the names of the rows it accepts', () => {
      const result = setupCompleteSchema.safeParse({
        warehouses: [{ name: '  Main  ', code: '  MAIN  ' }],
        costCenters: ['  Main  '],
        bankAccounts: [{ accountName: '  Account  ' }],
        tableAreas: ['  Main Hall  '],
      })
      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data.warehouses?.[0]?.name).toBe('Main')
        expect(result.data.warehouses?.[0]?.code).toBe('MAIN')
        expect(result.data.costCenters?.[0]).toBe('Main')
        expect(result.data.bankAccounts?.[0]?.accountName).toBe('Account')
        expect(result.data.tableAreas?.[0]).toBe('Main Hall')
      }
    })
  })

  // Security: the services of a service group are bounded, and every number
  // they carry fits the column the seed writes it to: default_hours is a
  // decimal(6,2) and default_rate a decimal(14,3).
  describe('setupCompleteSchema service bounds', () => {
    const group = (services: unknown[]) => ({
      selectedServiceGroups: [{ name: 'Group', services }],
    })

    it('accepts fifty services in a group', () => {
      const result = setupCompleteSchema.safeParse(
        group(Array.from({ length: 50 }, (_, index) => ({ name: 'Service ' + index })))
      )
      expect(result.success).toBe(true)
    })

    it('refuses fifty-one services in a group', () => {
      const result = setupCompleteSchema.safeParse(
        group(Array.from({ length: 51 }, (_, index) => ({ name: 'Service ' + index })))
      )
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.issues.map((issue) => issue.path.join('.'))).toContain(
          'selectedServiceGroups.0.services'
        )
      }
    })

    it('accepts default hours of 9999.99 and refuses 10000', () => {
      const accepted = setupCompleteSchema.safeParse(
        group([{ name: 'Service', defaultHours: 9999.99 }])
      )
      expect(accepted.success).toBe(true)

      const refused = setupCompleteSchema.safeParse(
        group([{ name: 'Service', defaultHours: 10000 }])
      )
      expect(refused.success).toBe(false)
    })

    it('accepts a default rate of 99999999999.999 and refuses one digit more', () => {
      const accepted = setupCompleteSchema.safeParse(
        group([{ name: 'Service', defaultRate: 99999999999.999 }])
      )
      expect(accepted.success).toBe(true)

      const refused = setupCompleteSchema.safeParse(
        group([{ name: 'Service', defaultRate: 99999999999.9999 }])
      )
      expect(refused.success).toBe(false)
    })

    it('refuses negative hours, rates and labor rates', () => {
      expect(
        setupCompleteSchema.safeParse(group([{ name: 'Service', defaultHours: -1 }])).success
      ).toBe(false)
      expect(
        setupCompleteSchema.safeParse(group([{ name: 'Service', defaultRate: -1 }])).success
      ).toBe(false)
      expect(setupCompleteSchema.safeParse({ defaultLaborRate: -1 }).success).toBe(false)
    })
  })

  // Security: the labor rate and the names of the POS profile and of the
  // fiscal year fit the columns the seed writes them to:
  // service_types.default_rate is a decimal(14,3), pos_profiles.name is a
  // varchar(100) and fiscal_years.name is a varchar(50).
  describe('setupCompleteSchema setup column bounds', () => {
    it('accepts a labor rate of 99999999999.999 and refuses one digit more', () => {
      const accepted = setupCompleteSchema.safeParse({ defaultLaborRate: 99999999999.999 })
      expect(accepted.success).toBe(true)

      const refused = setupCompleteSchema.safeParse({ defaultLaborRate: 99999999999.9999 })
      expect(refused.success).toBe(false)
    })

    it('accepts a POS profile name of 100 characters and refuses 101', () => {
      const accepted = setupCompleteSchema.safeParse({ posProfileName: 'a'.repeat(100) })
      expect(accepted.success).toBe(true)

      const refused = setupCompleteSchema.safeParse({ posProfileName: 'a'.repeat(101) })
      expect(refused.success).toBe(false)
    })

    it('accepts a fiscal year name of 50 characters and refuses 51', () => {
      const accepted = setupCompleteSchema.safeParse({ fiscalYearName: 'a'.repeat(50) })
      expect(accepted.success).toBe(true)

      const refused = setupCompleteSchema.safeParse({ fiscalYearName: 'a'.repeat(51) })
      expect(refused.success).toBe(false)
    })

    it('trims the POS profile name and the fiscal year name', () => {
      const result = setupCompleteSchema.safeParse({
        posProfileName: '  Main POS  ',
        fiscalYearName: '  FY 2026  ',
      })
      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data.posProfileName).toBe('Main POS')
        expect(result.data.fiscalYearName).toBe('FY 2026')
      }
    })
  })

  // Security: the chart of accounts template that is not the numbered one
  // wrote a NULL account number into a NOT NULL column, so the template is
  // refused before the route touches the database.
  describe('setupCompleteSchema chart of accounts template', () => {
    it('accepts the numbered template', () => {
      const result = setupCompleteSchema.safeParse({ coaTemplate: 'numbered' })
      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data.coaTemplate).toBe('numbered')
      }
    })

    it('refuses the unnumbered template', () => {
      const result = setupCompleteSchema.safeParse({ coaTemplate: 'unnumbered' })
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.issues.map((issue) => issue.path.join('.'))).toContain('coaTemplate')
      }
    })

    it('refuses any other template', () => {
      const result = setupCompleteSchema.safeParse({ coaTemplate: 'numbered ' })
      expect(result.success).toBe(false)
    })

    it('accepts a request without a template', () => {
      const result = setupCompleteSchema.safeParse({})
      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data.coaTemplate).toBeUndefined()
      }
    })
  })

  // Security: the fiscal year is written to date columns, so a date that
  // does not exist is refused before it reaches Postgres, and the fiscal
  // year is a pair: a period that does not run forwards, and a period with
  // only one of its two dates, are refused too.
  describe('setupCompleteSchema fiscal year dates', () => {
    const period = { fiscalYearStart: '2026-01-01', fiscalYearEnd: '2026-12-31' }

    it('accepts a real period', () => {
      const result = setupCompleteSchema.safeParse(period)
      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data.fiscalYearStart).toBe('2026-01-01')
        expect(result.data.fiscalYearEnd).toBe('2026-12-31')
      }
    })

    it('accepts the leap day of a leap year', () => {
      const result = setupCompleteSchema.safeParse({
        fiscalYearStart: '2028-02-29',
        fiscalYearEnd: '2028-12-31',
      })
      expect(result.success).toBe(true)
    })

    it.each([
      '2026-02-30',
      '2025-02-29',
      '2026-13-01',
      '2026-00-10',
      '2026-01-32',
      '2026-1-5',
      '0000-01-01',
      'garbage',
    ])('refuses the start date %s', (fiscalYearStart) => {
      const result = setupCompleteSchema.safeParse({ ...period, fiscalYearStart })
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.issues.map((issue) => issue.path.join('.'))).toContain('fiscalYearStart')
      }
    })

    it.each([
      '2026-02-30',
      '2025-02-29',
      '2026-13-01',
      '2026-1-5',
      'garbage',
    ])('refuses the end date %s', (fiscalYearEnd) => {
      const result = setupCompleteSchema.safeParse({ ...period, fiscalYearEnd })
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.issues.map((issue) => issue.path.join('.'))).toContain('fiscalYearEnd')
      }
    })

    it('refuses a period that starts and ends on the same day', () => {
      const result = setupCompleteSchema.safeParse({
        fiscalYearStart: '2026-01-01',
        fiscalYearEnd: '2026-01-01',
      })
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.issues.map((issue) => issue.path.join('.'))).toContain('fiscalYearEnd')
      }
    })

    it('refuses a period that runs backwards', () => {
      const result = setupCompleteSchema.safeParse({
        fiscalYearStart: '2026-12-31',
        fiscalYearEnd: '2026-01-01',
      })
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.issues.map((issue) => issue.path.join('.'))).toContain('fiscalYearEnd')
      }
    })

    it('refuses a start date without an end date', () => {
      const result = setupCompleteSchema.safeParse({ fiscalYearStart: '2026-01-01' })
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.issues.map((issue) => issue.path.join('.'))).toContain('fiscalYearEnd')
      }
    })

    it('refuses an end date without a start date', () => {
      const result = setupCompleteSchema.safeParse({ fiscalYearEnd: '2026-12-31' })
      expect(result.success).toBe(false)
      if (!result.success) {
        expect(result.error.issues.map((issue) => issue.path.join('.'))).toContain('fiscalYearStart')
      }
    })

    it('accepts a request without any fiscal year date', () => {
      const result = setupCompleteSchema.safeParse({})
      expect(result.success).toBe(true)
      if (result.success) {
        expect(result.data.fiscalYearStart).toBeUndefined()
        expect(result.data.fiscalYearEnd).toBeUndefined()
      }
    })
  })
})

describe('setupCompleteSchema warehouses', () => {
  it('refuses two warehouses whose codes differ only in case', () => {
    const result = setupCompleteSchema.safeParse({ warehouses: [{ name: 'One', code: 'MAIN' }, { name: 'Two', code: 'main' }] })
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.issues.map((issue) => [issue.path.join('.'), issue.message])).toEqual([
        ['warehouses.1.code', 'Two warehouses cannot share the same code'],
      ])
    }
  })

  it('accepts distinct codes and warehouses without a code', () => {
    expect(setupCompleteSchema.safeParse({ warehouses: [{ name: 'One', code: 'MAIN' }, { name: 'Two', code: 'WH2' }, { name: 'Three' }, { name: 'Four' }] }).success).toBe(true)
  })
})
