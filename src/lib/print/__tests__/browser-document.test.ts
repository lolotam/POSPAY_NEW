import { printPrepared } from '../browser-document'
import { DEFAULT_PRINT_SETTINGS } from '../types'
import { executePrint } from '../print-executor'

jest.mock('../print-executor', () => ({ ...jest.requireActual('../print-executor'), executePrint: jest.fn() }))
test.each(['thermal_58mm', 'thermal_80mm'] as const)('offline %s with wrapping and failure propagation', async paperSize => {
  const old = global.fetch
  global.fetch = jest.fn()
  try {
    const html = 'ABC'.repeat(500)
    jest.mocked(executePrint).mockResolvedValueOnce(false)
    expect(await printPrepared('Ticket', html, 'ar', { ...DEFAULT_PRINT_SETTINGS.receipt, paperSize })).toBe(false)
    expect(executePrint).toHaveBeenCalledWith('Ticket', expect.stringContaining('overflow-wrap: anywhere'), html, 'ar')
    expect(jest.mocked(executePrint).mock.calls.at(-1)?.[1]).toContain(paperSize.slice(8))
    const css=jest.mocked(executePrint).mock.calls.at(-1)?.[1]
    expect(css).toMatch(/section\s*\{[^}]*break-inside: avoid/)
    expect(css).toMatch(/\.void-heading\s*\{[^}]*font-size: 2em;[^}]*font-weight: bold/)
    expect(global.fetch).not.toHaveBeenCalled()
  } finally { global.fetch = old }
})

import { kitchenDocument } from '../documents'
import { receiptDocument } from '../saved-receipt'
import { capturePrintContext,createPrintFormatting } from '../print-context'

test('resolved receipt, ticket and VOID build and invoke without a connection', async()=>{
  const context=capturePrintContext({locale:'en',currency:'KWD'})
  const old=global.fetch
  global.fetch=jest.fn(()=>{throw new Error('offline')})
  try{
    const batch={id:'abc',status:'ready',orderNo:'order',orderType:'delivery',createdAt:'2026-12-10T12:00:00Z',
      printItems:[{id:'1',itemName:'Tea',remainingQuantity:1,voidedQuantity:1}],
      withdrawals:[{id:'v',quantity:1,reason:'Wrong',kitchenOrderItemId:'1',voidedAt:'2026-12-10T12:01:00Z'}]}
    const receipt=receiptDocument({invoiceNo:'invoice',createdAt:batch.createdAt,subtotal:'1',total:'1',taxAmount:'0',discountAmount:'0',
      items:[{id:'1',itemName:'Tea',quantity:'1',unitPrice:'1',total:'1',discount:'0'}]},
      {locale:'en',copy:true,formatting:createPrintFormatting(context),fallbackCurrency:'KWD',t:key=>key},new Map())
    expect(receipt.html).toContain('invoice')
    for(const html of [receipt.html,kitchenDocument(batch,context,key=>key),kitchenDocument(batch,context,key=>key,'v')]){
      jest.mocked(executePrint).mockResolvedValueOnce(true)
      expect(await printPrepared('Print',html,'en',DEFAULT_PRINT_SETTINGS.receipt)).toBe(true)
    }
    expect(global.fetch).not.toHaveBeenCalled()
  }finally{global.fetch=old}
})
