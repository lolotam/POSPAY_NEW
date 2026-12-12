'use client'

import { useCallback, useState } from 'react'
import { useParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { useRealtimeData } from '@/hooks'
import {
  StatementEvidence,
  type StatementEvidenceEvent,
} from '@/components/commissions/StatementEvidence'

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
  reviewDigest: string
}

type ScreenState = 'ready' | 'denied' | 'missing' | 'failed'

// One statement with its evidence. The read is company-only, so the page mounts
// this component inside <CompanyScopeGuard>.
export function SalonStatementDetailScreen() {
  const t = useTranslations('commissions')
  const params = useParams<{ slug?: string; id?: string }>()
  const slug = params?.slug ?? ''
  const id = params?.id ?? ''

  const [detail, setDetail] = useState<StatementDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [state, setState] = useState<ScreenState>('ready')

  const load = useCallback(async () => {
    if (!id) return
    setLoading(true)
    try {
      const response = await fetch(`/api/salon-statements/${id}`)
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
      setDetail(body)
      setState('ready')
    } catch {
      setState('failed')
      setDetail(null)
    } finally {
      setLoading(false)
    }
  }, [id])

  useRealtimeData(load, { entityType: 'commission-payout', enabled: id !== '' })

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 md:px-6">
      <Button render={<a href={`/c/${slug}/settings/salon-statements`} />}>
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
                <dd>{detail.status}</dd>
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
                <dt className="text-muted-foreground">{t('salonStatements.summary.gross')}</dt>
                <dd>{detail.totals.gross}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="text-muted-foreground">
                  {t('salonStatements.summary.deductions')}
                </dt>
                <dd>{detail.totals.deductions}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="text-muted-foreground">{t('salonStatements.summary.net')}</dt>
                <dd>{detail.totals.net}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="text-muted-foreground">{t('salonStatements.summary.carryIn')}</dt>
                <dd>{detail.totals.carryIn}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="text-muted-foreground">{t('salonStatements.summary.due')}</dt>
                <dd>{`${detail.currency} ${detail.totals.due}`}</dd>
              </div>
            </dl>
          </section>

          {detail.carrySources.length > 0 && (
            <section className="mt-6">
              <h2 className="text-lg font-semibold">{t('salonStatements.carry.title')}</h2>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full min-w-[480px] border-collapse text-sm">
                  <thead>
                    <tr className="border-b">
                      <th scope="col" className="px-3 py-2 text-start font-medium">
                        {t('salonStatements.carry.number')}
                      </th>
                      <th scope="col" className="px-3 py-2 text-start font-medium">
                        {t('salonStatements.carry.month')}
                      </th>
                      <th scope="col" className="px-3 py-2 text-start font-medium">
                        {t('salonStatements.carry.edition')}
                      </th>
                      <th scope="col" className="px-3 py-2 text-start font-medium">
                        {t('salonStatements.carry.amount')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.carrySources.map((source) => (
                      <tr key={source.id} className="border-b last:border-b-0">
                        <td className="px-3 py-2">{source.number}</td>
                        <td className="px-3 py-2">{source.month}</td>
                        <td className="px-3 py-2">{source.edition}</td>
                        <td className="px-3 py-2">{source.amount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <StatementEvidence events={detail.events} />
        </>
      )}
    </main>
  )
}
