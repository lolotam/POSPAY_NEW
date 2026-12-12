'use client'

import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs'
import Image from 'next/image'
import type { LandingLocale } from '@/components/landing/i18n/types'
import { getSalonCopy, type SalonStory } from './salon.copy'
import { useSalonSplit, type SalonSplitValue } from './SalonSplit'
import { formatFils } from './salon.math'

/**
 * The band that shows the four sides of running a salon.
 *
 * The same picture stays on one side of the band while the tabs change the
 * story on the other: the client who came back, the message that was written
 * by hand, the owner who reads the sales of her team, and the accountant who
 * prepares the payroll. The tabs are the tabs of ui-sdk, so the arrow keys
 * move between them and the reader hears which one is open.
 *
 * The report of the owner is not a picture of numbers but the numbers
 * themselves: it reads the split the calculator holds, so the two views of
 * the salon never tell two stories.
 */
export function SalonStories({ locale }: { locale: LandingLocale }) {
  const copy = getSalonCopy(locale)
  const stories = copy.stories
  const currency = copy.calculator.receipt.currency
  const split = useSalonSplit()

  return (
    <div className="lp-salon-stories">
      <Tabs defaultValue={stories.items[0]?.id} className="lp-salon-stories__tabs">
        <TabsList aria-label={stories.tabsLabel} className="lp-salon-stories__list">
          {stories.items.map((item) => (
            <TabsTab key={item.id} value={item.id}>
              {item.label}
            </TabsTab>
          ))}
        </TabsList>

        <div className="lp-salon-stories__body">
          <div className="lp-salon-stories__photo">
            <Image
              src="/landing/salon-room.webp"
              alt={stories.imageAlt}
              fill
              sizes="(min-width: 1024px) 44vw, 100vw"
              className="lp-salon-stories__image"
            />
          </div>

          <div className="lp-salon-stories__panels">
            {stories.items.map((item) => (
              <TabsPanel key={item.id} value={item.id} className="lp-salon-stories__panel">
                <h3 className="lp-salon-stories__title">{item.title}</h3>

                <p className="lp-salon-stories__text">{item.text}</p>

                {item.id === 'owner' ? (
                  <OwnerRows item={item} currency={currency} split={split} />
                ) : (
                  <dl className="lp-salon-stories__rows">
                    {item.rows.map((row) => (
                      <div key={row.label} className="lp-salon-stories__row">
                        <dt>{row.label}</dt>
                        <dd>{row.value}</dd>
                      </div>
                    ))}
                  </dl>
                )}

                <p className="lp-salon-stories__note">{item.note}</p>
              </TabsPanel>
            ))}
          </div>
        </div>
      </Tabs>
    </div>
  )
}

/**
 * The report of the owner: what each stylist kept of the service.
 *
 * The numbers are the shares of the service, before any commission, and the
 * shampoo is not one of them: it is a product on the invoice, not a share of
 * the work. A service that was returned whole leaves nothing to share, so the
 * two shares and their sum read zero.
 */
function OwnerRows({
  item,
  currency,
  split,
}: {
  item: SalonStory
  currency: string
  split: SalonSplitValue
}) {
  const { result, returned } = split

  const salmaFils = returned ? 0 : result.salma.shareFils
  const nouraFils = returned ? 0 : result.noura.shareFils
  const amounts = [salmaFils, nouraFils, salmaFils + nouraFils]

  return (
    <dl className="lp-salon-stories__rows">
      {item.rows.map((row, index) => (
        <div key={row.label} className="lp-salon-stories__row">
          <dt>{row.label}</dt>
          <dd className="lp-salon-stories__amount">
            <bdi dir="ltr">{formatFils(amounts[index] ?? 0)}</bdi>
            <span className="lp-salon-stories__currency">{currency}</span>
          </dd>
        </div>
      ))}
    </dl>
  )
}

export default SalonStories
