import type { PGlite } from '@electric-sql/pglite'
import * as schema from '@/lib/db/schema'
import {drizzle} from 'drizzle-orm/pglite'
export async function ledger(f: { pg: PGlite; a: { tenantId: string } }, enabled: boolean, currency = 'KWD'){
 const testDb=drizzle(f.pg,{schema})
 const TENANT_ID=f.a.tenantId
 const LEDGER={fiscalYearId:crypto.randomUUID(),settingsId:crypto.randomUUID(),accounts:{stock:crypto.randomUUID(),cogs:crypto.randomUUID(),receivable:crypto.randomUUID(),
   payable:crypto.randomUUID(),advance:crypto.randomUUID(),giftCard:crypto.randomUUID(),income:crypto.randomUUID(),cash:crypto.randomUUID(),cashOverShort:crypto.randomUUID()}}
  await testDb.insert(schema.fiscalYears).values({
    id: LEDGER.fiscalYearId,
    tenantId: TENANT_ID,
    name: '2020-2035',
    startDate: '2020-01-01',
    endDate: '2035-12-31',
    isClosed: false,
  })

  const { stock,cogs,receivable, income, cash, payable, advance, giftCard, cashOverShort } = LEDGER.accounts
  const accounts: Omit<typeof schema.chartOfAccounts.$inferInsert, 'tenantId'>[] = [
    { id: stock, name:'Inventory', accountNumber:'1400', rootType:'asset', accountType:'stock' },
    { id: cogs, name:'COGS', accountNumber:'5100', rootType:'expense', accountType:'cost_of_goods_sold' },
    { id: receivable, name: 'Accounts Receivable', accountNumber: '1100', rootType: 'asset', accountType: 'receivable' },
    { id: income, name: 'Sales Revenue', accountNumber: '4100', rootType: 'income', accountType: 'income_account' },
    { id: cash, name: 'Cash', accountNumber: '1200', rootType: 'asset', accountType: 'cash' },
    { id: payable, name: 'Accounts Payable', accountNumber: '2100', rootType: 'liability', accountType: 'payable' },
    { id: advance, name: 'Customer Advances', accountNumber: '2300', rootType: 'liability', accountType: 'current_liability' },
    { id: giftCard, name: 'Gift Card Liability', accountNumber: '2400', rootType: 'liability', accountType: 'current_liability' },
    { id: cashOverShort, name: 'Cash Over/Short', accountNumber: '5200', rootType: 'expense', accountType: 'expense_account' },
  ]
  await testDb
    .insert(schema.chartOfAccounts)
    .values(accounts.map((account) => ({ ...account, tenantId: TENANT_ID, currency })))

  await testDb.insert(schema.accountingSettings).values({
    id: LEDGER.settingsId,
    tenantId: TENANT_ID,
    defaultReceivableAccountId: receivable,
    defaultStockAccountId:stock,
    defaultCOGSAccountId:cogs,
    defaultIncomeAccountId: income,
    defaultCashAccountId: cash,
    defaultPayableAccountId: payable,
    defaultAdvanceReceivedAccountId: advance,
    defaultGiftCardLiabilityAccountId: giftCard,
    defaultCashOverShortAccountId: cashOverShort,
    currentFiscalYearId: LEDGER.fiscalYearId,
    autoPostSales: enabled,
  })
 return LEDGER
}
