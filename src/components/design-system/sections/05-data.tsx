import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu'
import { Boxes, MoreHorizontal, Receipt, Wallet } from 'lucide-react'
import { Badge } from '@/components/pospay/Badge'
import { Card, CardBody, CardHeader, CardTitle } from '@/components/pospay/Card'
import { StatCard } from '@/components/pospay/StatCard'
import type { PreviewStrings } from '../strings'

type Invoice = PreviewStrings['sample']['invoices'][number]

const moreButton =
  'flex size-[28px] items-center justify-center rounded-pp-md border border-transparent bg-transparent p-0 text-pp-fg-soft transition-colors duration-[var(--pp-duration-fast)] ease-[var(--pp-ease)] hover:bg-pp-surface-2 hover:text-pp-fg'

const invoiceButton =
  'text-start transition-colors duration-[var(--pp-duration-fast)] ease-[var(--pp-ease)] hover:underline'

export function InvoiceTable({
  t,
  invoices,
  onRowSelect,
}: {
  t: PreviewStrings
  invoices?: Invoice[]
  onRowSelect?: (invoice: Invoice) => void
}) {
  const rows = invoices ?? t.sample.invoices

  return (
    <Card className="overflow-hidden p-0">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-pp-sm">
          <caption className="sr-only">{t.data.tableCaption}</caption>
          <thead>
            <tr className="bg-pp-surface-2">
              <th scope="col" className="px-[16px] py-[8px] text-start text-pp-xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted">
                {t.data.columnInvoice}
              </th>
              <th scope="col" className="px-[16px] py-[8px] text-start text-pp-xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted">
                {t.data.columnCustomer}
              </th>
              <th scope="col" className="px-[16px] py-[8px] text-start text-pp-xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted">
                {t.data.columnDate}
              </th>
              <th scope="col" className="px-[16px] py-[8px] text-start text-pp-xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted">
                {t.data.columnStatus}
              </th>
              <th scope="col" className="px-[16px] py-[8px] text-end text-pp-xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted">
                {t.data.columnAmount}
              </th>
              <th scope="col" className="px-[16px] py-[8px] text-end text-pp-xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted">
                {t.data.columnActions}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((invoice) => (
              <tr key={invoice.number} className="h-[40px] border-b border-pp-border transition-colors last:border-b-0 hover:bg-pp-surface-2">
                <td className="px-[16px] text-pp-sm font-medium whitespace-nowrap text-pp-fg">
                  {onRowSelect ? (
                    <button type="button" className={invoiceButton} onClick={() => onRowSelect(invoice)}>
                      <bdi dir="ltr">{invoice.number}</bdi>
                    </button>
                  ) : (
                    <bdi dir="ltr">{invoice.number}</bdi>
                  )}
                </td>
                <td className="px-[16px] text-pp-sm whitespace-nowrap text-pp-fg-soft">{invoice.customer}</td>
                <td className="px-[16px] text-pp-sm whitespace-nowrap text-pp-fg-muted">{invoice.date}</td>
                <td className="px-[16px]">
                  <Badge tone={invoice.status}>{invoice.statusLabel}</Badge>
                </td>
                <td className="px-[16px] text-end text-pp-sm whitespace-nowrap tabular-nums text-pp-fg">
                  {invoice.amount}
                </td>
                <td className="px-[16px] text-end">
                  <Menu>
                    <MenuTrigger aria-label={`${t.data.rowActions} ${invoice.number}`} className={moreButton}>
                      <MoreHorizontal aria-hidden="true" className="size-[16px]" />
                    </MenuTrigger>
                    <MenuContent>
                      <MenuItem value="view">{t.navigation.menuView}</MenuItem>
                      <MenuItem value="duplicate">{t.navigation.menuDuplicate}</MenuItem>
                      <MenuItem value="void" destructive>
                        {t.navigation.menuVoid}
                      </MenuItem>
                    </MenuContent>
                  </Menu>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

export function DataSection({ t }: { t: PreviewStrings }) {
  return (
    <section className="flex flex-col gap-[20px]">
      <h2 className="text-pp-2xl font-semibold text-pp-fg">{t.sections.data}</h2>

      <Card>
        <CardHeader>
          <CardTitle>{t.data.cardTitle}</CardTitle>
        </CardHeader>
        <CardBody>{t.data.cardBody}</CardBody>
      </Card>

      <div className="flex flex-col gap-[12px]">
        <h3 className="text-pp-lg font-semibold text-pp-fg">{t.data.statCards}</h3>
        <div className="grid gap-[12px] md:grid-cols-3">
          <StatCard
            label={t.data.revenue}
            value={t.data.revenueValue}
            delta={{ value: t.data.revenueDelta, direction: 'up' }}
            icon={<Wallet aria-hidden="true" className="size-[16px]" />}
          />
          <StatCard
            label={t.data.invoicesStat}
            value={t.data.invoicesStatValue}
            delta={{ value: t.data.invoicesStatDelta, direction: 'up' }}
            icon={<Receipt aria-hidden="true" className="size-[16px]" />}
          />
          <StatCard
            label={t.data.stockValue}
            value={t.data.stockValueAmount}
            delta={{ value: t.data.stockValueDelta, direction: 'down' }}
            icon={<Boxes aria-hidden="true" className="size-[16px]" />}
          />
        </div>
      </div>

      <div className="flex flex-col gap-[12px]">
        <h3 className="text-pp-lg font-semibold text-pp-fg">{t.data.table}</h3>
        <InvoiceTable t={t} />
      </div>
    </section>
  )
}
