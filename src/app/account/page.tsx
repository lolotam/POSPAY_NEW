'use client'

import { useMoneyLocale } from '@/hooks/useMoneyLocale'
import { useState, useCallback, useEffect, useRef } from 'react'
import { useTranslations } from 'next-intl'
import { useRealtimeData } from '@/hooks'
import { useSession } from 'next-auth/react'
import Link from 'next/link'
import Image from 'next/image'
import {
  Building2,
  Plus,
  ArrowUpRight,
  CreditCard,
  Loader2,
  Zap,
  HardDrive,
  Database,
  MoreHorizontal,
  Settings,
  Trash2,
  Crown,
  AlertTriangle,
  X,
  Check,
  Users,
  Shield,
  Headphones,
  Globe,
  ChevronDown,
  TrendingUp,
  Star,
} from 'lucide-react'
import { Accordion, AccordionHeader, AccordionItem, AccordionPanel, AccordionTrigger } from '@ui-sdk/react/accordion'
import { Button } from '@ui-sdk/react/button'
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@ui-sdk/react/dialog'
import { Input } from '@ui-sdk/react/input'
import { Label } from '@ui-sdk/react/label'
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu'
import { Meter, MeterIndicator, MeterTrack } from '@ui-sdk/react/meter'
import { Badge, type BadgeTone } from '@/components/pospay/Badge'
import { Card } from '@/components/pospay/Card'
import { formatCurrencyWithSymbol } from '@/lib/utils/currency'
import { PLATFORM_BILLING_CURRENCY } from '@/lib/money/currencies'
import { toast } from '@/components/ui/toast'
import { BUSINESS_TYPES, getBusinessTypeLabel, getBusinessTypeEmoji } from '@/lib/constants/business-types'
import { PageSkeleton } from '@/components/ui/skeleton'
import { ActivityPanel, TeamTile } from './_components/OverviewSummary'

interface Company {
  id: string
  name: string
  slug: string
  businessType: string
  logoUrl: string | null
  status: string
  role: string
  isOwner: boolean
  createdAt: string
  setupCompletedAt: string | null
  subscription: {
    status: string
    trialEndsAt: string | null
    currentPeriodEnd: string | null
  } | null
  usage: {
    databaseBytes: number
    fileStorageBytes: number
    updatedAt: string | null
  } | null
  limits: {
    maxFileStorageBytes: number | null
  }
}

interface DashboardStats {
  totalSites: number
  activeSites: number
  freeSites: number
  totalDatabaseBytes: number
  totalFileStorageBytes: number
  credits: number
  currency: string
}

interface Plan {
  priceYearly: string
  currency: string
  fileStorageCapBytes: number
}

interface FAQ {
  id: string
  question: string
  answer: string
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i]
}

// getBusinessTypeLabel and getBusinessTypeEmoji imported from @/lib/constants/business-types

// Stat Card Component
function StatCard({
  icon: Icon,
  label,
  value,
  subValue,
}: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  value: string
  subValue?: string
}) {
  return (
    <Card className="min-w-0 p-3 sm:p-4">
      <span className="flex items-center gap-2 text-pp-xs font-medium text-pp-fg-soft">
        <Icon className="size-4 shrink-0 text-pp-accent-soft-fg" />
        {label}
      </span>
      <p className="mt-2 text-xl sm:text-pp-2xl font-semibold tracking-tight account-ledger-num wrap-anywhere">
        <bdi>{value}</bdi>
      </p>
      {subValue && <p className="mt-1 text-pp-xs text-pp-fg-muted">{subValue}</p>}
    </Card>
  )
}

// Storage Progress Bar Component
function StorageProgressBar({
  used,
  limit,
  label,
}: {
  used: number
  limit: number | null
  label: string
}) {
  const percentage = limit ? Math.min((used / limit) * 100, 100) : 0
  const isWarning = percentage >= 80
  const isCritical = percentage >= 95

  if (!limit) return null

  return (
    <Meter value={percentage} aria-label={label} getValueLabel={() => `${formatBytes(used)} / ${formatBytes(limit)}`} className="min-w-0">
      <MeterTrack className="h-1.5 overflow-hidden rounded-full bg-pp-surface-3">
        <MeterIndicator className={`h-full rounded-full ${isCritical ? 'bg-pp-danger' : isWarning ? 'bg-pp-warning' : 'bg-pp-success'}`} />
      </MeterTrack>
    </Meter>
  )
}


