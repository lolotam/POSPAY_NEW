'use client'

import { useLayoutEffect, useRef, useState } from 'react'
import type { FocusEvent, ReactNode, Ref } from 'react'
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs'
import { useBreakpoint } from '@/hooks/useResponsive'

export interface RegisterLayoutProps {
  itemCount: number
  products: ReactNode
  cart: ReactNode
}

type RegisterView = 'products' | 'cart'

const PHONE_TAB_CLASS =
  'min-h-[44px] h-auto w-full justify-center border-b-2 border-transparent bg-white px-3 py-2 text-sm font-medium text-gray-600 hover:text-gray-900 data-selected:border-blue-600 data-selected:font-semibold data-selected:text-gray-900 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600'

const FOCUSABLE =
  'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'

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
  const [view, setView] = useState<RegisterView>('products')
  const productsRef = useRef<HTMLDivElement>(null)
  const cartRef = useRef<HTMLDivElement>(null)
  // The tab that had focus; the tablist leaves the page at md+, so focus moves
  // to the matching pane instead of falling back to the document body.
  const focusedTabRef = useRef<RegisterView | null>(null)

  // Keep focus visible when the viewport crosses 768px. Runs before paint, so
  // a focused element in the pane that is about to be hidden is still active.
  useLayoutEffect(() => {
    const active = document.activeElement
    if (!isDesktop) {
      // The tab has to follow focus in the same frame the other pane hides,
      // before the browser drops focus from the hidden field.
      const focusedView: RegisterView | null =
        active && cartRef.current?.contains(active)
          ? 'cart'
          : active && productsRef.current?.contains(active)
            ? 'products'
            : null
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (focusedView) setView(focusedView)
      return
    }
    const fromTab = focusedTabRef.current
    focusedTabRef.current = null
    if (!fromTab || (active && active !== document.body)) return
    const pane = fromTab === 'cart' ? cartRef.current : productsRef.current
    pane?.querySelector<HTMLElement>(FOCUSABLE)?.focus()
  }, [isDesktop])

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

  const tabFocusProps = (tab: RegisterView) => ({
    onFocus: () => {
      focusedTabRef.current = tab
    },
    onBlur: (event: FocusEvent) => {
      // A tab removed with the tablist blurs with no next target; keep the
      // record for the breakpoint effect in that case.
      if (event.relatedTarget) focusedTabRef.current = null
    },
  })

  return (
    <Tabs
      value={view}
      onValueChange={(next) => {
        if (next === 'products' || next === 'cart') setView(next)
      }}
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
            <TabsTab value="products" className={PHONE_TAB_CLASS} {...tabFocusProps('products')}>
              Products
            </TabsTab>
            <TabsTab value="cart" className={PHONE_TAB_CLASS} {...tabFocusProps('cart')}>
              {`Cart (${itemCount})`}
            </TabsTab>
          </TabsList>
          <div role="status" aria-live="polite" className="sr-only">
            {`Cart: ${itemCount} ${itemCount === 1 ? 'item' : 'items'}`}
          </div>
        </>
      )}

      <TabsPanel
        ref={productsRef}
        value="products"
        keepMounted
        className={panelClassName}
        render={renderPanel}
      >
        {products}
      </TabsPanel>

      <TabsPanel
        ref={cartRef}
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
