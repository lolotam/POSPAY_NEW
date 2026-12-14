'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode, Ref } from 'react'
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs'
import { useTranslations } from 'next-intl'

// Keep connectivity visible when switching mobile tabs or resizing the register.
export function RegisterFrame({ status, children }: { status: ReactNode, children: ReactNode }) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {status}
      <div className="flex min-h-0 min-w-0 flex-1">{children}</div>
    </div>
  )
}

export interface RegisterLayoutProps {
  itemCount: number
  products: ReactNode
  cart: ReactNode
}

type RegisterView = 'products' | 'cart'

const MD_QUERY = '(min-width: 48rem)'

const PHONE_TAB_CLASS =
  'min-h-[44px] h-auto w-full justify-center border-b-2 border-transparent bg-pp-surface px-3 py-2 text-sm font-medium text-pp-fg-soft hover:text-pp-fg data-selected:border-pp-primary data-selected:font-semibold data-selected:text-pp-fg focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-pp-primary'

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
  const t = useTranslations('pos')

  // Desktop first, like useBreakpoint, to avoid a hydration flash on desktop.
  const [isDesktop, setIsDesktop] = useState(true)
  const [view, setView] = useState<RegisterView>('products')
  const productsRef = useRef<HTMLDivElement>(null)
  const cartRef = useRef<HTMLDivElement>(null)
  const tablistRef = useRef<HTMLDivElement>(null)
  // Where focus was at the moment the viewport crossed 768px. It is read in
  // the same listener that updates the breakpoint, before React re-renders,
  // because microtasks (and so React) may run between separate listeners.
  const crossingFocusRef = useRef<RegisterView | null>(null)

  useEffect(() => {
    // Same unit as Tailwind 4 `md:` (48rem), so tabs and pane widths switch
    // together even when the browser default font size is not 16px.
    const media = window.matchMedia(MD_QUERY)
    // Same initial sync as useBreakpoint: the server cannot know the width.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIsDesktop(media.matches)
    const onChange = (event: MediaQueryListEvent) => {
      snapshotFocus()
      setIsDesktop(event.matches)
    }
    const snapshotFocus = () => {
      const active = document.activeElement
      const tab = active && tablistRef.current?.contains(active)
        ? active.closest<HTMLElement>('[role="tab"]')
        : null
      crossingFocusRef.current = tab
        ? (tab.dataset.view as RegisterView)
        : active && cartRef.current?.contains(active)
          ? 'cart'
          : active && productsRef.current?.contains(active)
            ? 'products'
            : null
    }
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])

  // Keep focus visible when the viewport crosses 768px. Runs before paint.
  useLayoutEffect(() => {
    const focused = crossingFocusRef.current
    crossingFocusRef.current = null
    if (!focused) return
    if (!isDesktop) {
      // Show the pane that held focus, in the same frame the other one hides.
      setView(focused)
      return
    }
    // A focused tab left the page with the tablist: move focus into its pane.
    const active = document.activeElement
    if (active && active !== document.body) return
    const pane = focused === 'cart' ? cartRef.current : productsRef.current
    const root = pane?.firstElementChild as HTMLElement | null | undefined
    const target = pane?.querySelector<HTMLElement>(FOCUSABLE) ?? root
    if (!target) return
    if (target === root && !root.hasAttribute('tabindex')) root.setAttribute('tabindex', '-1')
    target.focus()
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
            ref={tablistRef}
            aria-label={t('register.viewsLabel')}
            className="grid shrink-0 grid-cols-2 border-b border-pp-border bg-pp-surface"
          >
            <TabsTab value="products" className={PHONE_TAB_CLASS} data-view="products">
              {t('register.productsTab')}
            </TabsTab>
            <TabsTab value="cart" className={PHONE_TAB_CLASS} data-view="cart">
              {t('register.cartTab', { countText: String(itemCount) })}
            </TabsTab>
          </TabsList>
          <div role="status" aria-live="polite" className="sr-only">
            {t('register.cartStatus', { count: itemCount, countText: String(itemCount) })}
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