// Company ledger row
function CompanyRow({
  company,
  onDelete,
}: {
  company: Company
  onDelete: (company: Company) => void
}) {
  const t = useTranslations('account')
  const tSettings = useTranslations('settings')

  const [opening, setOpening] = useState(false)
  const statusTones: Record<string, BadgeTone> = {
    active: 'success',
    trial: 'success',
    past_due: 'danger',
    locked: 'danger',
    suspended: 'warning',
  }
  const nameId = `overview-site-name-${company.id}`
  const actionId = `overview-site-action-${company.id}`
  const menuItemClass = 'flex min-h-[44px] items-center gap-2 px-3 py-2 text-pp-sm xl:min-h-[36px]'

  // Display captions for the API codes. An unknown code keeps its raw value.
  const businessTypeLabels: Record<string, string> = {
    retail: tSettings('businessTypes.retail'),
    restaurant: tSettings('businessTypes.restaurant'),
    supermarket: tSettings('businessTypes.supermarket'),
    auto_service: tSettings('businessTypes.auto_service'),
    dealership: tSettings('businessTypes.dealership'),
    salon: tSettings('businessTypes.salon'),
  }
  const subscriptionStatusLabels: Record<string, string> = {
    active: t('common.subscriptionStatus.active'),
    trial: t('common.subscriptionStatus.trial'),
    past_due: t('common.subscriptionStatus.pastDue'),
    cancelled: t('common.subscriptionStatus.cancelled'),
    locked: t('common.subscriptionStatus.locked'),
    suspended: t('common.subscriptionStatus.suspended'),
  }

  // Open a new tab before requesting the transfer token to avoid popup blockers.
  const openCompany = async () => {
    if (opening) return
    setOpening(true)

    const baseDomain = process.env.NEXT_PUBLIC_BASE_DOMAIN
    const isDev = baseDomain === 'localhost'
    const protocol = isDev ? 'http' : 'https'
    const port = isDev ? ':3000' : ''
    const path = company.setupCompletedAt ? '/dashboard' : '/setup'
    const fallbackUrl = baseDomain
      ? `${protocol}://${company.slug}.${baseDomain}${port}${path}`
      : `/c/${company.slug}${path}`
    const newTab = window.open('about:blank', '_blank')

    try {
      const res = await fetch('/api/account-auth/transfer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantSlug: company.slug }),
      })

      if (res.ok) {
        const { transferToken } = await res.json()
        const transferUrl = baseDomain
          ? `${protocol}://${company.slug}.${baseDomain}${port}/login#transfer=${encodeURIComponent(transferToken)}`
          : `/c/${company.slug}/login#transfer=${encodeURIComponent(transferToken)}`

        if (newTab) {
          newTab.location.href = transferUrl
        } else {
          window.open(transferUrl, '_blank')
        }
      } else {
        // Fallback: direct link without transfer
        if (newTab) newTab.location.href = fallbackUrl
        else window.open(fallbackUrl, '_blank')
      }
    } catch {
      // Fallback: direct link without transfer
      if (newTab) newTab.location.href = fallbackUrl
      else window.open(fallbackUrl, '_blank')
    } finally {
      setOpening(false)
    }
  }

  return (
    <li className="account-ledger-row grid min-w-0 items-center gap-x-4 gap-y-3 last:rounded-b-pp-lg sm:grid-cols-2 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,.7fr)_minmax(0,1fr)_minmax(0,1.1fr)]">
      {/* Header */}
      <div className="flex min-w-0 items-center gap-3">
        <div className="account-icon-box overflow-hidden text-lg">
          {company.logoUrl ? (
            <Image src={company.logoUrl} alt={company.name} width={48} height={48} className="size-full object-cover" />
          ) : (
            getBusinessTypeEmoji(company.businessType)
          )}
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 id={nameId} className="font-semibold text-pp-fg wrap-anywhere"><bdi>{company.name}</bdi></h3>
            {company.isOwner && (
              <Crown className="size-3.5 shrink-0 text-pp-warning" role="img" aria-label={t('common.roles.owner')} />
            )}
          </div>
          <p className="text-pp-xs text-pp-fg-muted wrap-anywhere"><bdi dir="ltr">{company.slug}</bdi></p>
        </div>
      </div>

      {/* Badges */}
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge tone="neutral" className="h-auto min-h-[22px] py-1 whitespace-normal">
          {businessTypeLabels[company.businessType] ?? getBusinessTypeLabel(company.businessType)}
        </Badge>
        {company.subscription && (
          <Badge tone={statusTones[company.subscription.status] ?? 'neutral'} dot className="h-auto min-h-[22px] py-1 whitespace-normal wrap-anywhere">
            {subscriptionStatusLabels[company.subscription.status] ?? company.subscription.status}
          </Badge>
        )}
      </div>

      {/* Storage Usage */}
      <div className="min-w-0 space-y-1.5 text-pp-xs">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-pp-fg-muted">{t('common.database')}</span>
          <bdi className="account-ledger-num">{formatBytes(company.usage?.databaseBytes || 0)}</bdi>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="text-pp-fg-muted">{t('overview.fileStorage')}</span>
          <bdi className="account-ledger-num">
            {formatBytes(company.usage?.fileStorageBytes || 0)}
            {!!company.limits.maxFileStorageBytes && (
              <span className="text-pp-fg-muted"> / {formatBytes(company.limits.maxFileStorageBytes)}</span>
            )}
          </bdi>
        </div>
        <StorageProgressBar
          used={company.usage?.fileStorageBytes || 0}
          limit={company.limits.maxFileStorageBytes}
          label={t('overview.fileStorage')}
        />
      </div>

      {/* Action Button - Opens in new tab on tenant subdomain with transfer token */}
      <div className="flex min-w-0 items-center gap-1">
        <Button
          type="button"
          data-variant={company.setupCompletedAt ? 'secondary' : 'primary'}
          aria-labelledby={`${actionId} ${nameId}`}
          pendingAnnouncement=""
          disabled={opening || (company.status !== 'active' && company.status !== 'locked')}
          onClick={openCompany}
          className="h-auto min-h-[44px] min-w-0 flex-1 whitespace-normal text-pp-sm xl:min-h-[36px]"
        >
          {opening ? (
            <>
              <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden="true" />
              <span id={actionId}>{t('overview.opening')}</span>
            </>
          ) : (
            <>
              <span id={actionId}>{company.setupCompletedAt ? t('overview.openDashboard') : t('overview.completeSetup')}</span>
              <ArrowUpRight className="size-4 shrink-0 rtl:-scale-x-100" aria-hidden="true" />
            </>
          )}
        </Button>
        <Menu>
          <MenuTrigger
            id={`overview-site-menu-${company.id}`}
            render={<Button type="button" />}
            aria-label={`${t('team.moreOptions')}: ${company.name}`}
            data-variant="ghost"
            className="h-auto w-auto min-h-[44px] min-w-[44px] shrink-0 p-2 xl:min-h-[36px] xl:min-w-[36px]"
          >
            <MoreHorizontal className="size-5" aria-hidden="true" />
          </MenuTrigger>
          <MenuContent align="end" className="w-52 max-w-[calc(100vw-2rem)] rounded-pp-md border border-pp-border bg-pp-surface p-1 shadow-pp-md">
            <MenuItem render={<Link href={`/account/subscription/${company.id}`} />} className={menuItemClass}>
              <Settings className="size-4 shrink-0" aria-hidden="true" />
              {t('overview.managePlan')}
            </MenuItem>
            <MenuItem render={<Link href={`/account/usage/${company.id}`} />} className={menuItemClass}>
              <Database className="size-4 shrink-0" aria-hidden="true" />
              {t('overview.viewUsage')}
            </MenuItem>
            {company.isOwner && (
              <MenuItem onSelect={() => onDelete(company)} className={`${menuItemClass} text-pp-danger data-[highlighted]:bg-pp-danger-soft`}>
                <Trash2 className="size-4 shrink-0" aria-hidden="true" />
                {t('common.deleteSite.title')}
              </MenuItem>
            )}
          </MenuContent>
        </Menu>
      </div>
      {/* Locked Warning */}
      {(company.subscription?.status === 'locked' || company.status === 'locked') && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-pp-md bg-pp-danger-soft px-3 py-1 text-pp-sm text-pp-danger sm:col-span-full">
          <span className="flex items-center gap-2 font-medium">
            <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
            {t('overview.accessLocked')}
          </span>
          <Link
            href={`/account/subscription/${company.id}`}
            aria-labelledby={`overview-site-settle-${company.id} ${nameId}`}
            className="inline-flex min-h-[44px] items-center font-medium underline underline-offset-2 xl:min-h-[36px]"
          >
            <span id={`overview-site-settle-${company.id}`}>{t('overview.settlePayment')}</span>
          </Link>
        </div>
      )}
    </li>
  )
}

