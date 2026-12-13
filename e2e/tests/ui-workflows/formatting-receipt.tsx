import { renderToStaticMarkup } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import { type ComponentProps } from 'react'
import { loadMessages } from '@/i18n/messages'
import { PrintFormattingProvider } from '@/components/print/print-formatting'
import { ReceiptTemplate } from '@/components/print/templates/ReceiptTemplate'
import { type PrintContext } from '@/lib/print/print-context'
import { buildPrintStyles, buildStandaloneDocument } from '@/lib/print/print-executor'
import { DEFAULT_PRINT_SETTINGS, PAPER_SIZES, type PaperSize } from '@/lib/print/types'

type Receipt = ComponentProps<typeof ReceiptTemplate>['sale']
export type CanonicalSale = Omit<Receipt, 'saleNo' | 'items'> & {
  invoiceNo: string
  isReturn: boolean
  items: Array<{
    id: string
    itemName: string
    quantity: string
    unitPrice: string
    total: string
    discount: string
  }>
}

export async function renderSharedReceipt(sale: CanonicalSale, snapshot: PrintContext, paperSize: PaperSize) {
  const settings = { ...DEFAULT_PRINT_SETTINGS.receipt, paperSize }
  const { width, height } = PAPER_SIZES[paperSize]
  const receipt = {
    ...sale,
    saleNo: sale.invoiceNo,
    items: sale.items.map((item) => ({
      ...item,
      quantity: item.quantity,
      totalPrice: item.total,
      item: { name: item.itemName, sku: null },
    })),
  }
  const content = renderToStaticMarkup(
    <NextIntlClientProvider locale={snapshot.locale} messages={await loadMessages(snapshot.locale)} timeZone={snapshot.timeZone}>
      <PrintFormattingProvider value={snapshot}>
        <ReceiptTemplate sale={receipt} businessName="Formatting fixture" settings={settings} />
      </PrintFormattingProvider>
    </NextIntlClientProvider>,
  )
  return buildStandaloneDocument(sale.invoiceNo, buildPrintStyles(settings, width, height), content, snapshot.locale)
}
