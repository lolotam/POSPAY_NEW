/** @jest-environment node */
import { splitScenario } from '@/lib/db/test-support/split-scenario'
import { createGLEntries, reverseGLEntries, resolveServiceChargePostingEvidence } from '@/lib/accounting/gl'
import { postSaleToGL } from '@/lib/accounting/auto-post'

type Scenario = ReturnType<typeof splitScenario>

async function createIncomeAccount(s: Scenario, name: string, tenantId?: string) {
  const id = crypto.randomUUID()
  await s.rows(
    `insert into chart_of_accounts
      (id, tenant_id, name, account_number, root_type, account_type, is_group, is_active, currency)
     values ($1,$2,$3,$4,'income','income_account',false,true,'KWD')`,
    [id, tenantId ?? s.f.a.tenantId, name, 'GL-' + id.slice(0, 8)],
  )
  return id
}

async function createCostCenter(s: Scenario, name: string, tenantId?: string) {
  const id = crypto.randomUUID()
  await s.rows(
    'insert into cost_centers (id, tenant_id, name) values ($1,$2,$3)',
    [id, tenantId ?? s.f.a.tenantId, name],
  )
  return id
}

async function postVoucher(
  s: Scenario,
  input: { voucherId?: string; voucherType?: string; voucherNumber?: string; entries: Parameters<typeof createGLEntries>[1]['entries'] },
) {
  const voucherId = input.voucherId ?? crypto.randomUUID()
  await s.db.transaction((tx) =>
    createGLEntries(tx, {
      tenantId: s.f.a.tenantId,
      postingDate: '2026-12-15',
      voucherType: input.voucherType ?? 'sale',
      voucherId,
      voucherNumber: input.voucherNumber ?? 'INV-9001',
      fiscalYearId: s.f.accounts.fiscalYearId,
      entries: input.entries,
    }),
  )
  return voucherId
}

async function glLineRows(s: Scenario, voucherId: string) {
  return s.rows(
    `select account_id, debit, credit, line_kind, cost_center_id, remarks, voucher_number, voucher_type
     from gl_entries where tenant_id=$1 and voucher_id=$2
     order by (remarks like 'Reversal:%'), line_kind nulls last, credit desc, debit desc`,
    [s.f.a.tenantId, voucherId],
  )
}

