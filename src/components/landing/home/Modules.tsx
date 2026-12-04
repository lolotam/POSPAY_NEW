'use client'

import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs'
import type { ReactNode } from 'react'
import { getDictionary } from '@/components/landing/i18n'
import type { LandingLocale } from '@/components/landing/i18n/types'
import { Reveal } from '@/components/landing/motion/Reveal'
import {
  MockAccounting,
  MockDashboard,
  MockInventory,
  MockPOS,
} from '@/components/landing/mockups'

/** The mock of every module of the product. */
const MODULE_MOCKS: Record<string, ReactNode> = {
  pos: <MockPOS />,
  inventory: <MockInventory />,
  accounting: <MockAccounting />,
  hr: <MockDashboard />,
  dashboard: <MockDashboard />,
}

/**
 * The band that shows the modules of the product.
 *
 * The till, the stock, the accounts, the staff and the figures all write into
 * the same ledger, so the tabs sit over one picture of the product.
 */
export function Modules({ locale }: { locale: LandingLocale }) {
  const dictionary = getDictionary(locale)
  const tabs = dictionary.modules.tabs

  return (
    <section className="lp-band lp-band--surface">
      <div className="lp-inner">
        <Reveal>
          <h2 className="lp-h2">{dictionary.modules.title}</h2>
        </Reveal>

        <Reveal>
          <p className="lp-lead lp-section__lead">{dictionary.modules.lead}</p>
        </Reveal>

        <Tabs defaultValue={tabs[0]?.id}>
          <TabsList aria-label={dictionary.modules.tabsLabel}>
            {tabs.map((tab) => (
              <TabsTab key={tab.id} value={tab.id}>
                {tab.label}
              </TabsTab>
            ))}
          </TabsList>

          {tabs.map((tab) => (
            <TabsPanel key={tab.id} value={tab.id}>
              <div className="lp-modules">
                <div className="lp-modules__copy">
                  <p className="lp-section__lead">{tab.description}</p>
                  <ul className="lp-modules__features">
                    {tab.features.map((feature) => (
                      <li key={feature} className="lp-claim">
                        <span className="lp-claim__mark" aria-hidden="true" />
                        <span>{feature}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="lp-scene__mock" dir="ltr" aria-hidden="true">
                  <div className="lp-scene__mock-inner">{MODULE_MOCKS[tab.id]}</div>
                </div>
              </div>
            </TabsPanel>
          ))}
        </Tabs>
      </div>
    </section>
  )
}

export default Modules
