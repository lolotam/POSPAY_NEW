'use client'

import { useState, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { X, Clock, ArrowRight, Zap } from 'lucide-react'
import { useUserRole } from '@/hooks'
import { Button } from '@/components/ui/button'

interface TrialBannerProps {
  companySlug: string
}

interface SubscriptionInfo {
  status: string
  trialEndsAt: string | null
}

// Only these roles should see the trial banner
const BILLING_ROLES = new Set(['owner', 'manager', 'system_manager'])

export function TrialBanner({ companySlug }: TrialBannerProps) {
  const t = useTranslations('layout')
  const [subscription, setSubscription] = useState<SubscriptionInfo | null>(null)
  const [dismissed, setDismissed] = useState(false)
  const [loading, setLoading] = useState(true)
  const userRole = useUserRole()

  // Don't show to non-billing roles (cashiers, technicians, etc.)
  const canSeeBanner = userRole ? BILLING_ROLES.has(userRole) : false

  useEffect(() => {
    if (!canSeeBanner) {
      setLoading(false)
      return
    }

    // Check if dismissed for this company
    const dismissedKey = `trial_banner_dismissed_${companySlug}`
    const dismissedTime = localStorage.getItem(dismissedKey)
    if (dismissedTime) {
      // Only keep dismissed for 24 hours
      const dismissedAt = new Date(dismissedTime).getTime()
      const now = new Date().getTime()
      if (now - dismissedAt < 24 * 60 * 60 * 1000) {
        setDismissed(true)
        setLoading(false)
        return
      }
    }

    // Fetch subscription info
    const controller = new AbortController()

    async function loadSubscription() {
      try {
        const res = await fetch('/api/company/subscription', { signal: controller.signal })
        if (controller.signal.aborted) return
        // An unprovisioned tenant has no subscription: this is expected, not an error.
        if (res.status === 404) return
        if (!res.ok) {
          console.warn('[TrialBanner] Subscription request failed', { status: res.status })
          return
        }
        const data = await res.json()
        if (controller.signal.aborted) return
        if (data.status) {
          setSubscription(data)
        }
      } catch (error) {
        if (controller.signal.aborted || (error instanceof Error && error.name === 'AbortError')) return
        console.warn('[TrialBanner] Subscription request failed', error)
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }

    void loadSubscription()
    return () => controller.abort()
  }, [companySlug, canSeeBanner])

  // Hide if: not trial, no trial end date (free plan), dismissed, or non-billing role
  if (loading || dismissed || !canSeeBanner || !subscription || subscription.status !== 'trial' || !subscription.trialEndsAt) {
    return null
  }

  const handleDismiss = () => {
    setDismissed(true)
    localStorage.setItem(`trial_banner_dismissed_${companySlug}`, new Date().toISOString())
  }

  // Calculate days remaining
  let daysRemaining = 0
  let urgencyLevel: 'low' | 'medium' | 'high' = 'low'
  if (subscription.trialEndsAt) {
    const trialEnd = new Date(subscription.trialEndsAt).getTime()
    const now = new Date().getTime()
    daysRemaining = Math.max(0, Math.ceil((trialEnd - now) / (1000 * 60 * 60 * 24)))

    if (daysRemaining <= 3) {
      urgencyLevel = 'high'
    } else if (daysRemaining <= 7) {
      urgencyLevel = 'medium'
    }
  }

  const bannerStyles = {
    low: 'bg-blue-600',
    medium: 'bg-orange-500',
    high: 'bg-red-600',
  }

  return (
    <div className={`${bannerStyles[urgencyLevel]} text-white px-4 py-2.5`}>
      <div className="max-w-7xl mx-auto flex items-center justify-between gap-4 max-xl:flex-wrap">
        <div className="flex items-center gap-3 flex-1 min-w-0">
          {urgencyLevel === 'high' ? (
            <Zap className="w-5 h-5 flex-shrink-0" />
          ) : (
            <Clock className="w-5 h-5 flex-shrink-0" />
          )}
          <p className="text-sm font-medium">
            {daysRemaining === 0
              ? t('trialBanner.endsToday')
              : daysRemaining === 1
              ? t('trialBanner.endsTomorrow')
              : t('trialBanner.daysLeft', { count: daysRemaining, countText: String(daysRemaining) })}
            <span className="hidden sm:inline ms-1">
              {' '}
              {t('trialBanner.upgradeHint')}
            </span>
          </p>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <a
            href={`${process.env.NEXT_PUBLIC_APP_DOMAIN ? `https://${process.env.NEXT_PUBLIC_APP_DOMAIN}` : ''}/account`}
            className="inline-flex items-center gap-1 px-3 py-1.5 bg-white/20 hover:bg-white/30 text-white text-sm font-medium rounded transition-colors max-xl:min-h-[44px] max-xl:min-w-[44px]"
          >
            {t('trialBanner.upgradeNow')}
            <ArrowRight className="w-4 h-4 rtl:-scale-x-100" />
          </a>
          {/* The shared icon button carries the 44x44 target below xl and returns
              to the compact box from xl up. */}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={handleDismiss}
            aria-label={t('banner.dismiss')}
            className="h-auto w-auto p-1 text-white hover:bg-white/20 hover:text-white active:bg-white/30"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </Button>
        </div>
      </div>
    </div>
  )
}
