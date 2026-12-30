'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Pagination } from '@/components/ui/pagination'
import { useRealtimeData } from '@/hooks'
import { useFormatting } from '@/hooks/useFormatting'
import { StatementApproval } from '@/components/commissions/StatementApproval'
import {
  StatementEvidence,
  type StatementEvidenceEvent,
} from '@/components/commissions/StatementEvidence'

// Below 1024 px every control of the station is a target of at least 44 px.
// The root font size of the application is 14 px, so the Tailwind spacing
// scale is too small (min-h-11 is 38.5 px): the target is a pixel value.
const TOUCH_TARGET = 'min-h-[44px] min-w-[44px]'

/** The size of a page of the evidence, as the API reads it. */
const PAGE_SIZE = 25

/**
 * The state of a statement, in the language of the reader.
 *
 * The server sends the state of the statement (DRAFT, APPROVED, PAID), and
 * the screen names it in the language of the reader, the way the list of the
 * statements names it.
 */
const STATUS_KEYS = {
  DRAFT: 'salonStatements.states.DRAFT',
  APPROVED: 'salonStatements.states.APPROVED',
  PAID: 'salonStatements.states.PAID',
} as const

/** The key of the state of a statement, when the state is known. */
type StatusMessageKey = (typeof STATUS_KEYS)[keyof typeof STATUS_KEYS]

/** The key of the state of a statement, or nothing when the state is new. */
function statusKeyOf(status: string): StatusMessageKey | null {
  return STATUS_KEYS[status as keyof typeof STATUS_KEYS] ?? null
}

/**
 * The scale of the amounts of a statement: every amount of the station is a
 * decimal at scale three, and the difference of the rounding is one of them.
 * The settled amount is read at the decimals of the currency of the
 * statement, and the difference keeps the scale of the statement, so a
 * difference below the minor unit of the currency is never rounded away.
 */
const STATEMENT_SCALE = 3

interface StatementDetail {
  id: string
  number: string
  employee: { id: string; name: string }
  month: string
  edition: number
  currency: string
  status: string
  disposition: string | null
  eventCount: number
  totals: {
    gross: string
    deductions: string
    net: string
    carryIn: string
    due: string
    payable: string | null
    settled: string | null
    difference: string | null
  }
  carrySources: Array<{ id: string; number: string; month: string; edition: number; amount: string }>
  events: {
    items: StatementEvidenceEvent[]
    page: number
    pageSize: number
    total: number
  }
  approvalEligible: boolean
  earliestApprovalAt?: string | null
  approval: { actorId: string; at: string } | null
  /** The transfer that settled the statement, when it was settled. */
  payment: {
    actorId: string
    at: string
    method: string | null
    reference: string | null
    settledAmount: string | null
    autoPosted: boolean | null
    postingNote: string | null
  } | null
  /** The live payroll allocation that owns the statement, when present. */
  payrollAllocation?: {
    slipId: string
    slipNo: string
    runId: string | null
    runNo: string | null
    currency: string
    payable: string
    difference: string
    allocatedAt: string
  } | null
  reviewDigest: string
}

type ScreenState = 'ready' | 'denied' | 'missing' | 'failed'

/** The filename the server generated, read from the Content-Disposition header. */
function filenameOf(header: string | null): string {
  if (!header) return 'salon-commission-statement.csv'
  const quoted = /filename="([^"]+)"/.exec(header)
  if (quoted) return quoted[1]
  const bare = /filename=([^;]+)/.exec(header)
  return bare ? bare[1].trim() : 'salon-commission-statement.csv'
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The identity of a statement for comparison and keying. The route and the
 * returned detail may spell the same UUID in different case; they identify
 * the same statement, so a UUID compares in lowercase. Any other identifier
 * is compared exactly as it was given.
 */
function statementIdentity(value: string): string {
  return UUID_PATTERN.test(value) ? value.toLowerCase() : value
}

