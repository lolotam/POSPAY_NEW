import {render,screen} from '@testing-library/react'
import {NextIntlClientProvider} from 'next-intl'
import {LateSales} from '../LateSales'
import {CompanyContextProvider} from '@/components/providers/CompanyContextProvider'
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
 expect(screen.getAllByTitle('adjustment')).toHaveLength(3)
 expect(screen.getAllByText('adjustme')).toHaveLength(3)
})

it.each([true,false])('limits historical KNET ledger links to accounting access (%s)',canViewLedger=>{
 const row={canViewLedger,saleId:'sale',openingEntryId:'original',branchId:'a',amount:'4.750',currency:'KWD',
   offlineReceiptNo:'OFF-1',invoiceNo:'INV-1',cashAlreadyCounted:'0.000',cashReceivedSeparately:'0.000',
   adjustmentVoucherId:null,evidenceReference:'report',autoPostSales:true,tender:'knet',terminalReference:'000042',
   historicalCashier:'cashier1-long',decidedBy:'manager1-long',capturedAt:'2026-12-12T23:00:00Z',receivedAt:'11:30',decidedAt:'12:00'}
 const company={tenantId:'t',tenantSlug:'test',tenantName:'Shop',businessType:'restaurant',role:'owner',isOwner:true,
   currency:'KWD',dateFormat:'yyyy-MM-dd',timeFormat:'HH:mm',timezone:'Asia/Kuwait'}
 render(<NextIntlClientProvider locale="en" timeZone="UTC" messages={{pos:en}}>
   <CompanyContextProvider value={company}><LateSales entries={[row]}/></CompanyContextProvider>
 </NextIntlClientProvider>)
 for(const value of ['000042','cashier1','manager1','11:30','12:00'])expect(screen.getByText(value)).toBeVisible()
 expect(screen.getByTitle(row.historicalCashier)).toHaveTextContent('cashier1')
 expect(screen.getByText(/Dec 13, 2026.*2:00 AM/)).toBeVisible()
 const links=screen.getAllByRole('link').map(a=>a.getAttribute('href'))
 expect(links.includes('/c/test/accounting/general-ledger?voucherId=sale')).toBe(canViewLedger)
})
