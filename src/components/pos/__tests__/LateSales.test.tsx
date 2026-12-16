import {render,screen} from '@testing-library/react'
import {NextIntlClientProvider} from 'next-intl'
import {LateSales} from '../LateSales'
import en from '../../../../messages/en/pos.json'
import ar from '../../../../messages/ar/pos.json'
jest.mock('next/navigation',()=>({useParams:()=>({slug:'test'})}))
it.each(['en','ar'] as const)('aggregates only approved cash for each opening with traceable evidence in %s',locale=>{
 const pos=locale==='ar'?ar:en
 const row={openingEntryId:'original',branchId:'a',amount:'4.750',currency:'KWD',offlineReceiptNo:'OFF-1',invoiceNo:'INV-1',cashAlreadyCounted:'3.000',cashReceivedSeparately:'1.750',adjustmentVoucherId:'adjustment',evidenceReference:'countsheet',autoPostSales:true}
 render(<NextIntlClientProvider locale={locale} messages={{pos}}><LateSales entries={[{...row,saleId:'s1'},{...row,saleId:'s2',invoiceNo:'INV-2'},{...row,saleId:'s3',openingEntryId:'other'}]}/></NextIntlClientProvider>)
 expect(screen.getAllByText(pos.lateSales.title)).toHaveLength(2)
 expect(screen.getByText('9.500 KWD')).toBeInTheDocument()
 expect(screen.getByRole('link',{name:'INV-2'})).toHaveAttribute('href','/c/test/sales/s2')
 expect(screen.getAllByText('countsheet')).toHaveLength(3)
 expect(screen.getAllByText('adjustment')).toHaveLength(3)
})

it.each([true,false])('limits historical KNET ledger links to accounting access (%s)',canViewLedger=>{
 const row={canViewLedger,saleId:'sale',openingEntryId:'original',branchId:'a',amount:'4.750',currency:'KWD',
   offlineReceiptNo:'OFF-1',invoiceNo:'INV-1',cashAlreadyCounted:'0.000',cashReceivedSeparately:'0.000',
   adjustmentVoucherId:null,evidenceReference:'report',autoPostSales:true,tender:'knet',terminalReference:'000042',
   historicalCashier:'cashier',decidedBy:'manager',capturedAt:'09:00',receivedAt:'11:30',decidedAt:'12:00'}
 render(<NextIntlClientProvider locale="en" messages={{pos:en}}><LateSales entries={[row]}/></NextIntlClientProvider>)
 for(const value of ['000042','cashier','manager','09:00','11:30','12:00'])expect(screen.getByText(value)).toBeVisible()
 const links=screen.getAllByRole('link').map(a=>a.getAttribute('href'))
 expect(links.includes('/c/test/accounting/general-ledger?voucherId=sale')).toBe(canViewLedger)
})
