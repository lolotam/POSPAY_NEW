'use client'

import { useEffect, useState } from 'react'
import { AccountHeader } from './AccountHeader'
import { AccountSidebar } from './AccountSidebar'

/** The key that remembers the collapsed sidebar on the desktop. */
const SIDEBAR_COLLAPSED_KEY = 'pospay.account.sidebar.collapsed'

export function AccountShell({ children }: { children: React.ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(false)

  // The saved state is read after the mount, so the server and the browser
  // draw the same sidebar on the first paint.
  useEffect(() => {
    try {
      if (window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true') {
        // The browser storage is an external system, so the shell reads it
        // after the mount and applies it once.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setCollapsed(true)
      }
    } catch {
      // A blocked storage keeps the sidebar expanded.
    }
  }, [])

  function toggleCollapsed() {
    const next = !collapsed
    setCollapsed(next)
    try {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(next))
    } catch {
      // A blocked storage only costs the remembered state.
    }
  }

  return (
    <>
      <AccountHeader
        onMobileMenuToggle={() => setMobileOpen(!mobileOpen)}
        mobileMenuOpen={mobileOpen}
        sidebarCollapsed={collapsed}
        onSidebarCollapseToggle={toggleCollapsed}
      />
      <div className="flex pt-16">
        <AccountSidebar
          mobileOpen={mobileOpen}
          onMobileClose={() => setMobileOpen(false)}
          collapsed={collapsed}
        />
        <main
          className={`flex-1 p-4 lg:p-8 pb-20 lg:pb-8 ${
            collapsed ? 'lg:ms-16' : 'lg:ms-64'
          }`}
        >
          {/* Full width, like the tenant app: a page that wants a narrow
              column (a form, an empty state) sets its own max width. */}
          <div className="w-full min-w-0">
            {children}
          </div>
        </main>
      </div>
    </>
  )
}
