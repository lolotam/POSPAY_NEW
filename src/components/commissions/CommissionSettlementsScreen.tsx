'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Pagination } from '@/components/ui/pagination'
import {
  StatementSettlement,
  type StatementSettlementStatement,
} from '@/components/commissions/StatementSettlement'
import { SalonStatementDeniedPanel } from '@/components/commissions/SalonStatementDeniedPanel'

// Station 4.6 (contracts/api.md section 8): the settlement queue of the
// accounting payer. The screen covers the whole company and carries no branch,
// so it is mounted behind <CompanyScopeGuard> and the queue itself answers 403
// to anyone without Manage Accounting.

// Below 1024 px every control of the station is a target of at least 44 px.
// The root font size of the application is 14 px, so the Tailwind spacing
// scale is too small (min-h-11 is 38.5 px): the target is a pixel value.
const TOUCH_TARGET = 'min-h-[44px] min-w-[44px]'

/** The size of a page of the queue, as the API reads it. */
const PAGE_SIZE = 25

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
  approval: { actorId: string; actorName?: string | null; at: string } | null
  settlementEligible: boolean
  unavailableReason: string | null
  /** The code of the reason, beside the sentence of the server. */
  unavailableReasonCode?: 'CURRENCY_MISMATCH' | 'NOT_PAYABLE' | null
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
    unavailableReasonCode: item.unavailableReasonCode ?? null,
    // The queue answered, so the person holds Manage Accounting and the company
    // scope; the route refuses anything else.
    canPay: true,
  }
}

