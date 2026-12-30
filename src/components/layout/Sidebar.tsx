'use client'

import { useState, useEffect, useCallback, createContext, useContext } from 'react'
import { usePathname } from 'next/navigation'
import { useIsMobile, useBreakpoint } from '@/hooks/useResponsive'

// ============================================
// SIDEBAR CONTEXT
// ============================================

interface SidebarContextType {
  collapsed: boolean
  setCollapsed: (collapsed: boolean) => void
  hidden: boolean
  showSidebar: () => void
  hideSidebar: () => void
  isAutoHideViewport: boolean
  mobileDrawerAvailable: boolean
  registerMobileDrawer?: (pathname: string) => (() => void) | undefined
  mobileOpen: boolean
  setMobileOpen: (open: boolean) => void
}

const SidebarContext = createContext<SidebarContextType | null>(null)

export function useSidebar(): SidebarContextType {
  const context = useContext(SidebarContext)
  // Return default values if context is not yet available (during SSR or before mount)
  if (!context) {
    return {
      collapsed: false,
      setCollapsed: () => {},
      hidden: false,
      showSidebar: () => {},
      hideSidebar: () => {},
      isAutoHideViewport: false,
      mobileDrawerAvailable: false,
      mobileOpen: false,
      setMobileOpen: () => {},
    }
  }
  return context
}

// ============================================
// SIDEBAR PROVIDER
// ============================================

export function SidebarProvider({ children }: { children: React.ReactNode }) {
  const [collapsed, setCollapsedState] = useState(false)
  const [mobileDrawer, setMobileDrawer] = useState<{ pathname: string; open: boolean } | null>(null)
  const [mounted, setMounted] = useState(false)
  const isMobile = useIsMobile()
  const isDesktop = useBreakpoint('lg', 'up') // matches lg:hidden CSS on hamburger/sidebar
  const pathname = usePathname()

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true)
  }, [])

  const setCollapsed = (value: boolean) => {
    setCollapsedState(value)
  }

  const registerMobileDrawer = useCallback((drawerPathname: string) => {
    if (isDesktop) return
    setMobileDrawer({ pathname: drawerPathname, open: false })
    return () => {
      setMobileDrawer(drawer => drawer?.pathname === drawerPathname ? null : drawer)
    }
  }, [isDesktop])

  const mobileDrawerAvailable = !isDesktop && mobileDrawer?.pathname === pathname
  const mobileOpen = mobileDrawerAvailable && mobileDrawer.open

  const setMobileOpen = useCallback((open: boolean) => {
    setMobileDrawer(drawer => {
      if (isDesktop || drawer?.pathname !== pathname || drawer.open === open) return drawer
      return { ...drawer, open }
    })
  }, [isDesktop, pathname])

  const showSidebar = () => {
    if (isMobile) {
      setMobileOpen(true)
    } else {
      setCollapsed(false)
    }
  }

  const hideSidebar = () => {
    if (isMobile) {
      setMobileOpen(false)
    } else {
      setCollapsed(true)
    }
  }

  // Prevent hydration mismatch
  if (!mounted) {
    return <>{children}</>
  }

  return (
    <SidebarContext.Provider value={{
      collapsed,
      setCollapsed,
      hidden: false,
      showSidebar,
      hideSidebar,
      isAutoHideViewport: isMobile,
      mobileDrawerAvailable,
      registerMobileDrawer,
      mobileOpen,
      setMobileOpen,
    }}>
      {children}
    </SidebarContext.Provider>
  )
}
