'use client'

import { useTranslations } from 'next-intl'

export interface StatementEvidenceEvent {
  id: string
  kind: string
  postedAt: string
  businessDate: string
  postingZone: string
  earningBranchId: string
  eventBranchId: string
  sourceSaleId: string
  sourceLineId: string
  itemId: string
  shareBps: number
  commissionAmount: string
  parentId: string | null
  originalEarningDate: string | null
}

export interface StatementEvidenceProps {
  events: {
    items: StatementEvidenceEvent[]
    page: number
    pageSize: number
    total: number
  }
}

const KIND_KEYS = {
  earn: 'salonStatements.evidence.kinds.earn',
  return: 'salonStatements.evidence.kinds.return',
  void: 'salonStatements.evidence.kinds.void',
} as const

function kindKeyOf(kind: string) {
  return KIND_KEYS[kind as keyof typeof KIND_KEYS] ?? 'salonStatements.evidence.kinds.other'
}

// An earning reads as a plus and a reversal as its own minus, so the reader
// never has to look at the kind to know the direction of the amount.
function signedAmount(amount: string): string {
  return amount.startsWith('-') ? amount : `+${amount}`
}

export function StatementEvidence({ events }: StatementEvidenceProps) {
  const t = useTranslations('commissions')

  return (
    <section className="mt-6">
      <h2 className="text-lg font-semibold">{t('salonStatements.evidence.title')}</h2>

      {events.items.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">
          {t('salonStatements.evidence.empty')}
        </p>
      ) : (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-sm">
            <thead>
              <tr className="border-b text-start">
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('salonStatements.evidence.kind')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('salonStatements.evidence.businessDate')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('salonStatements.evidence.amount')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('salonStatements.evidence.originalEarningDate')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('salonStatements.evidence.zone')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('salonStatements.evidence.share')}
                </th>
              </tr>
            </thead>
            <tbody>
              {events.items.map((event) => (
                <tr key={event.id} className="border-b last:border-b-0">
                  <td className="px-3 py-2">{t(kindKeyOf(event.kind))}</td>
                  <td className="px-3 py-2">{event.businessDate}</td>
                  <td className="px-3 py-2">{signedAmount(event.commissionAmount)}</td>
                  <td className="px-3 py-2">{event.originalEarningDate ?? '—'}</td>
                  <td className="px-3 py-2">{event.postingZone}</td>
                  <td className="px-3 py-2">{`${event.shareBps / 100}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