// The export control of one accepted statement. Its request, lock and object
// URL belong to this mounted instance, keyed by the statement identity, so a
// response that lands after the identity changed or after unmount cannot
// allocate, publish or revoke another identity’s file.
function StatementExport({ statementId, status }: { statementId: string; status: string }) {
  const t = useTranslations('commissions')
  const [exportState, setExportState] = useState<'idle' | 'downloading' | 'ready' | 'failed'>(
    'idle',
  )
  const [file, setFile] = useState<{ url: string; name: string } | null>(null)
  const downloading = useRef(false)
  const objectUrl = useRef<string | null>(null)
  // The lifetime of this instance: a layout cleanup retires it as soon as the
  // commit removes the export control, so pending work that resumes during the
  // commit or its passive window neither creates nor publishes a URL.
  const alive = useRef(true)

  useLayoutEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      const url = objectUrl.current
      objectUrl.current = null
      if (url && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url)
      }
    }
  }, [])

  // One request at a time: the file of a statement is read once, whatever the
  // person presses while it is on its way.
  const download = useCallback(async () => {
    if (!statementId || downloading.current) return
    downloading.current = true
    setExportState('downloading')
    setFile(null)
    try {
      const response = await fetch(`/api/salon-statements/${statementId}/export`)
      if (!alive.current) return
      if (!response.ok) {
        setExportState('failed')
        return
      }
      const name = filenameOf(response.headers.get('content-disposition'))
      const blob = await response.blob()
      if (!alive.current) return
      const previous = objectUrl.current
      const url = URL.createObjectURL(blob)
      objectUrl.current = url
      if (previous && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(previous)
      }
      setFile({ url, name })
      setExportState('ready')
    } catch {
      if (alive.current) setExportState('failed')
    } finally {
      downloading.current = false
    }
  }, [statementId])

  return (
    <section className="mt-6">
      <h2 className="text-lg font-semibold">{t('salonStatements.export.title')}</h2>

      {status === 'DRAFT' && (
        <p className="mt-1 text-sm text-muted-foreground">{t('salonStatements.export.draft')}</p>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button
          className={TOUCH_TARGET}
          disabled={exportState === 'downloading'}
          onClick={() => {
            void download()
          }}
        >
          {t('salonStatements.export.action')}
        </Button>
        {exportState === 'downloading' && (
          <span className="text-sm">{t('salonStatements.export.downloading')}</span>
        )}
        {exportState === 'failed' && (
          <span className="text-sm text-destructive">{t('salonStatements.export.error')}</span>
        )}
      </div>

      {file && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button className={TOUCH_TARGET} render={<a href={file.url} download={file.name} />}>
            {t('salonStatements.export.save')}
          </Button>
          <span className="text-sm">{file.name}</span>
        </div>
      )}
    </section>
  )
}

