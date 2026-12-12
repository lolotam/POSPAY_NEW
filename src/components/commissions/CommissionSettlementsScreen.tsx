'use client'

import { useCallback, useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import {
  StatementSettlement,
  type StatementSettlementStatement,
} from '@/components/commissions/StatementSettlement'
import { SalonStatementDeniedPanel } from '@/components/commissions/SalonStatementDeniedPanel'

// Station 4.6 (contracts/api.md section 8): the settlement queue of the
// accounting payer. The screen covers the whole company and carries no branch,
// so it is mounted behind <CompanyScopeGuard> and the queue itself answers 403
// to anyone without Manage Accounting.

interface PayableItem {
  id: string
  number: string
  employeeId: string
  employeeName: string
  month: string
  edition: number
  currency: string
  amountDue: string
  payableAmount: string | null
  approval: { actorId: string; at: string } | null
  settlementEligible: boolean
  unavailableReason: string | null
}

/** The queue item, as the settlement component speaks it. */
function statementOf(item: PayableItem): StatementSettlementStatement {
  return {
    id: item.id,
    number: item.number,
    month: item.month,
    edition: item.edition,
    currency: item.currency,
    status: 'APPROVED',
    disposition: 'payable',
    due: item.amountDue,
    payable: item.payableAmount,
    difference: null,
    approval: item.approval,
    payment: null,
    settlementEligible: item.settlementEligible,
    unavailableReason: item.unavailableReason,
    // The queue answered, so the person holds Manage Accounting and the company
    // scope; the route refuses anything else.
    canPay: true,
  }
}

export function CommissionSettlementsScreen() {
  const t = useTranslations('commissions')
  const [items, setItems] = useState<PayableItem[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [denied, setDenied] = useState(false)

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/salon-statements/payable')
      if (!response.ok) {
        // A person who lost the permission while the screen was open reads the
        // refusal and not a failure of the queue (FR-047).
        const refused = response.status === 403
        setItems([])
        setSelected(null)
        setDenied(refused)
        setFailed(!refused)
        return
      }
      const body = (await response.json()) as { items?: PayableItem[] }
      setItems(body.items ?? [])
      setDenied(false)
      setFailed(false)
    } catch {
      setFailed(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const current = items.find((item) => item.id === selected) ?? null

  return (
    <main className="p-4 sm:p-6">
      <h1 className="text-xl font-semibold">
        {t('salonStatements.settlement.title')}
      </h1>

      {loading && (
        <p className="mt-4 text-sm text-muted-foreground">
          {t('salonStatements.loading')}
        </p>
      )}

      {denied && !loading && (
        <div className="mt-4">
          <SalonStatementDeniedPanel surface="settlement" />
        </div>
      )}

      {failed && !loading && (
        <p className="mt-4 text-sm text-destructive">
          {t('salonStatements.settlement.error.title')}
        </p>
      )}

      {!loading && !failed && !denied && items.length === 0 && (
        <p className="mt-4 text-sm text-muted-foreground">
          {t('salonStatements.empty.title')}
        </p>
      )}

      {!denied && items.length > 0 && (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-xs sm:text-sm">
            <caption className="sr-only">
              {t('salonStatements.tableCaption')}
            </caption>
            <thead>
              <tr className="border-b">
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('salonStatements.columns.number')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('salonStatements.columns.employee')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('salonStatements.columns.month')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('salonStatements.columns.edition')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('salonStatements.columns.due')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('salonStatements.settlement.amount')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('salonStatements.actions.open')}
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id} className="border-b last:border-b-0">
                  <td className="px-3 py-2">{item.number}</td>
                  <td className="px-3 py-2">{item.employeeName}</td>
                  <td className="px-3 py-2">{item.month}</td>
                  <td className="px-3 py-2">{item.edition}</td>
                  <td className="px-3 py-2">{item.amountDue}</td>
                  <td className="px-3 py-2">{item.payableAmount}</td>
                  <td className="px-3 py-2">
                    <Button onClick={() => setSelected(item.id)}>
                      {t('salonStatements.actions.open')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {current && (
        <StatementSettlement statement={statementOf(current)} onRefresh={load} />
      )}
    </main>
  )
}
