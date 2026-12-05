'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { useSession } from 'next-auth/react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Building2, ChevronDown, Check, Settings } from 'lucide-react'
import {
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
} from '@ui-sdk/react/menu'
import { usePanelAlign } from '@/lib/ui/use-panel-align'
import { cn } from '@/lib/utils'

interface Company {
  id: string
  name: string
  slug: string
  businessType: string
  status: string
  role: string
  isOwner: boolean
  subscription: {
    status: string
    tierName: string
  } | null
}

interface CompanySwitcherProps {
  currentSlug?: string
  /** Extra classes for the trigger, so a shell can give it a larger hit area. */
  className?: string
  /**
   * The palette of the trigger. The legacy variant keeps the white text of
   * the dark navbar, and the shell variant uses the PosPay tokens, so the
   * trigger stays readable in the light mode.
   */
  variant?: 'legacy' | 'shell'
  /** Controlled open state, so a shell can close open panels before a modal. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  onOpenChangeComplete?: (open: boolean) => void
}

export function CompanySwitcher({
  currentSlug,
  className,
  variant = 'legacy',
  open: controlledOpen,
  onOpenChange,
  onOpenChangeComplete,
}: CompanySwitcherProps) {
  const t = useTranslations('layout')
  const { data: session } = useSession()
  const router = useRouter()
  const [internalOpen, setInternalOpen] = useState(false)
  const isControlled = controlledOpen !== undefined
  const isOpen = isControlled ? controlledOpen : internalOpen
  const pendingHrefRef = useRef<string | null>(null)
  const align = usePanelAlign(variant, 'left', 'start')
  const [companies, setCompanies] = useState<Company[]>([])
  const [switching, setSwitching] = useState<string | null>(null)
  const fetchedRef = useRef(false)

  const fetchCompanies = useCallback(async () => {
    if (!session?.user?.accountId) return
    if (fetchedRef.current) return
    fetchedRef.current = true

    try {
      const res = await fetch('/api/my-companies')
      if (res.ok) {
        const data = await res.json()
        setCompanies(data)
      } else {
        // Allow retry on next mount, but don't retry on every render
        fetchedRef.current = false
      }
    } catch {
      fetchedRef.current = false
    }
  }, [session?.user?.accountId])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchCompanies()
  }, [fetchCompanies])

  const handleOpenChange = useCallback((next: boolean) => {
    if (!isControlled) setInternalOpen(next)
    onOpenChange?.(next)
  }, [isControlled, onOpenChange])

  const handleOpenChangeComplete = useCallback((next: boolean) => {
    if (!next && pendingHrefRef.current) {
      const href = pendingHrefRef.current
      pendingHrefRef.current = null
      router.push(href)
    }
    onOpenChangeComplete?.(next)
  }, [onOpenChangeComplete, router])

  const handleSwitchCompany = (company: Company) => {
    if (company.slug === currentSlug) return

    setSwitching(company.id)
    // Navigate after the top-layer menu settles.
    pendingHrefRef.current = `/c/${company.slug}/dashboard`
    handleOpenChange(false)
  }

  const handleGoToAccount = () => {
    pendingHrefRef.current = '/account'
    handleOpenChange(false)
  }

  // Don't render if no accountId (legacy users)
  if (!session?.user?.accountId) {
    return null
  }

  // Don't render if only one company
  if (companies.length <= 1) {
    return null
  }

  const currentCompany = companies.find((c) => c.slug === currentSlug)

  return (
    <Menu
      modal={false}
      open={isOpen}
      onOpenChange={handleOpenChange}
      onOpenChangeComplete={handleOpenChangeComplete}
    >
      <MenuTrigger
        className={cn(
          'group',
          variant === 'shell'
            ? 'flex items-center gap-2 rounded px-2.5 py-1.5 transition-colors text-pp-fg hover:bg-pp-surface-2'
            : 'flex items-center gap-2 px-2.5 py-1.5 rounded hover:bg-white/10 transition-colors',
          // The menu trigger brings its own surface, border and height. The
          // legacy trigger had none of them.
          'h-auto border-0 bg-transparent text-inherit font-normal',
          className,
        )}
      >
        <div
          className={cn(
            variant === 'shell'
              ? 'w-6 h-6 bg-pp-surface-2 rounded flex items-center justify-center'
              : 'w-6 h-6 bg-white/15 rounded flex items-center justify-center',
          )}
        >
          <Building2
            className={cn(
              'w-3.5 h-3.5',
              variant === 'shell' ? 'text-pp-fg-soft' : 'text-white/80',
            )}
          />
        </div>
        <span
          className={cn(
            'text-sm font-medium max-w-[120px] truncate',
            variant === 'shell' ? 'text-pp-fg' : 'text-white/90',
          )}
        >
          {currentCompany?.name || session?.user?.tenantName}
        </span>
        <ChevronDown
          className={cn(
            'w-3.5 h-3.5 transition-transform group-data-open:rotate-180',
            variant === 'shell' ? 'text-pp-fg-muted' : 'text-white/50',
          )}
        />
      </MenuTrigger>

      {/* The legacy panel hugs the physical left, while the shell panel follows
          the reading direction. */}
      <MenuContent
        side="bottom"
        align={align}
        sideOffset={4}
        className="w-64 bg-white dark:bg-gray-800 rounded shadow-lg border border-[#dee2e6] dark:border-gray-700 p-0"
      >
        <div className="p-2">
          <MenuGroup>
            <MenuGroupLabel className="text-xs font-medium text-gray-500 dark:text-gray-400 px-2 py-1">
              {t('companySwitcher.title')}
            </MenuGroupLabel>
            <div className="max-h-64 overflow-y-auto">
              {companies.map((company) => {
                const isCurrent = company.slug === currentSlug
                const isDisabled = company.status !== 'active'

                return (
                  <MenuItem
                    key={company.id}
                    value={company.id}
                    disabled={isDisabled || switching === company.id}
                    onSelect={() => !isDisabled && handleSwitchCompany(company)}
                    className={cn(
                      'w-full flex items-center gap-3 px-2 py-2 rounded text-start transition-colors',
                      isCurrent
                        ? 'bg-[#e8f0fe] dark:bg-blue-900/30'
                        : isDisabled
                        ? 'opacity-50 cursor-not-allowed'
                        : 'data-highlighted:bg-[#f8f9fa] dark:data-highlighted:bg-gray-700',
                    )}
                  >
                    <div className="w-8 h-8 bg-gray-100 dark:bg-gray-700 rounded flex items-center justify-center flex-shrink-0">
                      <Building2 className="w-4 h-4 text-gray-600 dark:text-gray-400" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-gray-900 dark:text-white truncate">
                        {company.name}
                      </div>
                      <div className="text-xs text-gray-500 dark:text-gray-400 capitalize">
                        {company.role}
                      </div>
                    </div>
                    {isCurrent && <Check className="w-4 h-4 text-blue-600 dark:text-blue-400" />}
                    {switching === company.id && (
                      <div className="w-4 h-4 border-2 border-blue-600 dark:border-blue-400 border-t-transparent rounded-full animate-spin" />
                    )}
                  </MenuItem>
                )
              })}
            </div>
          </MenuGroup>
        </div>
        <MenuSeparator className="mx-0 my-0 bg-gray-200 dark:bg-gray-700" />
        <div className="p-2">
          <MenuItem
            value="account"
            onSelect={handleGoToAccount}
            className="w-full flex items-center gap-2 px-2 py-2 rounded text-start data-highlighted:bg-[#f8f9fa] dark:data-highlighted:bg-gray-700 transition-colors"
          >
            <Settings className="w-4 h-4 text-gray-500 dark:text-gray-400" />
            <span className="text-sm text-gray-700 dark:text-gray-300">{t('companySwitcher.manage')}</span>
          </MenuItem>
        </div>
      </MenuContent>
    </Menu>
  )
}