// One statement with its evidence. The read is company-only, so the page mounts
// this component inside <CompanyScopeGuard>.
export function SalonStatementDetailScreen() {
  const t = useTranslations('commissions')
  const params = useParams<{ slug?: string; id?: string }>()
  const slug = params?.slug ?? ''
  const id = params?.id ?? ''

  const [detail, setDetail] = useState<StatementDetail | null>(null)
  // The company and statement the accepted detail was read for. The detail
  // stays on screen while the next statement loads, so this provenance decides
  // whether the export control belongs to the detail being shown.
  const [detailOrigin, setDetailOrigin] = useState<{ slug: string; id: string } | null>(null)
  const [loading, setLoading] = useState(true)
  const [state, setState] = useState<ScreenState>('ready')
  // The page of the evidence the screen shows. The evidence of a statement is
  // paginated, so the reviewer reaches the last event of it before approving.
  const [eventsPage, setEventsPage] = useState(1)
  const [eventsPageSize, setEventsPageSize] = useState(PAGE_SIZE)
  // The number of the request that is on its way. The answers of the
  // evidence are not ordered: a late answer of an older request never
  // overwrites the answer of a newer one, so the evidence always shows the
  // page the reader asked for last (P2-4 of the review of the station).
  const request = useRef(0)
  // The page of the evidence the reader is on NOW. An approval that ends after
  // the reader moved to another page refreshes the page the reader is on, and
  // not the page the approval was started from (P2-5 of the third review).
  const eventsPageRef = useRef(eventsPage)
  const eventsPageSizeRef = useRef(eventsPageSize)
  eventsPageRef.current = eventsPage
  eventsPageSizeRef.current = eventsPageSize

  const loadPage = useCallback(async (targetPage: number, targetSize: number) => {
    if (!id) return
    const answer = request.current + 1
    request.current = answer
    setLoading(true)
    try {
      const response = await fetch(
        `/api/salon-statements/${id}?page=${targetPage}&pageSize=${targetSize}`,
      )
      // The answer of an older request is late: it is dropped.
      if (answer !== request.current) return
      if (response.status === 403) {
        setState('denied')
        setDetail(null)
        return
      }
      if (response.status === 404) {
        setState('missing')
        setDetail(null)
        return
      }
      if (!response.ok) {
        setState('failed')
        setDetail(null)
        return
      }
      const body = (await response.json()) as StatementDetail
      // The answer of an older request is late: it is dropped.
      if (answer !== request.current) return

      const size = Math.max(1, body.events?.pageSize ?? targetSize)
      const total = body.events?.total ?? 0
      const pages = Math.max(1, Math.ceil(total / size))
      const answeredPage = body.events?.page ?? targetPage

      // The evidence shrank while the reader was on its last page: the page is
      // gone, and the screen returns to the last page that exists instead of
      // showing an empty evidence (P2-4 of the review of the station).
      if (answeredPage > pages && (body.events?.items?.length ?? 0) === 0) {
        setEventsPageSize(size)
        setEventsPage(pages)
        return
      }

      setDetail(body)
      setDetailOrigin({ slug, id })
      // The answer is the authority on the pagination of the evidence.
      setEventsPage(answeredPage)
      setEventsPageSize(body.events?.pageSize ?? targetSize)
      setState('ready')
    } catch {
      if (answer !== request.current) return
      setState('failed')
      setDetail(null)
    } finally {
      if (answer === request.current) setLoading(false)
    }
  }, [id, slug])

  const load = useCallback(
    () => loadPage(eventsPage, eventsPageSize),
    [loadPage, eventsPage, eventsPageSize],
  )

  // The completion of an approval refreshes the page the reader is on now, and
  // never the page the approval was started from (P2-5 of the third review).
  const refresh = useCallback(
    () => loadPage(eventsPageRef.current, eventsPageSizeRef.current),
    [loadPage],
  )

  // The refresh of a stale review re-prepares the draft before it reads it
  // again: the membership of a draft is the evidence the reviewer approved,
  // and a draft that no longer describes the candidate is refreshed by the
  // preparation of the station (P1-3 of the fourth review). A read alone
  // would leave the draft as it is, and every approval would answer 409
  // again.
  const refreshAfterStaleReview = useCallback(async () => {
    if (!detail) {
      await refresh()
      return
    }
    try {
      await fetch('/api/salon-statements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: detail.employee.id,
          month: detail.month,
          currency: detail.currency,
        }),
      })
    } catch {
      // The read that follows shows the state of the draft anyway.
    }
    await refresh()
  }, [detail, refresh])

  useRealtimeData(load, { entityType: 'commission-payout', enabled: id !== '' })

  // The realtime hook reads the statement at the mount; the screen asks for
  // the other pages of the evidence itself.
  const firstRead = useRef(true)
  useEffect(() => {
    if (firstRead.current) {
      firstRead.current = false
      return
    }
    void load()
  }, [load])

  const eventsTotal = detail?.events.total ?? 0
  const eventsSize = Math.max(1, detail?.events.pageSize ?? eventsPageSize)

  // The settlement of a paid statement: what the transfer settled, what the
  // rounding difference was, which transfer it was, when it was recorded and
  // whether the accounting entry was posted.
  const formatting = useFormatting()
  const payment = detail?.payment ?? null
  const settled = detail?.totals.settled ?? payment?.settledAmount ?? null
  const difference = detail?.totals.difference ?? null

  // The name of the state of the statement, in the language of the reader.
  const statusKey = detail ? statusKeyOf(detail.status) : null

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 md:px-6">
      <Button className={TOUCH_TARGET} render={<a href={`/c/${slug}/settings/salon-statements`} />}>
        {t('salonStatements.actions.back')}
      </Button>

      <h1 className="mt-4 text-xl font-semibold">{t('salonStatements.detail.title')}</h1>

      {loading && <p className="mt-4 text-sm">{t('salonStatements.loading')}</p>}

      {state === 'denied' && (
        <section className="mt-4">
          <h2 className="text-lg font-semibold">{t('salonStatements.denied.title')}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t('salonStatements.denied.description')}
          </p>
        </section>
      )}

      {state === 'missing' && (
        <section className="mt-4">
          <h2 className="text-lg font-semibold">{t('salonStatements.notFound.title')}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t('salonStatements.notFound.description')}
          </p>
        </section>
      )}

      {state === 'failed' && (
        <p className="mt-4 text-sm text-destructive">{t('salonStatements.error.title')}</p>
      )}

      {detail && (
        <>
          <section className="mt-4">
            <dl className="grid gap-2 text-sm sm:grid-cols-2">
              <div className="flex gap-2">
                <dt className="text-muted-foreground">{t('salonStatements.detail.employee')}</dt>
                <dd>{detail.employee.name}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="text-muted-foreground">{t('salonStatements.detail.number')}</dt>
                <dd>{detail.number}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="text-muted-foreground">{t('salonStatements.detail.month')}</dt>
                <dd>{detail.month}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="text-muted-foreground">{t('salonStatements.detail.edition')}</dt>
                <dd>{detail.edition}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="text-muted-foreground">{t('salonStatements.detail.currency')}</dt>
                <dd>{detail.currency}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="text-muted-foreground">{t('salonStatements.detail.status')}</dt>
                <dd>{statusKey ? t(statusKey) : detail.status}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="text-muted-foreground">{t('salonStatements.detail.events')}</dt>
                <dd>{detail.eventCount}</dd>
              </div>
            </dl>
          </section>

          <section className="mt-6">
            <h2 className="text-lg font-semibold">{t('salonStatements.summary.title')}</h2>
            <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
              <div className="flex gap-2">
                <dt className="text-muted-foreground">
                  {t('salonStatements.summary.gross')}
                </dt>
                <dd>{detail.totals.gross}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="text-muted-foreground">
                  {t('salonStatements.summary.deductions')}
                </dt>
                <dd>{detail.totals.deductions}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="text-muted-foreground">
                  {t('salonStatements.summary.net')}
                </dt>
                <dd>{detail.totals.net}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="text-muted-foreground">
                  {t('salonStatements.summary.carryIn')}
                </dt>
                <dd>{detail.totals.carryIn}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="text-muted-foreground">
                  {t('salonStatements.summary.due')}
                </dt>
                <dd>{`${detail.currency} ${detail.totals.due}`}</dd>
              </div>
            </dl>
          </section>

          {/* A paid statement shows its settlement: the amount the
              transfer settled, the difference of the rounding, the transfer
              itself, the instant it was recorded and the outcome of the
              accounting entry. */}
          {detail.status === 'PAID' && (
            <section className="mt-6">
              <h2 className="text-lg font-semibold">
                {t('salonStatements.settlement.title')}
              </h2>
              <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
                {settled !== null && (
                  <div className="flex gap-2">
                    <dt className="text-muted-foreground">
                      {t('salonStatements.settlement.amount')}
                    </dt>
                    <dd>{formatting.formatMoney(settled, { currency: detail.currency, symbol: true })}</dd>
                  </div>
                )}
                {difference !== null && (
                  <div className="flex gap-2">
                    <dt className="text-muted-foreground">
                      {t('salonStatements.settlement.difference')}
                    </dt>
                    <dd>
                      {formatting.formatMoney(difference, {
                        currency: detail.currency,
                        symbol: true,
                        decimals: STATEMENT_SCALE,
                      })}
                    </dd>
                  </div>
                )}
                {payment?.reference && (
                  <div className="flex gap-2">
                    <dt className="text-muted-foreground">
                      {t('salonStatements.settlement.reference')}
                    </dt>
                    <dd>{payment.reference}</dd>
                  </div>
                )}
                {payment?.at && (
                  <div className="flex gap-2">
                    <dt className="text-muted-foreground">
                      {t('salonStatements.settlement.paidAt')}
                    </dt>
                    <dd>{formatting.formatInstant(payment.at)}</dd>
                  </div>
                )}
              </dl>
              <p className="mt-2 text-sm">
                {payment?.autoPosted
                  ? t('salonStatements.settlement.posting.on')
                  : t('salonStatements.settlement.posting.off')}
              </p>
            </section>
          )}

          {/* An approved statement allocated to a live salary slip belongs to
              payroll: the screen names the run, the slip and the allocated
              amounts, and explains that a bank transfer cannot settle it. */}
          {detail.status === 'APPROVED' && detail.payrollAllocation && (
            <section className="mt-6">
              <h2 className="text-lg font-semibold">
                {t('salonStatements.payrollAllocation.title')}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {t('salonStatements.payrollAllocation.description')}
              </p>
              <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
                {detail.payrollAllocation.runNo && (
                  <div className="flex gap-2">
                    <dt className="text-muted-foreground">
                      {t('salonStatements.payrollAllocation.runNumber')}
                    </dt>
                    <dd>
                      <bdi dir="ltr">{detail.payrollAllocation.runNo}</bdi>
                    </dd>
                  </div>
                )}
                <div className="flex gap-2">
                  <dt className="text-muted-foreground">
                    {t('salonStatements.payrollAllocation.slipNumber')}
                  </dt>
                  <dd>
                    <bdi dir="ltr">{detail.payrollAllocation.slipNo}</bdi>
                  </dd>
                </div>
                <div className="flex gap-2">
                  <dt className="text-muted-foreground">
                    {t('salonStatements.payrollAllocation.payable')}
                  </dt>
                  <dd>
                    <bdi dir="ltr">
                      {formatting.formatMoney(detail.payrollAllocation.payable, {
                        currency: detail.payrollAllocation.currency,
                        symbol: true,
                        decimals: STATEMENT_SCALE,
                      })}
                    </bdi>
                  </dd>
                </div>
                <div className="flex gap-2">
                  <dt className="text-muted-foreground">
                    {t('salonStatements.payrollAllocation.difference')}
                  </dt>
                  <dd>
                    <bdi dir="ltr">
                      {formatting.formatMoney(detail.payrollAllocation.difference, {
                        currency: detail.payrollAllocation.currency,
                        symbol: true,
                        decimals: STATEMENT_SCALE,
                      })}
                    </bdi>
                  </dd>
                </div>
                <div className="flex gap-2">
                  <dt className="text-muted-foreground">
                    {t('salonStatements.payrollAllocation.allocatedAt')}
                  </dt>
                  <dd>{formatting.formatInstant(detail.payrollAllocation.allocatedAt)}</dd>
                </div>
              </dl>
              <p className="mt-2 text-sm">
                {t('salonStatements.payrollAllocation.bankBlocked')}
              </p>
            </section>
          )}

          {detailOrigin &&
            detailOrigin.slug === slug &&
            statementIdentity(detailOrigin.id) === statementIdentity(id) &&
            statementIdentity(detailOrigin.id) === statementIdentity(detail.id) && (
              <StatementExport
                key={`${detailOrigin.slug}:${statementIdentity(detailOrigin.id)}`}
                statementId={detailOrigin.id}
                status={detail.status}
              />
            )}

          <StatementApproval
            statement={{
              id: detail.id,
              number: detail.number,
              month: detail.month,
              edition: detail.edition,
              currency: detail.currency,
              status: detail.status,
              disposition: detail.disposition,
              totals: {
                net: detail.totals.net,
                carryIn: detail.totals.carryIn,
                due: detail.totals.due,
              },
              carrySources: detail.carrySources,
              reviewDigest: detail.reviewDigest,
              approvalEligible: detail.approvalEligible,
              approval: detail.approval,
              earliestApprovalAt: detail.earliestApprovalAt,
            }}
            showIdentity={false}
            onRefresh={() => void refreshAfterStaleReview()}
            onApproved={() => void refresh()}
          />

          <StatementEvidence events={detail.events} />

          {/* The evidence of a statement is paginated: the last event of it is
              reachable before the statement is approved. */}
          {eventsTotal > 0 && (
            <Pagination
              page={detail.events.page}
              pageSize={eventsSize}
              total={eventsTotal}
              totalPages={Math.max(1, Math.ceil(eventsTotal / eventsSize))}
              onPageChange={(next) => setEventsPage(next)}
            />
          )}
        </>
      )}
    </main>
  )
}