describe('service charge GL identity and reversal', () => {
  it('persists goods and service classification on the same account and reads it back', async () => {
    const s = splitScenario()
    const income = s.f.accounts.accounts.income
    const receivable = s.f.accounts.accounts.receivable
    const voucherId = await postVoucher(s, {
      entries: [
        { accountId: receivable, debit: '11.000', remarks: 'Sale receivable' },
        { accountId: income, credit: '1.000', lineKind: 'service_charge', remarks: 'Service charge revenue' },
        { accountId: income, credit: '10.000', lineKind: 'goods', remarks: 'Sales revenue' },
      ],
    })
    const rows = await glLineRows(s, voucherId)
    const typed = rows.filter((row) => row.line_kind !== null)
    expect(typed).toHaveLength(2)
    expect(typed.every((row) => row.account_id === income)).toBe(true)
    expect(typed.find((row) => row.line_kind === 'goods')).toMatchObject({
      account_id: income, debit: '0.000', credit: '10.000',
    })
    expect(typed.find((row) => row.line_kind === 'service_charge')).toMatchObject({
      account_id: income, debit: '0.000', credit: '1.000',
    })
  })

  it('refuses two-sided, negative and non-sale service lines', async () => {
    const s = splitScenario()
    const income = s.f.accounts.accounts.income
    const receivable = s.f.accounts.accounts.receivable
    await expect(postVoucher(s, {
      entries: [
        { accountId: receivable, debit: '11.000', remarks: 'Sale receivable' },
        { accountId: income, debit: '1.000', credit: '1.000', lineKind: 'service_charge' },
        { accountId: income, credit: '11.000', lineKind: 'goods' },
      ],
    })).rejects.toThrow()
    await expect(postVoucher(s, {
      entries: [
        { accountId: receivable, debit: '11.000', remarks: 'Sale receivable' },
        { accountId: income, debit: '-1.000', lineKind: 'service_charge' },
        { accountId: income, credit: '10.000', lineKind: 'goods' },
      ],
    })).rejects.toThrow()
    await expect(postVoucher(s, {
      voucherType: 'payment',
      entries: [
        { accountId: receivable, debit: '1.000', lineKind: 'service_charge' },
        { accountId: income, credit: '1.000', lineKind: 'goods' },
      ],
    })).rejects.toThrow(/not allowed/)
  })

  it('resolves the original typed credit by voucher even when remarks changed and other vouchers exist', async () => {
    const s = splitScenario()
    const income = s.f.accounts.accounts.income
    const receivable = s.f.accounts.accounts.receivable
    const costCenter = await createCostCenter(s, 'Service Center')
    const originalSaleId = crypto.randomUUID()
    await postVoucher(s, {
      voucherId: originalSaleId,
      voucherNumber: 'INV-100',
      entries: [
        { accountId: receivable, debit: '11.000', remarks: 'Sale receivable' },
        { accountId: income, credit: '1.000', lineKind: 'service_charge', costCenterId: costCenter, remarks: 'Old wording' },
        { accountId: income, credit: '10.000', lineKind: 'goods', costCenterId: costCenter, remarks: 'Sales revenue' },
      ],
    })
    await postVoucher(s, {
      voucherId: crypto.randomUUID(),
      voucherNumber: 'INV-OTHER',
      entries: [
        { accountId: receivable, debit: '5.500', remarks: 'Sale receivable' },
        { accountId: income, credit: '0.500', lineKind: 'service_charge', costCenterId: costCenter, remarks: 'Service charge revenue' },
        { accountId: income, credit: '5.000', lineKind: 'goods', costCenterId: costCenter, remarks: 'Sales revenue' },
      ],
    })
    const evidence = await s.db.transaction((tx) =>
      resolveServiceChargePostingEvidence(tx, {
        tenantId: s.f.a.tenantId, originalSaleId, originalServiceAmount: '1.000',
      }),
    )
    expect(evidence).toEqual({ status: 'available', accountId: income, costCenterId: costCenter })
  })

  it('reports a missing original posting when the voucher or typed credit is absent', async () => {
    const s = splitScenario()
    const income = s.f.accounts.accounts.income
    const receivable = s.f.accounts.accounts.receivable
    const missingVoucher = await s.db.transaction((tx) =>
      resolveServiceChargePostingEvidence(tx, {
        tenantId: s.f.a.tenantId, originalSaleId: crypto.randomUUID(), originalServiceAmount: '1.000',
      }),
    )
    expect(missingVoucher).toEqual({ status: 'missing' })
    const saleId = await postVoucher(s, {
      entries: [
        { accountId: receivable, debit: '10.000', remarks: 'Sale receivable' },
        { accountId: income, credit: '10.000', lineKind: 'goods', remarks: 'Sales revenue' },
      ],
    })
    const noTypedCredit = await s.db.transaction((tx) =>
      resolveServiceChargePostingEvidence(tx, {
        tenantId: s.f.a.tenantId, originalSaleId: saleId, originalServiceAmount: '1.000',
      }),
    )
    expect(noTypedCredit).toEqual({ status: 'missing' })
  })

  it('marks duplicated typed service credits as unusable', async () => {
    const s = splitScenario()
    const income = s.f.accounts.accounts.income
    const receivable = s.f.accounts.accounts.receivable
    const saleId = await postVoucher(s, {
      entries: [
        { accountId: receivable, debit: '11.000', remarks: 'Sale receivable' },
        { accountId: income, credit: '0.500', lineKind: 'service_charge', remarks: 'Service charge revenue' },
        { accountId: income, credit: '0.500', lineKind: 'service_charge', remarks: 'Service charge revenue' },
        { accountId: income, credit: '10.000', lineKind: 'goods', remarks: 'Sales revenue' },
      ],
    })
    const evidence = await s.db.transaction((tx) =>
      resolveServiceChargePostingEvidence(tx, {
        tenantId: s.f.a.tenantId, originalSaleId: saleId, originalServiceAmount: '1.000',
      }),
    )
    expect(evidence.status).toBe('unusable')
  })

  it('marks a typed credit whose amount differs from the stored service as unusable', async () => {
    const s = splitScenario()
    const income = s.f.accounts.accounts.income
    const receivable = s.f.accounts.accounts.receivable
    const saleId = await postVoucher(s, {
      entries: [
        { accountId: receivable, debit: '11.000', remarks: 'Sale receivable' },
        { accountId: income, credit: '0.400', lineKind: 'service_charge', remarks: 'Service charge revenue' },
        { accountId: income, credit: '10.600', lineKind: 'goods', remarks: 'Sales revenue' },
      ],
    })
    const evidence = await s.db.transaction((tx) =>
      resolveServiceChargePostingEvidence(tx, {
        tenantId: s.f.a.tenantId, originalSaleId: saleId, originalServiceAmount: '1.000',
      }),
    )
    expect(evidence.status).toBe('unusable')
  })

  it('marks inactive, group and wrong-root original service accounts as unusable', async () => {
    const s = splitScenario()
    const receivable = s.f.accounts.accounts.receivable
    const cases: Array<{ name: string; mutate: string; value: string }> = [
      { name: 'Inactive', mutate: 'is_active=$1', value: 'false' },
      { name: 'Group', mutate: 'is_group=$1', value: 'true' },
      { name: 'Expense', mutate: "root_type=$1, account_type='expense_account'", value: 'expense' },
    ]
    for (const item of cases) {
      const account = await createIncomeAccount(s, item.name + ' Service')
      const saleId = await postVoucher(s, {
        entries: [
          { accountId: receivable, debit: '11.000', remarks: 'Sale receivable' },
          { accountId: account, credit: '1.000', lineKind: 'service_charge', remarks: 'Service charge revenue' },
          { accountId: account, credit: '10.000', lineKind: 'goods', remarks: 'Sales revenue' },
        ],
      })
      await s.rows(`update chart_of_accounts set ${item.mutate} where id=$2`, [item.value, account])
      const evidence = await s.db.transaction((tx) =>
        resolveServiceChargePostingEvidence(tx, {
          tenantId: s.f.a.tenantId, originalSaleId: saleId, originalServiceAmount: '1.000',
        }),
      )
      expect(evidence.status).toBe('unusable')
    }
  })

  it('marks a foreign original service account or cost center as unusable', async () => {
    const s = splitScenario()
    const receivable = s.f.accounts.accounts.receivable
    const foreignAccount = await createIncomeAccount(s, 'Foreign Service', s.f.b.tenantId)
    // The corrupted historical voucher is written raw: the ledger writer refuses
    // a foreign account, while the evidence reader must still classify the row.
    const saleId = crypto.randomUUID()
    await s.rows(
      `insert into gl_entries (tenant_id, posting_date, account_id, debit, credit, voucher_type, voucher_id,
         voucher_number, line_kind, remarks)
       values ($1,'2026-12-15',$2,'11.000','0.000','sale',$3,'INV-FOREIGN-1',null,'Sale receivable'),
              ($1,'2026-12-15',$4,'0.000','1.000','sale',$3,'INV-FOREIGN-1','service_charge','Service charge revenue'),
              ($1,'2026-12-15',$4,'0.000','10.000','sale',$3,'INV-FOREIGN-1','goods','Sales revenue')`,
      [s.f.a.tenantId, receivable, saleId, foreignAccount],
    )
    const foreignAccountEvidence = await s.db.transaction((tx) =>
      resolveServiceChargePostingEvidence(tx, {
        tenantId: s.f.a.tenantId, originalSaleId: saleId, originalServiceAmount: '1.000',
      }),
    )
    expect(foreignAccountEvidence.status).toBe('unusable')

    const localAccount = await createIncomeAccount(s, 'Local Service')
    const foreignCenter = await createCostCenter(s, 'Foreign Center', s.f.b.tenantId)
    const secondSaleId = crypto.randomUUID()
    await s.rows(
      `insert into gl_entries (tenant_id, posting_date, account_id, debit, credit, voucher_type, voucher_id,
         voucher_number, line_kind, cost_center_id, remarks)
       values ($1,'2026-12-15',$2,'11.000','0.000','sale',$3,'INV-FOREIGN-2',null,null,'Sale receivable'),
              ($1,'2026-12-15',$5,'0.000','1.000','sale',$3,'INV-FOREIGN-2','service_charge',$4,'Service charge revenue'),
              ($1,'2026-12-15',$5,'0.000','10.000','sale',$3,'INV-FOREIGN-2','goods',null,'Sales revenue')`,
      [s.f.a.tenantId, receivable, secondSaleId, foreignCenter, localAccount],
    )
    const foreignCenterEvidence = await s.db.transaction((tx) =>
      resolveServiceChargePostingEvidence(tx, {
        tenantId: s.f.a.tenantId, originalSaleId: secondSaleId, originalServiceAmount: '1.000',
      }),
    )
    expect(foreignCenterEvidence.status).toBe('unusable')
  })

  it('ignores reversal rows when resolving the original posting and excludes other tenants', async () => {
    const s = splitScenario()
    const income = s.f.accounts.accounts.income
    const receivable = s.f.accounts.accounts.receivable
    const saleId = await postVoucher(s, {
      voucherNumber: 'INV-ORIG',
      entries: [
        { accountId: receivable, debit: '11.000', remarks: 'Sale receivable' },
        { accountId: income, credit: '1.000', lineKind: 'service_charge', remarks: 'Service charge revenue' },
        { accountId: income, credit: '10.000', lineKind: 'goods', remarks: 'Sales revenue' },
      ],
    })
    await s.db.transaction((tx) => reverseGLEntries(tx, s.f.a.tenantId, 'sale', saleId))
    const evidence = await s.db.transaction((tx) =>
      resolveServiceChargePostingEvidence(tx, {
        tenantId: s.f.a.tenantId, originalSaleId: saleId, originalServiceAmount: '1.000',
      }),
    )
    expect(evidence).toEqual({ status: 'available', accountId: income, costCenterId: null })
  })

  it('reverses a voucher preserving lineKind, account and cost center exactly once', async () => {
    const s = splitScenario()
    const income = s.f.accounts.accounts.income
    const receivable = s.f.accounts.accounts.receivable
    const costCenter = await createCostCenter(s, 'Reversal Center')
    const voucherId = await postVoucher(s, {
      voucherNumber: 'INV-REVERSAL',
      entries: [
        { accountId: receivable, debit: '11.000', costCenterId: costCenter, remarks: 'Sale receivable' },
        { accountId: income, credit: '1.000', lineKind: 'service_charge', costCenterId: costCenter, remarks: 'Service charge revenue' },
        { accountId: income, credit: '10.000', lineKind: 'goods', costCenterId: costCenter, remarks: 'Sales revenue' },
      ],
    })
    const original = await glLineRows(s, voucherId)
    const reversalIds = await s.db.transaction((tx) =>
      reverseGLEntries(tx, s.f.a.tenantId, 'sale', voucherId),
    )
    expect(reversalIds).toHaveLength(original.length)
    const rows = await glLineRows(s, voucherId)
    const reversals = rows.filter((row) => String(row.remarks ?? '').startsWith('Reversal:'))
    expect(reversals).toHaveLength(original.length)
    const serviceReversal = reversals.find((row) => row.line_kind === 'service_charge')
    expect(serviceReversal).toMatchObject({
      account_id: income, debit: '1.000', credit: '0.000', cost_center_id: costCenter,
      line_kind: 'service_charge', voucher_number: 'REV-INV-REVERSAL',
    })
    expect(serviceReversal?.remarks).toBe('Reversal: Service charge revenue')
    const goodsReversal = reversals.find((row) => row.line_kind === 'goods')
    expect(goodsReversal).toMatchObject({
      account_id: income, debit: '10.000', credit: '0.000', cost_center_id: costCenter,
      line_kind: 'goods', voucher_number: 'REV-INV-REVERSAL',
    })
    const second = await s.db.transaction((tx) =>
      reverseGLEntries(tx, s.f.a.tenantId, 'sale', voucherId),
    )
    expect(second).toEqual([])
    expect(await glLineRows(s, voucherId)).toHaveLength(rows.length)

    // R02: identity, account and cost center survive changed remarks and renamed labels with no duplicate reversal.
    const renamedAccount = await createIncomeAccount(s, 'Original Service Label')
    const renamedCenter = await createCostCenter(s, 'Original Center Label')
    const renamedVoucherId = await postVoucher(s, {
      voucherNumber: 'INV-R02',
      entries: [
        { accountId: receivable, debit: '11.000', costCenterId: renamedCenter, remarks: 'Altered header note' },
        { accountId: renamedAccount, credit: '1.000', lineKind: 'service_charge', costCenterId: renamedCenter, remarks: 'Unrelated line wording' },
        { accountId: renamedAccount, credit: '10.000', lineKind: 'goods', costCenterId: renamedCenter, remarks: 'Altered merchandise wording' },
      ],
    })
    await s.rows(
      "update chart_of_accounts set name='Renamed Revenue Label' where tenant_id=$1 and id=$2",
      [s.f.a.tenantId, renamedAccount],
    )
    await s.rows(
      "update cost_centers set name='Renamed Center Label' where tenant_id=$1 and id=$2",
      [s.f.a.tenantId, renamedCenter],
    )
    expect(await s.db.transaction((tx) =>
      resolveServiceChargePostingEvidence(tx, {
        tenantId: s.f.a.tenantId, originalSaleId: renamedVoucherId, originalServiceAmount: '1.000',
      }),
    )).toEqual({ status: 'available', accountId: renamedAccount, costCenterId: renamedCenter })
    const renamedOriginal = await glLineRows(s, renamedVoucherId)
    const renamedReversalIds = await s.db.transaction((tx) =>
      reverseGLEntries(tx, s.f.a.tenantId, 'sale', renamedVoucherId),
    )
    expect(renamedReversalIds).toHaveLength(renamedOriginal.length)
    const renamedRows = await glLineRows(s, renamedVoucherId)
    const renamedReversals = renamedRows.filter((row) => String(row.remarks ?? '').startsWith('Reversal:'))
    expect(renamedReversals).toHaveLength(renamedOriginal.length)
    expect(renamedReversals.find((row) => row.line_kind === 'service_charge')).toMatchObject({
      account_id: renamedAccount, debit: '1.000', credit: '0.000', cost_center_id: renamedCenter,
      line_kind: 'service_charge', voucher_number: 'REV-INV-R02',
      remarks: 'Reversal: Unrelated line wording',
    })
    expect(renamedReversals.find((row) => row.line_kind === 'goods')).toMatchObject({
      account_id: renamedAccount, debit: '10.000', credit: '0.000', cost_center_id: renamedCenter,
      line_kind: 'goods', voucher_number: 'REV-INV-R02',
      remarks: 'Reversal: Altered merchandise wording',
    })
    expect(await s.db.transaction((tx) =>
      reverseGLEntries(tx, s.f.a.tenantId, 'sale', renamedVoucherId),
    )).toEqual([])
    expect(await glLineRows(s, renamedVoucherId)).toHaveLength(renamedRows.length)
  })

  it('protects the original service account and cost center on a posted return', async () => {
    const s = splitScenario()
    const incomeA = s.f.accounts.accounts.income
    const incomeB = await createIncomeAccount(s, 'Return Current Income')
    const centerA = await createCostCenter(s, 'Original Center')
    const centerB = await createCostCenter(s, 'Current Center')
    await s.rows(
      'update accounting_settings set default_income_account_id=$1, default_cost_center_id=$2 where tenant_id=$3',
      [incomeB, centerB, s.f.a.tenantId],
    )
    try {
      const saleId = crypto.randomUUID()
      await s.db.transaction((tx) => postSaleToGL(tx, s.f.a.tenantId, {
        saleId,
        invoiceNumber: 'INV-RET-1',
        saleDate: '2026-12-15',
        subtotal: '4.000',
        tax: '0.000',
        discount: '0.000',
        total: '4.400',
        amountPaid: '4.400',
        creditAmount: '0.000',
        costOfGoodsSold: '0.000',
        paymentMethod: 'cash',
        isReturn: true,
        refundMethod: 'cash',
        costCenterId: centerB,
        serviceAmount: '0.400',
        originalServicePosting: { accountId: incomeA, costCenterId: centerA },
      }))
      const rows = await glLineRows(s, saleId)
      const service = rows.find((row) => row.line_kind === 'service_charge')
      expect(service).toMatchObject({
        account_id: incomeA, debit: '0.400', credit: '0.000', cost_center_id: centerA,
      })
      const goods = rows.find((row) => row.line_kind === 'goods')
      expect(goods).toMatchObject({
        account_id: incomeB, debit: '4.000', credit: '0.000', cost_center_id: centerB,
      })
      const [balanced] = await s.rows(
        `select coalesce(sum(debit),0)=coalesce(sum(credit),0) as balanced
         from gl_entries where tenant_id=$1 and voucher_id=$2 and voucher_type='refund'`,
        [s.f.a.tenantId, saleId],
      )
      expect(balanced.balanced).toBe(true)
    } finally {
      await s.rows(
        `update accounting_settings set default_income_account_id=$1, default_cost_center_id=null
         where tenant_id=$2`,
        [incomeA, s.f.a.tenantId],
      )
    }
  })

  it('refuses a return whose original service account is no longer an active income account', async () => {
    const s = splitScenario()
    const incomeA = s.f.accounts.accounts.income
    const incomeB = await createIncomeAccount(s, 'Return New Income')
    const inactive = await createIncomeAccount(s, 'Inactive Original Income')
    await s.rows('update chart_of_accounts set is_active=false where id=$1', [inactive])
    await s.rows(
      'update accounting_settings set default_income_account_id=$1 where tenant_id=$2',
      [incomeB, s.f.a.tenantId],
    )
    try {
      const saleId = crypto.randomUUID()
      await expect(s.db.transaction((tx) => postSaleToGL(tx, s.f.a.tenantId, {
        saleId,
        invoiceNumber: 'INV-RET-2',
        saleDate: '2026-12-15',
        subtotal: '4.000',
        tax: '0.000',
        discount: '0.000',
        total: '4.400',
        amountPaid: '4.400',
        creditAmount: '0.000',
        costOfGoodsSold: '0.000',
        paymentMethod: 'cash',
        isReturn: true,
        refundMethod: 'cash',
        serviceAmount: '0.400',
        originalServicePosting: { accountId: inactive, costCenterId: null },
      }))).rejects.toThrow()
      expect(await s.rows(
        `select id from gl_entries where tenant_id=$1 and voucher_id=$2`,
        [s.f.a.tenantId, saleId],
      )).toEqual([])
    } finally {
      await s.rows(
        'update accounting_settings set default_income_account_id=$1 where tenant_id=$2',
        [incomeA, s.f.a.tenantId],
      )
    }
  })
})
