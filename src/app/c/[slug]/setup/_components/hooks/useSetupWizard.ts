'use client'

import { useCallback, useMemo, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import type { ServiceGroupSeed } from '@/lib/setup/seed-data'
import { DEFAULT_CURRENCY_CODE } from '@/lib/money/currencies'
import { errorContractHeaders } from '@/lib/errors/contract'
import { useErrorDisplay } from '@/lib/errors/adapter'
import { resolveErrorDescriptor, type ErrorDescriptor } from '@/lib/errors/resolve'

interface CompanyInfo {
  id: string
  name: string
  businessType: string
  currency: string
  country: string
  countryName: string
  setupCompletedAt: boolean
  aiEnabled: boolean
  logoUrl?: string
}

/**
 * The failure the wizard shows.
 *
 * The kind decides where the sentence comes from: a message of the screen
 * itself, the descriptor of a response, the generic sentence of a status, or
 * the sentence of a request that never reached the server. The descriptor is
 * kept, so a language switch renders the failure again in the new language.
 */
export type SetupError =
  | { kind: 'message'; message: string }
  | { kind: 'descriptor'; descriptor: ErrorDescriptor; status: number }
  | { kind: 'status'; status: number }
  | { kind: 'network' }

// WizardData should match SetupWizardData from create-seed-data.ts
interface WizardData {
  // Step 1: Business Profile
  taxRate?: number
  taxInclusive?: boolean
  logoUrl?: string
  timezone?: string
  // The unnumbered chart of accounts template was removed, so only the
  // numbered one is left.
  coaTemplate: 'numbered'
  fiscalYearStart?: string
  fiscalYearEnd?: string
  fiscalYearName?: string

  // Step 2: Business-type specific
  selectedCategories: string[]
  categoriesOffered?: boolean
  // Restaurant specific
  numberOfTables?: number
  tableAreas?: string[]
  // Auto service specific
  selectedServiceGroups?: ServiceGroupSeed[]
  defaultLaborRate?: number

  // Step 3: Warehouses (multiple)
  warehouses?: Array<{
    name: string
    code: string
    address?: string
    phone?: string
    email?: string
    isDefault: boolean
  }>
  // Backward compat: single warehouse name
  warehouseName?: string

  // Step 4: Cost Centers & Accounting
  costCenters?: string[]
  defaultCostCenter?: string        // Name of the cost center to mark as default
  bankAccounts?: Array<{
    accountName: string
    bankName?: string
    accountNumber?: string
    branchCode?: string
    isDefault: boolean
  }>
  accountOverrides?: Record<string, string> // Maps setting key to account number (overrides SYSTEM_ACCOUNT_DEFAULTS)

  // Step 5: POS & Payments
  paymentMethods: string[]
  posProfileName: string
  receiptFormat: string
  posWarehouseName?: string          // Selected warehouse for POS profile
  posCostCenter?: string             // Selected cost center for POS profile

  // Step 6: Users & Permissions
  users?: Array<{
    email: string
    role: string
    sendInvite: boolean
  }>

  // Step 7: Email Configuration
  emailConfig?: {
    smtpServer: string
    smtpPort: number
    smtpUsername: string
    smtpPassword: string
    useSSL: boolean
    fromEmail: string
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any
}

export function useSetupWizard(companySlug: string) {
  const [wizardData, setWizardData] = useState<WizardData>({
    selectedCategories: [],
    coaTemplate: 'numbered',
    paymentMethods: ['cash'],
    posProfileName: 'Default POS',
    receiptFormat: '80mm'
  })
  const [isCompleting, setIsCompleting] = useState(false)
  const [isCompleted, setIsCompleted] = useState(false)
  const [error, setErrorState] = useState<SetupError | null>(null)
  const [companyInfo, setCompanyInfo] = useState<CompanyInfo | null>(null)

  const { describe, describeStatus, describeNetwork } = useErrorDisplay()
  const t = useTranslations('onboarding')

  // The language of the setup screen. It decides the language of the
  // initial values of the new company (the letter head, the print templates
  // and the footer), so the server is told which screen provisioned it.
  const locale = useLocale()

  /**
   * The sentence of the failure, in the language of the screen.
   *
   * It is read from the state on every render, so a language switch renders
   * the failure again in the new language.
   */
  const errorMessage = useMemo(() => {
    if (!error) return null
    switch (error.kind) {
      case 'message':
        return error.message
      case 'descriptor':
        return describe(error.descriptor)
      case 'status':
        return describeStatus(error.status)
      case 'network':
        return describeNetwork()
    }
  }, [error, describe, describeStatus, describeNetwork])

  /**
   * The failure of a request is read through the error contract: the
   * descriptor is kept, and the sentence of the server is never shown as it
   * is.
   */
  const readFailure = useCallback(
    async (res: Response): Promise<SetupError> => {
      const body = await res.json().catch(() => null)
      const descriptor = resolveErrorDescriptor(body)
      const failure: SetupError = descriptor
        ? { kind: 'descriptor', descriptor, status: res.status }
        : { kind: 'status', status: res.status }
      setErrorState(failure)
      return failure
    },
    []
  )

  /** The request never reached the server. */
  const networkFailure = useCallback((): SetupError => {
    const failure: SetupError = { kind: 'network' }
    setErrorState(failure)
    return failure
  }, [])

  // Update wizard data with partial updates (for child components)
  const updateWizardData = useCallback((updates: Partial<WizardData>) => {
    setWizardData(prev => ({
      ...prev,
      ...updates
    }))
  }, [])

  // Load company info and setup progress. Returns the last completed step index (-1 if none).
  const loadProgress = useCallback(async (): Promise<number> => {
    try {
      // Fetch company info
      const companyRes = await fetch(`/api/c/${companySlug}/info`, {
        headers: errorContractHeaders(),
      })
      if (!companyRes.ok) {
        await readFailure(companyRes)
        return -1
      }
      const companyData = await companyRes.json()
      setCompanyInfo({
        id: companyData.id,
        name: companyData.name,
        businessType: companyData.businessType || 'retail',
        currency: companyData.currency || DEFAULT_CURRENCY_CODE,
        country: companyData.country || '',
        countryName: companyData.countryName || '',
        setupCompletedAt: !!companyData.setupCompletedAt,
        aiEnabled: !!companyData.aiEnabled
      })

      // Fetch saved setup progress
      const progressRes = await fetch(`/api/c/${companySlug}/setup/progress`, {
        headers: errorContractHeaders(),
      })
      if (progressRes.ok) {
        const progressData = await progressRes.json()
        if (progressData.data) {
          setWizardData(prev => ({
            ...prev,
            ...progressData.data,
            // The unnumbered chart of accounts template was removed, so a
            // wizard that was saved with it is normalised to the numbered
            // one and is not refused by the setup route.
            coaTemplate: 'numbered',
          }))
        }
        return progressData.currentStep ?? -1
      }
      await readFailure(progressRes)
      return -1
    } catch {
      networkFailure()
      return -1
    }
  }, [companySlug, readFailure, networkFailure])

  // Save step data to backend. It answers whether the step was saved.
  const saveStep = useCallback(async (stepIndex: number, data: WizardData, completed = true): Promise<boolean> => {
    try {
      const response = await fetch(`/api/c/${companySlug}/setup/step/${stepIndex}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        body: JSON.stringify({ data, completed })
      })

      if (!response.ok) {
        await readFailure(response)
        return false
      }

      return true
    } catch {
      networkFailure()
      return false
    }
  }, [companySlug, readFailure, networkFailure])

  // Reset setup progress
  const resetSetup = useCallback(async (): Promise<boolean> => {
    try {
      const response = await fetch(`/api/c/${companySlug}/setup/reset`, {
        method: 'DELETE',
        headers: errorContractHeaders(),
      })

      if (!response.ok) {
        await readFailure(response)
        return false
      }

      setWizardData({
        selectedCategories: [],
        coaTemplate: 'numbered',
        paymentMethods: ['cash'],
        posProfileName: 'Default POS',
        receiptFormat: '80mm'
      })
      setIsCompleted(false)
      setErrorState(null)

      return true
    } catch {
      networkFailure()
      return false
    }
  }, [companySlug, readFailure, networkFailure])

  // Complete setup (final step)
  const completeSetup = useCallback(async (): Promise<boolean> => {
    setIsCompleting(true)
    setErrorState(null)

    try {
      const response = await fetch(`/api/c/${companySlug}/setup/complete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...errorContractHeaders() },
        // The language of the screen travels with the request: it decides
        // the language of the initial values of the new company.
        body: JSON.stringify({ ...wizardData, locale })
      })

      if (!response.ok) {
        await readFailure(response)
        return false
      }

      const result = await response.json()
      if (result.failedInvites?.length > 0) {
        // The setup itself succeeded; only the invitations failed.
        setErrorState({
          kind: 'message',
          message: t('wizard.invitesFailed', { emails: result.failedInvites.join(', ') }),
        })
      }
      setIsCompleted(true)
      return true
    } catch {
      networkFailure()
      return false
    } finally {
      setIsCompleting(false)
    }
  }, [companySlug, wizardData, locale, readFailure, networkFailure, t])

  /** A message of the screen itself replaces the failure of a request. */
  const setError = useCallback((message: string | null) => {
    setErrorState(message ? { kind: 'message', message } : null)
  }, [])

  return {
    wizardData,
    updateWizardData,
    setWizardData,
    saveStep,
    loadProgress,
    resetSetup,
    completeSetup,
    isCompleting,
    isCompleted,
    error,
    errorMessage,
    setError,
    companyInfo
  }
}