export function CommissionSettlementsScreen() {
  const t = useTranslations('commissions')
  const [items, setItems] = useState<PayableItem[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  // The STATEMENT_IN_PAYROLL notice belongs to the statement that was refused:
  // it survives the refresh that drops the statement from the queue and
  // unmounts its settlement component.
  const [inPayrollNotice, setInPayrollNotice] = useState<{
    statementNumber: string
    payrollReference: { slipNo: string; runNo: string | null } | null
  } | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [denied, setDenied] = useState(false)
  // The pagination of the answer of the queue: the page it shows, the size of
  // that page and the number of the statements that are payable.
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)
  const [total, setTotal] = useState(0)
  // The number of the request that is on its way. The answers of the queue
  // are not ordered: a late answer of an older request never overwrites the
  // answer of a newer one, so the queue always shows the page the reader
  // asked for last (P2-4 of the review of the station).
  const request = useRef(0)
  // The page the reader is on NOW. A payment that ends after the reader moved
  // to another page refreshes the page the reader is on, and not the page the
  // payment was started from (P2-5 of the third review).
  const pageRef = useRef(page)
  const pageSizeRef = useRef(pageSize)
  pageRef.current = page
  pageSizeRef.current = pageSize
  // The statement the reader is looking at NOW. A late refusal of a statement
  // the reader already left refreshes the queue but never raises its alert
  // over the statement that is open now.
  const selectedRef = useRef<string | null>(selected)
  useEffect(() => {
    selectedRef.current = selected
  }, [selected])

  const loadPage = useCallback(async (targetPage: number, targetSize: number) => {
    const answer = request.current + 1
    request.current = answer
    try {
      const response = await fetch(
        `/api/salon-statements/payable?page=${targetPage}&pageSize=${targetSize}`,
      )
      // The answer of an older request is late: it is dropped.
      if (answer !== request.current) return
      if (!response.ok) {
        // A person who lost the permission while the screen was open reads the
        // refusal and not a failure of the queue (FR-047).
        const refused = response.status === 403
        setItems([])
        setSelected(null)
        setTotal(0)
        setDenied(refused)
        setFailed(!refused)
        return
      }
      const body = (await response.json()) as {
        items?: PayableItem[]
        page?: number
        pageSize?: number
        total?: number
      }
      // The answer of an older request is late: it is dropped.
      if (answer !== request.current) return

      const items = body.items ?? []
      const answeredPage = body.page ?? targetPage
      const answeredSize = body.pageSize ?? targetSize
      const answeredTotal = body.total ?? items.length
      const pages = Math.max(1, Math.ceil(answeredTotal / Math.max(1, answeredSize)))

      // The queue shrank while the reader was on its last page: the page is
      // gone, and the screen returns to the last page that exists instead of
      // showing an empty queue (P2-4 of the review of the station).
      if (answeredPage > pages && items.length === 0) {
        setTotal(answeredTotal)
        setPageSize(answeredSize)
        setPage(pages)
        return
      }

      setItems(items)
      // The answer is the authority on the pagination of the queue.
      setPage(answeredPage)
      setPageSize(answeredSize)
      setTotal(answeredTotal)
      setDenied(false)
      setFailed(false)
    } catch {
      if (answer !== request.current) return
      setFailed(true)
    } finally {
      if (answer === request.current) setLoading(false)
    }
    // The page and the size are the arguments of the call: the callback does
    // not read them, so it never changes with the pagination of the screen.
  }, [])

  const load = useCallback(() => loadPage(page, pageSize), [loadPage, page, pageSize])

  // The completion of a payment refreshes the page the reader is on now, and
  // never the page the payment was started from (P2-5 of the third review).
  const refresh = useCallback(
    () => loadPage(pageRef.current, pageSizeRef.current),
    [loadPage],
  )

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

      {!denied && inPayrollNotice !== null && (
        <section role="alert" className="mt-4 text-sm">
          <p className="text-destructive">
            {t('salonStatements.settlement.error.inPayroll')}
          </p>
          <dl className="mt-2 grid gap-2 sm:grid-cols-2">
            <div className="flex gap-2">
              <dt className="text-muted-foreground">
                {t('salonStatements.detail.number')}
              </dt>
              <dd>
                <bdi dir="ltr">{inPayrollNotice.statementNumber}</bdi>
              </dd>
            </div>
            {inPayrollNotice.payrollReference?.runNo && (
              <div className="flex gap-2">
                <dt className="text-muted-foreground">
                  {t('salonStatements.payrollAllocation.runNumber')}
                </dt>
                <dd>
                  <bdi dir="ltr">{inPayrollNotice.payrollReference.runNo}</bdi>
                </dd>
              </div>
            )}
            {inPayrollNotice.payrollReference?.slipNo && (
              <div className="flex gap-2">
                <dt className="text-muted-foreground">
                  {t('salonStatements.payrollAllocation.slipNumber')}
                </dt>
                <dd>
                  <bdi dir="ltr">{inPayrollNotice.payrollReference.slipNo}</bdi>
                </dd>
              </div>
            )}
          </dl>
        </section>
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
                  {t('salonStatements.settlement.payableAmount')}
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
                    <Button
                      className={TOUCH_TARGET}
                      onClick={() => {
                        setSelected(item.id)
                        setInPayrollNotice(null)
                      }}
                    >
                      {t('salonStatements.actions.open')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* The queue of the payer is paginated: the statements of the next pages
          are reachable. */}
      {!denied && total > 0 && (
        <Pagination
          page={page}
          pageSize={pageSize}
          total={total}
          totalPages={Math.max(1, Math.ceil(total / pageSize))}
          onPageChange={(next) => {
            setPage(next)
            setSelected(null)
            setInPayrollNotice(null)
          }}
        />
      )}

      {current && (
        // The settlement belongs to the statement it was opened for: another
        // statement starts again with an empty reference and a key of its own.
        <StatementSettlement
          key={current.id}
          statement={statementOf(current)}
          onRefresh={refresh}
          onInPayroll={(info) => {
            if (selectedRef.current === info.statementId) {
              setInPayrollNotice({
                statementNumber: info.statementNumber,
                payrollReference: info.payrollReference,
              })
            }
          }}
        />
      )}
    </main>
  )
}