// Plan Card Component — there is one yearly plan only
function PlanCard({ plan }: { plan: Plan }) {
  const moneyLocale = useMoneyLocale()
  const t = useTranslations('account')

  return (
    <Card className="grid min-w-0 gap-4 p-4 sm:p-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="min-w-0">
        <Badge tone="warning"><Star className="size-3" aria-hidden="true" />{t('common.standardPlan')}</Badge>
        <h3 className="mt-2 text-pp-lg font-semibold">{t('common.standard')}</h3>
        <p className="text-pp-sm text-pp-fg-muted">{t('overview.everythingYouNeed')}</p>
        <p className="mt-3 flex flex-wrap items-baseline gap-x-2">
          <bdi className="text-pp-2xl font-semibold account-ledger-num wrap-anywhere">
            {formatCurrencyWithSymbol(Number(plan.priceYearly), plan.currency, moneyLocale)}
          </bdi>
          <span className="text-pp-sm text-pp-fg-muted">{t('common.perYear')}</span>
        </p>
      </div>

      <div className="min-w-0 md:border-s md:border-pp-border md:ps-5">
        <ul className="mb-4 space-y-2 text-pp-sm text-pp-fg-soft">
          {/* Storage Limit */}
          <li className="flex items-center gap-2">
            <HardDrive className="size-4 shrink-0 text-pp-info" aria-hidden="true" />
            {t('overview.fileStorageCapacity', { size: formatBytes(plan.fileStorageCapBytes) })}
          </li>
          <li className="flex items-center gap-2">
            <Users className="size-4 shrink-0 text-pp-success" aria-hidden="true" />
            {t('overview.unlimitedUsersSales')}
          </li>
          <li className="flex items-center gap-2">
            <Check className="size-4 shrink-0 text-pp-success" aria-hidden="true" />
            {t('overview.allFeaturesIncluded')}
          </li>
        </ul>
        <Button
          data-variant="secondary"
          className="h-auto min-h-[44px] whitespace-normal xl:min-h-[36px]"
          render={<Link href="/account/billing" />}
        >
          {t('overview.viewSubscription')}
        </Button>
      </div>
    </Card>
  )
}

