import { exactAmount, inclusiveTax } from '../documents'

test.each(['KWD','BHD','OMR'])('%s preserves three places',currency=>{
  expect(exactAmount('-0.001',currency)).toBe('-0.001')
})
test.each(['SAR','AED','QAR'])('%s refuses excess precision',currency=>{
  expect(exactAmount('3.500',currency)).toBe('3.50')
  for(const value of ['3.501','',null,'1e3',undefined]) expect(()=>exactAmount(value,currency)).toThrow()
})
test('requires unambiguous saved tax evidence and supported currency',()=>{
  expect(()=>exactAmount('1','USD')).toThrow()
  expect(inclusiveTax([])).toBe(false)
  expect(inclusiveTax([{includedInPrice:true},{includedInPrice:false}])).toBe(false)
  expect(inclusiveTax([{includedInPrice:true}])).toBe(true)
})

import { receiptDocument } from '../saved-receipt'
import { capturePrintContext,createPrintFormatting } from '../print-context'
test('receipt never borrows current tax inclusion or a different register profile',()=>{
  const receipt=receiptDocument({invoiceNo:'INV',createdAt:'2026-12-11T10:00:00Z',total:'3.500',subtotal:'3.000',
    taxAmount:'0.500',discountAmount:'0',items:[],receipt:{currency:'AED',payments:[]}},
    {locale:'en',copy:true,legacyInclusive:true,fallbackCurrency:'AED',t:key=>key,
      profile:{receiptPrintFormat:'58mm',receiptHeader:'OTHER REGISTER',receiptFooter:null},
      formatting:createPrintFormatting(capturePrintContext({locale:'en',currency:'AED'}))},new Map())
  expect(receipt.html).toContain('receipt.taxLabel')
  expect(receipt.html).not.toContain('OTHER REGISTER')
  expect(receipt.html).toContain('printCopy.mark')
})

test.each([['0',false,false],['1',false,true],['0',true,true]] as const)('payment warning total %s outside %s',(total,settledOutsideScope,warn)=>{
  const {html}=receiptDocument({invoiceNo:'INV',createdAt:'2026-12-11T10:00:00Z',total,subtotal:total,
    taxAmount:'0',discountAmount:'0',items:[],settledOutsideScope},
    {locale:'en',copy:true,fallbackCurrency:'KWD',t:key=>key,formatting:createPrintFormatting(capturePrintContext())},new Map())
  expect(html.includes('printCopy.limited')).toBe(warn)
})
