'use client'

import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs'
import type { ReactNode } from 'react'
import { getDictionary } from '@/components/landing/i18n'
import type { LandingDictionary, LandingLocale, ModuleTabId } from '@/components/landing/i18n/types'
import { Reveal } from '@/components/landing/motion/Reveal'
import { MockAccounting, MockDashboard, MockInventory, MockPOS } from '@/components/landing/mockups'
import { AccessPreview } from './previews/AccessPreview'
import { MarketingPreview } from './previews/MarketingPreview'
import { PayrollPreview } from './previews/PayrollPreview'

/** The mock of every module that already had a screen of its own. */
const LEGACY_MOCKS: Partial<Record<ModuleTabId, ReactNode>> = {
  pos: <MockPOS />,
  inventory: <MockInventory />,
  accounting: <MockAccounting />,
  dashboard: <MockDashboard />,
}

/** One tab of the band. */
type ModuleTab = LandingDictionary['modules']['tabs'][number]

/** The words of the sample screens. */
type PreviewLabels = LandingDictionary['modules']['previews']

/**
 * The band that shows the modules of the product.
 *
 * The till, the stock, the accounts, the staff and the figures all write into
 * the same ledger, so the tabs sit over one picture of the product. Every tab
 * opens a screen of its own: the four older mocks, the payroll run of the
 * staff, the access of the company and its marketing.
 */
export function Modules({ locale }: { locale: LandingLocale }) {
  const dictionary = getDictionary(locale)
  const tabs = dictionary.modules.tabs

  /** One module of the band, as it is drawn under its tab. */
  function renderModule(tab: ModuleTab) {
    return (
      <div className="lp-modules">
        <div className="lp-modules__copy">
          <h3 className="lp-h2 lp-modules__title">{tab.label}</h3>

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

        <div className="lp-modules__stage">
          <span className="lp-modules__plane" aria-hidden="true" data-sc-parallax="-0.38" />

          <ModuleStage tab={tab} previews={dictionary.modules.previews} />
        </div>
      </div>
    )
  }

  return (
    <section className="lp-band lp-band--surface lp-modules-band" data-sc-act="flow">
      <div className="lp-inner">
        <Reveal>
          <h2 className="lp-h2">{dictionary.modules.title}</h2>
        </Reveal>

        <Reveal>
          <p className="lp-lead lp-section__lead">{dictionary.modules.lead}</p>
        </Reveal>

        <div className="lp-modules-tabs">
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
                {renderModule(tab)}
              </TabsPanel>
            ))}
          </Tabs>

          <noscript>
            <style>{`.lp-root .lp-modules-tabs > [data-slot="tabs"] { display: none !important; }
    .lp-root .lp-modules-tabs noscript { display: grid; gap: 3rem; }
    .lp-root .lp-modules-tabs noscript .lp-demo__scale [style*="opacity"] { opacity: 1 !important; transform: none !important; }`}</style>
            {tabs.map((tab) => (
              <div key={tab.id}>{renderModule(tab)}</div>
            ))}
          </noscript>
        </div>
      </div>
    </section>
  )
}

/**
 * The screen of one module.
 *
 * The four older modules show the mock they had. The three newer ones show a
 * screen written for this band, in the language of the page.
 */
function ModuleStage({ tab, previews }: { tab: ModuleTab; previews: PreviewLabels }) {
  const mock = LEGACY_MOCKS[tab.id]

  return (
    <div className="lp-demo">
      <div className="lp-demo__bar">
        <span className="lp-demo__dots" aria-hidden="true">
          <span className="lp-demo__dot" />
          <span className="lp-demo__dot" />
          <span className="lp-demo__dot" />
        </span>

        {mock ? null : (
          <span className="lp-demo__example">{exampleLabel(tab.id, previews)}</span>
        )}
      </div>

      {mock ? (
        <div className="lp-demo__screen" dir="ltr" aria-hidden="true">
          <div className="lp-demo__scale">{mock}</div>
        </div>
      ) : (
        <div className="lp-demo__live">{previewOf(tab.id, previews)}</div>
      )}
    </div>
  )
}

/** The screen of the modules that have one of their own. */
function previewOf(id: ModuleTabId, previews: PreviewLabels): ReactNode {
  switch (id) {
    case 'hr':
      return <PayrollPreview labels={previews.hr} />
    case 'it':
      return <AccessPreview labels={previews.it} />
    case 'marketing':
      return <MarketingPreview labels={previews.marketing} />
    default:
      return null
  }
}

/** The word that marks a screen as a sample. */
function exampleLabel(id: ModuleTabId, previews: PreviewLabels): string {
  switch (id) {
    case 'hr':
      return previews.hr.example
    case 'it':
      return previews.it.example
    case 'marketing':
      return previews.marketing.example
    default:
      return ''
  }
}

export default Modules
