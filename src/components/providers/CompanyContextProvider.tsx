'use client'

import { createContext, useContext, ReactNode } from 'react'
import type { AppLocale } from '@/i18n/config'
import type { TerminologyMap } from '@/lib/terminology'
import type { AttendanceNavigation } from '@/lib/navigation/module-sidebar'

export interface CompanyContext {
  attendance?: AttendanceNavigation
  userId?: string
  tenantId: string
  tenantSlug: string
  tenantName: string
  businessType: string
  role: string
  isOwner: boolean
  currency: string
  dateFormat: string
  timeFormat: string
  /** The business zone of the tenant (station 2.7). */
  timezone?: string
  /** The language of the screen (station 2.7b). */
  locale?: AppLocale
  /** Business-type words already in the user's language (salon only today). */
  terms?: TerminologyMap
}

const CompanyCtx = createContext<CompanyContext | null>(null)

interface CompanyContextProviderProps {
  children: ReactNode
  value: CompanyContext
}

export function CompanyContextProvider({ children, value }: CompanyContextProviderProps) {
  return (
    <CompanyCtx.Provider value={value}>
      {children}
    </CompanyCtx.Provider>
  )
}

export function useCompany(): CompanyContext {
  const context = useContext(CompanyCtx)
  if (!context) {
    throw new Error('useCompany must be used within a CompanyContextProvider')
  }
  return context
}

export function useCompanyOptional(): CompanyContext | null {
  return useContext(CompanyCtx)
}