// FAQ Item Component
function FAQItem({ faq }: { faq: FAQ }) {
  return (
    <AccordionItem value={faq.id}>
      <AccordionHeader render={<h3 />}>
        <AccordionTrigger
          className="group flex w-full min-h-[44px] items-center justify-between gap-3 px-4 py-3 text-start font-medium text-pp-fg sm:px-5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-pp-ring"
        >
          {faq.question}
          <ChevronDown className="size-4 shrink-0 text-pp-fg-muted group-data-[open]:rotate-180" aria-hidden="true" />
        </AccordionTrigger>
      </AccordionHeader>
      <AccordionPanel className="px-4 pb-4 sm:px-5">
        <p className="text-pp-sm leading-relaxed text-pp-fg-soft">{faq.answer}</p>
      </AccordionPanel>
    </AccordionItem>
  )
}

export default function AccountDashboard() {
  const moneyLocale = useMoneyLocale()
  const t = useTranslations('account')
  const tUi = useTranslations('ui')
  const tCommon = useTranslations('common')
  const tSettings = useTranslations('settings')
  const { data: session } = useSession()
  const [companies, setCompanies] = useState<Company[]>([])
  const [plan, setPlan] = useState<Plan | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [stats, setStats] = useState<DashboardStats>({
    totalSites: 0,
    activeSites: 0,
    freeSites: 0,
    totalDatabaseBytes: 0,
    totalFileStorageBytes: 0,
    credits: 0,
    currency: PLATFORM_BILLING_CURRENCY,
  })

  // The FAQ copy lives in messages/{en,ar}/account.json. It tells the tenant that a locked
  // company keeps its data, and it never promises a plan change.
  const faqs: FAQ[] = [
    {
      id: 'plan-cost',
      question: t('overview.faq.planCost.question'),
      answer: t('overview.faq.planCost.answer'),
    },
    {
      id: 'subscription-ends',
      question: t('overview.faq.subscriptionEnds.question'),
      answer: t('overview.faq.subscriptionEnds.answer'),
    },
    {
      id: 'company-locked',
      question: t('overview.faq.companyLocked.question'),
      answer: t('overview.faq.companyLocked.answer'),
    },
    {
      id: 'all-features',
      question: t('overview.faq.allFeatures.question'),
      answer: t('overview.faq.allFeatures.answer'),
    },
  ]

  const businessTypeLabels: Record<string, string> = {
    retail: tSettings('businessTypes.retail'),
    restaurant: tSettings('businessTypes.restaurant'),
    supermarket: tSettings('businessTypes.supermarket'),
    auto_service: tSettings('businessTypes.auto_service'),
    dealership: tSettings('businessTypes.dealership'),
    salon: tSettings('businessTypes.salon'),
  }
  const businessTypeDescriptions: Record<string, string> = {
    retail: t('common.businessTypeDescriptions.retail'),
    restaurant: t('common.businessTypeDescriptions.restaurant'),
    supermarket: t('common.businessTypeDescriptions.supermarket'),
    auto_service: t('common.businessTypeDescriptions.auto_service'),
    dealership: t('common.businessTypeDescriptions.dealership'),
    salon: t('common.businessTypeDescriptions.salon'),
  }

  const firstName = session?.user?.name?.split(' ')[0]

  // Delete modal state
  const [deleteModal, setDeleteModal] = useState<{ open: boolean; company: Company | null }>({
    open: false,
    company: null,
  })
  const [deletePassword, setDeletePassword] = useState('')
  const [deleting, setDeleting] = useState(false)
  const deleteSelection = useRef<Company | null>(null)
  const deleteFocusTargetId = useRef('')
  const deleteInFlight = useRef(false)

  const fetchData = useCallback(async () => {
    setError(null)
    try {
      const [companiesRes, walletRes, planRes] = await Promise.all([
        fetch('/api/account/companies'),
        fetch('/api/account/wallet'),
        fetch('/api/plan'),
      ])

      if (companiesRes.ok) {
        const companiesData: Company[] = await companiesRes.json()
        const selectedCompany = deleteSelection.current
        if (selectedCompany && !companiesData.some((company) => company.id === selectedCompany.id && company.isOwner)) {
          deleteSelection.current = null
          deleteFocusTargetId.current = 'account-main'
          setDeleteModal({ open: false, company: null })
          setDeletePassword('')
        }
        setCompanies(companiesData)

        const active = companiesData.filter((c: Company) => c.subscription?.status === 'active').length
        const free = companiesData.filter((c: Company) => c.subscription?.status === 'trial').length

        // Use cached tenantUsage initially
        const cachedDb = companiesData.reduce((sum: number, c: Company) => sum + (c.usage?.databaseBytes || 0), 0)
        const cachedFiles = companiesData.reduce(
          (sum: number, c: Company) => sum + (c.usage?.fileStorageBytes || 0),
          0
        )

        setStats((prev) => ({
          ...prev,
          totalSites: companiesData.length,
          activeSites: active,
          freeSites: free,
          totalDatabaseBytes: cachedDb,
          totalFileStorageBytes: cachedFiles,
        }))

        // Fetch real-time breakdown for each company to get accurate totals
        const breakdownPromises = companiesData.map((c: Company) =>
          fetch(`/api/account/usage/${c.id}/breakdown`)
            .then(r => r.ok ? r.json() : null)
            .catch(() => null)
        )
        const breakdowns = await Promise.all(breakdownPromises)

        let realTimeDb = 0
        let realTimeFiles = 0
        let hasBreakdown = false
        const updatedCompanies = companiesData.map((c: Company, i: number) => {
          const bd = breakdowns[i]
          if (bd) {
            hasBreakdown = true
            const dbBytes = bd.database?.totalBytes || 0
            const fileBytes = bd.files?.totalBytes || 0
            realTimeDb += dbBytes
            realTimeFiles += fileBytes
            return {
              ...c,
              usage: {
                databaseBytes: dbBytes,
                fileStorageBytes: fileBytes,
                updatedAt: c.usage?.updatedAt || null,
              },
            }
          }
          realTimeDb += c.usage?.databaseBytes || 0
          realTimeFiles += c.usage?.fileStorageBytes || 0
          return c
        })

        if (hasBreakdown) {
          setCompanies(updatedCompanies)
          setStats((prev) => ({
            ...prev,
            totalDatabaseBytes: realTimeDb,
            totalFileStorageBytes: realTimeFiles,
          }))
        }
      } else {
        const errorData = await companiesRes.json().catch(() => ({}))
        setError(errorData.error || t('overview.loadFailed'))
      }

      if (walletRes.ok) {
        const walletData = await walletRes.json()
        setStats((prev) => ({
          ...prev,
          credits: walletData.balance || 0,
          currency: walletData.currency || PLATFORM_BILLING_CURRENCY,
        }))
      }

      if (planRes.ok) {
        const planData = await planRes.json()
        setPlan(planData)
      }
    } catch (err) {
      console.error('Failed to fetch data:', err)
      setError(t('overview.loadFailedGeneric'))
    } finally {
      setLoading(false)
    }
  }, [t])

  // Real-time updates via WebSocket
  useRealtimeData(fetchData, { entityType: ['account-site', 'account-wallet'] })

  useEffect(() => {
    // A realtime update can remove the last site before the dialog closes.
    if (!deleteModal.open && (loading || error || companies.length === 0) && deleteFocusTargetId.current === 'account-main') {
      document.getElementById('account-main')?.focus()
      deleteFocusTargetId.current = ''
    }
  }, [deleteModal.open, loading, error, companies.length])

  const closeDeleteModal = () => {
    deleteSelection.current = null
    // Keep the focused control mounted until the dialog returns focus.
    setDeleteModal((modal) => ({ ...modal, open: false }))
    setDeletePassword('')
  }

  const handleDelete = async () => {
    const selectedCompany = deleteSelection.current
    if (!deleteModal.open || !selectedCompany || !deletePassword || deleteInFlight.current) return

    deleteInFlight.current = true
    setDeleting(true)

    try {
      const res = await fetch('/api/account/companies', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenantId: selectedCompany.id,
          password: deletePassword,
        }),
      })

      let data: { error?: string; code?: string } = {}
      const contentType = res.headers.get('content-type')
      if (contentType?.includes('application/json')) {
        try {
          data = await res.json()
        } catch {
          // ignore parse error, use generic message
        }
      }

      if (res.ok) {
        toast.success(t('common.toast.siteDeleted'))
        if (deleteSelection.current === selectedCompany) {
          deleteFocusTargetId.current = 'account-main'
          closeDeleteModal()
        }

        fetchData()
      } else {
        const message = data.error || t('common.toast.deleteSiteFailed')
        toast.error(message)
      }
    } catch (err) {
      console.error('Failed to delete:', err)
      toast.error(t('common.toast.networkError'))
    } finally {
      deleteInFlight.current = false
      setDeleting(false)
    }
  }

  if (loading) {
    return <PageSkeleton layout="dashboard" />
  }

  if (error) {
    return (
      <div className="max-w-md mx-auto py-12 text-center">
        <div className="account-icon-box mx-auto mb-4 bg-pp-danger-soft text-pp-danger">
          <AlertTriangle className="size-5" aria-hidden="true" />
        </div>
        <h2 className="mb-2 text-pp-lg font-semibold">{tUi('errorBoundary.title')}</h2>
        <p className="mb-6 text-pp-fg-muted wrap-anywhere" role="alert">{error}</p>
        <Button
          data-variant="primary"
          onClick={() => {
            setLoading(true)
            fetchData()
          }}
          className="h-auto min-h-[44px] xl:min-h-[36px]"
        >
          {tUi('errorBoundary.tryAgain')}
        </Button>
      </div>
    )
  }

  // Welcome screen for new users
  if (companies.length === 0) {
    return (
      <div className="mx-auto max-w-5xl space-y-5">
        {/* Hero */}
        <header className="flex flex-col gap-4 border-b border-pp-border pb-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <h1 className="text-pp-3xl font-semibold tracking-tight wrap-anywhere">
              {firstName ? t('overview.welcomeNew', { name: firstName }) : t('overview.welcomeNewNoName')}
            </h1>
            <p className="mt-1 text-pp-sm text-pp-fg-muted">{t('overview.getStarted')}</p>
          </div>
          <Button data-variant="primary" className="h-auto min-h-[44px] sm:shrink-0 xl:min-h-[36px]" render={<Link href="/account/companies/new" />}>
            <Plus className="size-4" aria-hidden="true" />
            {t('overview.newCompany')}
          </Button>
        </header>

        {/* Business Type Selection */}
        <Card className="p-4 sm:p-5">
          <h2 className="mb-4 text-pp-lg font-semibold">
            {t('overview.whatBusinessType')}
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {BUSINESS_TYPES.map((type) => (
              <Link
                key={type.value}
                href={`/account/companies/new?type=${type.value}`}
                className="account-card-link min-w-0 rounded-pp-md border border-pp-border p-4 hover:border-pp-border-strong hover:bg-pp-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pp-ring"
              >
                <div className="account-icon-box mb-2 text-lg" aria-hidden="true">{type.emoji}</div>
                <p className="font-semibold text-pp-fg">
                  {businessTypeLabels[type.value] ?? type.label}
                </p>
                <p className="mt-1 text-pp-sm text-pp-fg-muted">
                  {businessTypeDescriptions[type.value] ?? type.description}
                </p>
              </Link>
            ))}
          </div>
        </Card>

        {/* Free Plan Banner */}
        <div className="flex items-start gap-3 rounded-pp-lg border border-pp-border bg-pp-accent-soft p-4 sm:p-5">
          <Zap className="mt-0.5 size-5 shrink-0 text-pp-accent-soft-fg" aria-hidden="true" />
          <div className="min-w-0">
            <h2 className="font-semibold">{t('overview.firstMonthFree')}</h2>
            <p className="mt-1 text-pp-sm text-pp-fg-soft">{t('overview.firstMonthFreeDescription')}</p>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="min-w-0 space-y-6 sm:space-y-8">
      {/* Hero Section */}
      <header className="flex flex-col gap-4 border-b border-pp-border pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-pp-3xl font-semibold tracking-tight wrap-anywhere">
            {firstName ? t('overview.welcomeBack', { name: firstName }) : t('overview.welcomeBackNoName')}
          </h1>
          <p className="mt-1 text-pp-sm text-pp-fg-muted">{t('overview.manageBusinesses')}</p>
        </div>
        <Button
          id="overview-create-site"
          data-variant="primary"
          render={<Link href="/account/companies/new" />}
          className="h-auto min-h-[44px] sm:shrink-0 xl:min-h-[36px]"
        >
          <Plus className="size-4" aria-hidden="true" />
          {t('overview.newCompany')}
        </Button>
      </header>

      {/* Leading tiles: the sites, the wallet and the team. The wallet reads
          as the hero card; the team tile reads its own endpoint and fails
          quietly to a safe link. */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3 lg:grid-cols-3">
        <StatCard
          icon={Building2}
          label={t('overview.totalSites')}
          value={stats.totalSites.toString()}
          subValue={`${t('overview.activeSites', { count: stats.activeSites, countText: String(stats.activeSites) })}${t('overview.listSeparator')}${t('overview.freeSites', { count: stats.freeSites, countText: String(stats.freeSites) })}`}
        />
        <Card className="account-hero-card min-w-0 p-3 sm:p-4">
          <span className="flex items-center gap-2 text-pp-xs font-medium account-hero-label">
            <CreditCard className="size-4 shrink-0" aria-hidden="true" />
            {t('overview.walletBalance')}
          </span>
          <p className="mt-2 text-xl sm:text-pp-2xl font-semibold tracking-tight account-ledger-num wrap-anywhere">
            <bdi>{formatCurrencyWithSymbol(stats.credits, stats.currency, moneyLocale)}</bdi>
          </p>
          <p className="mt-1 text-pp-xs account-hero-muted">{t('overview.viewInvoicesPayments')}</p>
        </Card>
        <TeamTile />
      </div>

      {/* The two storage metrics stay visible as the secondary information. */}
      <div className="grid grid-cols-2 gap-2 sm:gap-3">
        <StatCard
          icon={Database}
          label={t('overview.databaseUsage')}
          value={formatBytes(stats.totalDatabaseBytes)}
        />
        <StatCard
          icon={HardDrive}
          label={t('overview.fileStorage')}
          value={formatBytes(stats.totalFileStorageBytes)}
        />
      </div>

      {/* The sites and the recent activity sit side by side on the wide
          screens and stack on the narrow ones. */}
      <div className="grid items-start gap-3 sm:gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <section aria-labelledby="overview-sites-heading" className="min-w-0">
          <Card className="p-0">
          <div className="account-card-header flex-wrap">
            <h2 id="overview-sites-heading" className="text-pp-lg font-semibold">{t('overview.yourCompanies')}</h2>
            <Button
              data-variant="ghost"
              render={<Link href="/account/companies/new" />}
              className="h-auto min-h-[44px] xl:min-h-[36px]"
            >
              <Plus className="size-4" aria-hidden="true" />
              {t('overview.addNew')}
            </Button>
          </div>
          <ul aria-labelledby="overview-sites-heading" className="account-ledger-list" role="list">
            {companies.map((company) => (
              <CompanyRow
                key={company.id}
                company={company}
                onDelete={(site) => {
                  if (deleteInFlight.current) return
                  deleteSelection.current = site
                  deleteFocusTargetId.current = `overview-site-menu-${site.id}`
                  setDeleteModal({ open: true, company: site })
                }}
              />
            ))}
          </ul>
        </Card>
        </section>

        <div className="min-w-0">
          <ActivityPanel />
        </div>
      </div>

      {/* Plan Section */}
      {plan && (
        <section aria-labelledby="overview-plan-heading" className="min-w-0 space-y-3">
          <div>
            <h2 id="overview-plan-heading" className="text-pp-lg font-semibold">
              {t('overview.onePlanTitle')}
            </h2>
            <p className="text-pp-sm text-pp-fg-muted">
              {t('overview.onePlanDescription')}
            </p>
          </div>

          <PlanCard plan={plan} />

          {/* Trust Badges */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-pp-xs text-pp-fg-muted">
            <div className="flex items-center gap-2">
              <Shield className="size-4 shrink-0" />
              <span>{t('overview.securePayments')}</span>
            </div>
            <div className="flex items-center gap-2">
              <Headphones className="size-4 shrink-0" />
              <span>{t('overview.support24x7')}</span>
            </div>
            <div className="flex items-center gap-2">
              <Globe className="size-4 shrink-0" />
              <span>{t('overview.uptime')}</span>
            </div>
            <div className="flex items-center gap-2">
              <TrendingUp className="size-4 shrink-0" />
              <span>{t('overview.freePlan')}</span>
            </div>
          </div>
        </section>
      )}

      {/* Quick Actions */}
      <div className="grid gap-3 sm:grid-cols-2">
        <Link
          href="/account/billing"
          className="account-card-link flex min-w-0 items-center gap-3 rounded-pp-lg border border-pp-border bg-pp-surface p-4 hover:bg-pp-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pp-ring"
        >
          <div className="account-icon-box">
            <CreditCard className="size-5" />
          </div>
          <div>
            <p className="font-semibold text-pp-fg">{t('overview.billingHistory')}</p>
            <p className="text-pp-sm text-pp-fg-muted">{t('overview.viewInvoicesPayments')}</p>
          </div>
        </Link>

        <Link
          href="/account/support"
          className="account-card-link flex min-w-0 items-center gap-3 rounded-pp-lg border border-pp-border bg-pp-surface p-4 hover:bg-pp-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pp-ring"
        >
          <div className="account-icon-box">
            <Headphones className="size-5" />
          </div>
          <div>
            <p className="font-semibold text-pp-fg">{t('overview.getSupport')}</p>
            <p className="text-pp-sm text-pp-fg-muted">{t('overview.contactTeam')}</p>
          </div>
        </Link>
      </div>

      {/* FAQ Section */}
      <Card className="p-0">
        <h2 className="account-card-header text-pp-lg font-semibold">{t('overview.faqTitle')}</h2>
        <Accordion className="account-overview-faq w-full max-w-none overflow-clip rounded-b-pp-lg">
          {faqs.map((faq) => <FAQItem key={faq.id} faq={faq} />)}
        </Accordion>
      </Card>

      {/* Delete Confirmation Modal */}
      <Dialog
        open={deleteModal.open}
        onOpenChange={(open, details) => {
          if (open) return
          if (deleteInFlight.current || details.reason === 'outside-press') {
            details.cancel()
            return
          }
          closeDeleteModal()
        }}
        onOpenChangeComplete={(open) => {
          if (open) return
          if (deleteFocusTargetId.current === 'account-main') {
            document.getElementById('account-main')?.focus()
            deleteFocusTargetId.current = ''
          }
          setDeleteModal((modal) => modal.open || !modal.company ? modal : { open: false, company: null })
        }}
      >
        <DialogBackdrop className="bg-[color:var(--pp-overlay)]" />
        <DialogContent
          initialFocus="#overview-delete-password"
          finalFocus={() => (
            document.getElementById(deleteFocusTargetId.current || 'account-main') ??
            document.getElementById('overview-create-site')
          )}
          className="w-[calc(100%-2rem)] max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-pp-xl border border-pp-border bg-pp-surface p-4 text-pp-fg shadow-pp-lg sm:p-6"
        >
          {deleteModal.company && (
            <>
              <div className="mb-5 flex items-start gap-3">
                <div className="account-icon-box bg-pp-danger-soft text-pp-danger">
                  <AlertTriangle className="size-5" aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1">
                  <DialogTitle className="text-pp-lg font-semibold">{t('common.deleteSite.title')}</DialogTitle>
                  <DialogDescription className="text-pp-sm text-pp-fg-muted">{t('common.deleteSite.cannotUndo')}</DialogDescription>
                </div>
                <DialogClose
                  render={<Button type="button" />}
                  aria-label={tCommon('close')}
                  data-variant="ghost"
                  disabled={deleting}
                  className="h-auto w-auto min-h-[44px] min-w-[44px] shrink-0 p-2 xl:min-h-[36px] xl:min-w-[36px]"
                >
                  <X className="size-5" aria-hidden="true" />
                </DialogClose>
              </div>

              {deleteModal.company?.subscription && ['trial', 'active', 'past_due'].includes(deleteModal.company.subscription.status) && (
                <div className="mb-4 rounded-pp-md bg-pp-info-soft p-3">
                  <p className="text-pp-sm text-pp-info">
                    {t('common.deleteSite.remainingTime', {
                      plan: deleteModal.company.subscription.status === 'trial'
                        ? t('common.deleteSite.planFree')
                        : t('common.deleteSite.planPaid'),
                    })}
                  </p>
                </div>
              )}

              <div className="mb-4 rounded-pp-md bg-pp-danger-soft p-3">
                <p className="text-pp-sm text-pp-danger wrap-anywhere">
                  <strong>{t('common.deleteSite.warningTitle')}</strong>{' '}
                  {t('common.deleteSite.warningBody', { name: deleteModal.company.name })}
                </p>
              </div>

              <div className="mb-5">
                <Label htmlFor="overview-delete-password" className="mb-2 block text-pp-sm font-medium">
                  {t('common.deleteSite.passwordLabel')}
                </Label>
                <Input
                  id="overview-delete-password"
                  type="password"
                  value={deletePassword}
                  onValueChange={setDeletePassword}
                  placeholder={t('common.deleteSite.passwordPlaceholder')}
                  className="account-input"
                />
              </div>

              <div className="flex flex-wrap gap-3">
                <DialogClose
                  render={<Button type="button" />}
                  data-variant="secondary"
                  disabled={deleting}
                  className="h-auto min-h-[44px] flex-1 xl:min-h-[36px]"
                >
                  {tCommon('cancel')}
                </DialogClose>
                <Button
                  type="button"
                  data-variant="danger"
                  pendingAnnouncement=""
                  onClick={handleDelete}
                  disabled={!deletePassword || deleting}
                  focusableWhenDisabled={deleting || !deleteModal.open}
                  className="h-auto min-h-[44px] flex-1 xl:min-h-[36px]"
                >
                  {deleting ? (
                    <>
                      <Loader2 className="w-5 h-5 animate-spin" />
                      {t('common.deleteSite.deleting')}
                    </>
                  ) : (
                    t('common.deleteSite.title')
                  )}
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
