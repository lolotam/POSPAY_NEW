'use client'

import type { ReactNode, Ref } from 'react'
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs'
import { useBreakpoint } from '@/hooks/useResponsive'

export interface RegisterLayoutProps {
  itemCount: number
  products: ReactNode
  cart: ReactNode
}

const PHONE_TAB_CLASS =
  'min-h-[44px] h-auto w-full justify-center border-b-2 border-transparent bg-white px-3 py-2 text-sm font-medium text-gray-600 hover:text-gray-900 data-selected:border-blue-600 data-selected:font-semibold data-selected:text-gray-900 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600'

function renderDesktopNeutralDiv(props: Record<string, unknown>) {
  return (
    <div ref={props.ref as Ref<HTMLDivElement>} className="contents">
      {props.children as ReactNode}
    </div>
  )
}

/**
 * Switches the POS register between Products/Cart tabs on phones (<768px) and
 * a transparent contents wrapper on md+ so both panes stay mounted in the flex row.
 */
export function RegisterLayout({
  itemCount,
  products,
  cart,
}: RegisterLayoutProps) {
  const isDesktop = useBreakpoint('md')

  const renderRoot = (props: Record<string, unknown>) =>
    isDesktop ? renderDesktopNeutralDiv(props) : <div {...props} />

  const renderPanel = (props: Record<string, unknown>) =>
    isDesktop ? renderDesktopNeutralDiv(props) : <div {...props} />

  const panelClassName = isDesktop
    ? 'contents'
    : (state: { selected: boolean }) =>
        state.selected
          ? 'flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto py-0'
          : undefined

  return (
    <Tabs
      defaultValue="products"
      className={
        isDesktop ? 'contents' : 'flex min-h-0 min-w-0 flex-1 flex-col'
      }
      render={renderRoot}
    >
      {!isDesktop && (
        <>
          <TabsList
            aria-label="Register views"
            className="grid shrink-0 grid-cols-2 border-b border-gray-200 bg-white"
          >
            <TabsTab value="products" className={PHONE_TAB_CLASS}>
              Products
            </TabsTab>
            <TabsTab value="cart" className={PHONE_TAB_CLASS}>
              {`Cart (${itemCount})`}
            </TabsTab>
          </TabsList>
          <div role="status" aria-live="polite" className="sr-only">
            {`Cart: ${itemCount} ${itemCount === 1 ? 'item' : 'items'}`}
          </div>
        </>
      )}

      <TabsPanel
        key="products"
        value="products"
        keepMounted
        className={panelClassName}
        render={renderPanel}
      >
        {products}
      </TabsPanel>

      <TabsPanel
        key="cart"
        value="cart"
        keepMounted
        className={panelClassName}
        render={renderPanel}
      >
        {cart}
      </TabsPanel>
    </Tabs>
  )
}
