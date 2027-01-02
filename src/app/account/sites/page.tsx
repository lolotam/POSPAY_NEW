'use client'

import { useState, useCallback, useRef } from 'react'
import { useTranslations } from 'next-intl'
import { useRealtimeData } from '@/hooks'
// useSession removed — company switching now uses transfer tokens
import Link from 'next/link'
import {
  Building2,
  Plus,
  Search,
  MoreHorizontal,
  ExternalLink,
  Settings,
  Trash2,
  ArrowUpRight,
  Loader2,
  Crown,
  AlertTriangle,
  X,
} from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Dialog, DialogBackdrop, DialogContent, DialogTitle, DialogDescription, DialogClose } from '@ui-sdk/react/dialog'
import { Input } from '@ui-sdk/react/input'
import { Label } from '@ui-sdk/react/label'
import { Menu, MenuTrigger, MenuContent, MenuItem } from '@ui-sdk/react/menu'
import { Badge, type BadgeTone } from '@/components/pospay/Badge'
import { Card } from '@/components/pospay/Card'
import { toast } from '@/components/ui/toast'
import { getBusinessTypeLabel, getBusinessTypeIcon } from '@/lib/constants/business-types'
import { filterSites, type SiteFilter } from '@/lib/account/site-filter'
import { accountCompanyHref } from '@/lib/navigation/account-company-href'
import { DEFAULT_BASE_DOMAIN } from '@/lib/navigation/product-theme'

interface Site {
  id: string
  name: string
  slug: string
  businessType: string
  logoUrl: string | null
  status: string
  planExpiresAt?: string | null
  role: string
  isOwner: boolean
  createdAt: string
  subscription: {
    status: string
    trialEndsAt: string | null
    currentPeriodEnd: string | null
  } | null
}

function getSubscriptionStatusTone(status: string): BadgeTone {
  switch (status) {
    case 'active':
    case 'trial':
      return 'success'
    case 'past_due':
      return 'warning'
    case 'locked':
    case 'expired':
      return 'danger'
    default:
      return 'neutral'
  }
}

const FILTERS = ['all', 'active', 'free', 'owned'] as const

// With no configured base domain, accountCompanyHref keeps the current origin, which serves the
// local hosts only. The canonical production domain still serves companies on HTTPS subdomains.
// The dot boundary keeps a look-alike host such as `xpospay.systems` off the default.
function siteLoginHref(slug: string, location: Pick<Location, 'hostname' | 'port'>): string {
  const onDefaultDomain = location.hostname === DEFAULT_BASE_DOMAIN
    || location.hostname.endsWith(`.${DEFAULT_BASE_DOMAIN}`)
  if (!process.env.NEXT_PUBLIC_BASE_DOMAIN && onDefaultDomain) {
    return `https://${encodeURIComponent(slug)}.${DEFAULT_BASE_DOMAIN}/login`
  }
  return accountCompanyHref(slug, '/login', location)
}

export default function SitesPage() {
  const t = useTranslations('account')
  const tCommon = useTranslations('common')
  const tSettings = useTranslations('settings')

  // Display captions for the API codes. An unknown code keeps its raw value.
  const businessTypeLabels: Record<string, string> = {
    retail: tSettings('businessTypes.retail'),
    restaurant: tSettings('businessTypes.restaurant'),
    supermarket: tSettings('businessTypes.supermarket'),
    auto_service: tSettings('businessTypes.auto_service'),
    dealership: tSettings('businessTypes.dealership'),
    salon: tSettings('businessTypes.salon'),
  }
  const roleLabels: Record<string, string> = {
    owner: t('common.roles.owner'),
    admin: t('common.roles.admin'),
    manager: t('common.roles.manager'),
    cashier: t('common.roles.cashier'),
    technician: t('common.roles.technician'),
    viewer: t('common.roles.viewer'),
    staff: t('common.roles.staff'),
    member: t('common.roles.member'),
  }
  const filterLabels: Record<string, string> = {
    all: t('sites.filters.all'),
    active: t('sites.filters.active'),
    free: t('sites.filters.free'),
    owned: t('sites.filters.owned'),
  }

  const [sites, setSites] = useState<Site[]>([])
  const [loading, setLoading] = useState(true)
  const [switching, setSwitching] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<SiteFilter>('all')
  const [deleteModal, setDeleteModal] = useState<{ open: boolean; site: Site | null }>({ open: false, site: null })
  const [deletePassword, setDeletePassword] = useState('')
  const [deleting, setDeleting] = useState(false)
  const deleteTriggerId = useRef('')

  const fetchSites = useCallback(async () => {
    try {
      const res = await fetch('/api/account/companies')
      if (res.ok) {
        const data = await res.json()
        setSites(data)
      }
    } catch (error) {
      console.error('Failed to fetch sites:', error)
    } finally {
      setLoading(false)
    }
  }, [])

  // Real-time updates via WebSocket
  useRealtimeData(fetchSites, { entityType: 'account-site' })

  const handleOpen = async (siteId: string) => {
    setSwitching(siteId)
    try {
      // Get transfer token from account auth
      const res = await fetch('/api/account-auth/transfer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tenantId: siteId }),
      })

      if (!res.ok) {
        throw new Error('Failed to generate transfer token')
      }

      const { transferToken, slug } = await res.json()

      // Navigate to company subdomain with transfer token
      const loginUrl = siteLoginHref(slug, window.location)
      window.location.href = `${loginUrl}#transfer=${encodeURIComponent(transferToken)}`
    } catch (error) {
      console.error('Failed to switch:', error)
      setSwitching(null)
    }
  }

  const closeDeleteModal = () => {
    setDeleteModal({ open: false, site: null })
    setDeletePassword('')
  }

  const handleDeleteSite = async () => {
    if (!deleteModal.site || !deletePassword) return

    setDeleting(true)

    try {
      const res = await fetch('/api/account/companies', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tenantId: deleteModal.site.id,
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
        closeDeleteModal()
        fetchSites()
      } else {
        const message = data.error || t('common.toast.deleteSiteFailed')
        toast.error(message)
      }
    } catch (error) {
      console.error('Failed to delete site:', error)
      toast.error(t('common.toast.networkError'))
    } finally {
      setDeleting(false)
    }
  }

  const filteredSites = filterSites(sites, filter, search, new Date())

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="w-8 h-8 animate-spin text-pp-fg-muted" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-pp-2xl font-semibold tracking-tight text-pp-fg">{t('sites.title')}</h1>
          <p className="text-pp-sm text-pp-fg-muted mt-1">{t('sites.subtitle')}</p>
        </div>
        <Button
          data-variant="primary"
          className="h-auto min-h-[44px] xl:min-h-[36px] px-4 no-underline"
          render={(props) => <Link {...props} type={undefined} href="/account/sites/new" />}
        >
          <Plus className="w-4 h-4" />
          {t('sites.newSite')}
        </Button>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-pp-fg-muted" />
          <Input
            id="sites-search"
            type="text"
            aria-label={t('sites.searchPlaceholder')}
            placeholder={t('sites.searchPlaceholder')}
            value={search}
            onValueChange={setSearch}
            className="account-input ps-10"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <Button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              aria-pressed={filter === f}
              data-variant={filter === f ? 'primary' : 'secondary'}
              className="h-auto min-h-[44px] min-w-[44px] xl:min-h-[34px] xl:min-w-0 px-3.5 capitalize"
            >
              {filterLabels[f]}
            </Button>
          ))}
        </div>
      </div>

      {/* Sites Grid */}
      {filteredSites.length === 0 ? (
        <Card className="p-10 text-center">
          <div className="w-14 h-14 bg-pp-surface-2 rounded-pp-lg flex items-center justify-center mx-auto mb-3 text-pp-fg-muted">
            <Building2 className="w-7 h-7" />
          </div>
          <h3 className="text-pp-lg font-semibold text-pp-fg mb-1">
            {sites.length === 0 ? t('sites.emptyTitle') : t('sites.emptySearchTitle')}
          </h3>
          <p className="text-pp-sm text-pp-fg-muted mb-5 max-w-sm mx-auto">
            {sites.length === 0
              ? t('sites.emptyDescription')
              : t('sites.emptySearchDescription')}
          </p>
          {sites.length === 0 && (
            <Button
              data-variant="primary"
              className="h-auto min-h-[44px] xl:min-h-[36px] px-4 no-underline"
              render={(props) => <Link {...props} type={undefined} href="/account/sites/new" />}
            >
              <Plus className="w-4 h-4" />
              {t('sites.createSite')}
            </Button>
          )}
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filteredSites.map((site) => {
            const BusinessIcon = getBusinessTypeIcon(site.businessType) || Building2
            const statusTone = site.subscription ? getSubscriptionStatusTone(site.subscription.status) : 'neutral'
            const triggerId = `site-menu-${site.id}`

            return (
              <Card
                key={site.id}
                className="p-0 hover:border-pp-border-strong transition-colors overflow-hidden group"
              >
                <div className="p-5">
                  <div className="flex items-start justify-between mb-4">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-12 h-12 bg-pp-surface-2 border border-pp-border rounded-pp-md flex items-center justify-center shrink-0">
                        {site.logoUrl ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img src={site.logoUrl} alt={site.name} className="w-10 h-10 rounded object-cover" />
                        ) : (
                          <BusinessIcon className="w-6 h-6 text-pp-fg-soft" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <h3 className="font-semibold text-pp-fg truncate">{site.name}</h3>
                          {site.isOwner && (
                            <Badge tone="warning">
                              <Crown className="w-3 h-3" />
                            </Badge>
                          )}
                        </div>
                        <p className="text-pp-xs text-pp-fg-muted truncate"><bdi dir="ltr">{site.slug}</bdi></p>
                      </div>
                    </div>
                    <Menu>
                      <MenuTrigger
                        id={triggerId}
                        render={<Button type="button" />}
                        aria-label={t('team.moreOptions')}
                        data-variant="ghost"
                        className="h-auto w-auto min-h-[44px] min-w-[44px] xl:min-h-[32px] xl:min-w-[32px] p-2 text-pp-fg-muted hover:text-pp-fg"
                      >
                        <MoreHorizontal className="w-4 h-4" />
                      </MenuTrigger>
                      <MenuContent align="end" className="w-48 bg-pp-surface rounded-pp-md shadow-pp-md border border-pp-border py-1">
                        <MenuItem
                          disabled={switching === site.id}
                          onSelect={() => { void handleOpen(site.id) }}
                          className="flex items-center gap-2 w-full min-h-[44px] xl:min-h-0 px-3.5 py-2 text-pp-sm text-pp-fg-soft data-[highlighted]:bg-pp-surface-2 data-[highlighted]:text-pp-fg"
                        >
                          <ExternalLink className="w-4 h-4" />
                          {t('sites.openDashboard')}
                        </MenuItem>
                        {site.isOwner && (
                          <>
                            <MenuItem
                              render={(props) => (
                                <Link
                                  {...props}
                                  href={`/account/subscription/${site.id}`}
                                  className="flex items-center gap-2 w-full min-h-[44px] xl:min-h-0 px-3.5 py-2 text-pp-sm text-pp-fg-soft hover:bg-pp-surface-2 hover:text-pp-fg data-[highlighted]:bg-pp-surface-2 data-[highlighted]:text-pp-fg no-underline"
                                />
                              )}
                            >
                              <Settings className="w-4 h-4" />
                              {t('sites.manageSubscription')}
                            </MenuItem>
                            <MenuItem
                              onSelect={() => {
                                deleteTriggerId.current = triggerId
                                setDeleteModal({ open: true, site })
                              }}
                              className="flex items-center gap-2 w-full min-h-[44px] xl:min-h-0 px-3.5 py-2 text-pp-sm text-pp-danger data-[highlighted]:bg-pp-danger-soft"
                            >
                              <Trash2 className="w-4 h-4" />
                              {t('common.deleteSite.title')}
                            </MenuItem>
                          </>
                        )}
                      </MenuContent>
                    </Menu>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 mb-3.5">
                    <Badge tone="neutral">
                      <BusinessIcon className="w-3 h-3" />
                      {businessTypeLabels[site.businessType] ?? getBusinessTypeLabel(site.businessType)}
                    </Badge>
                    {site.subscription && (
                      <Badge tone={statusTone} dot>
                        {site.subscription.status === 'trial' ? t('sites.freeTrial') : t('sites.standardPlan')}
                      </Badge>
                    )}
                  </div>

                  <div className="text-pp-xs text-pp-fg-muted mb-4 account-ledger-num">
                    <span className="capitalize">{roleLabels[site.role] ?? site.role}</span>
                    <span className="mx-1.5">·</span>
                    <span>{t('sites.createdOn', { date: new Date(site.createdAt).toLocaleDateString() })}</span>
                  </div>

                  <Button
                    type="button"
                    data-variant="primary"
                    pendingAnnouncement=""
                    onClick={() => handleOpen(site.id)}
                    disabled={switching === site.id}
                    className="w-full h-auto min-h-[44px] xl:min-h-[36px]"
                  >
                    {switching === site.id ? (
                      <>
                        <Loader2 aria-hidden="true" className="w-4 h-4 animate-spin" />
                        <span className="sr-only">{t('sites.openDashboard')}</span>
                      </>
                    ) : (
                      <>
                        {t('sites.openDashboard')}
                        <ArrowUpRight className="w-4 h-4 rtl:-scale-x-100" />
                      </>
                    )}
                  </Button>
                </div>
              </Card>
            )
          })}
        </div>
      )}

      <Dialog
        open={deleteModal.open}
        onOpenChange={(open, details) => {
          if (open) return
          if (deleting) {
            details.cancel()
            return
          }
          closeDeleteModal()
        }}
      >
        <DialogBackdrop className="bg-[color:var(--pp-overlay)]" />
        <DialogContent
          initialFocus="#site-delete-password"
          finalFocus={() => document.getElementById(deleteTriggerId.current) ?? document.getElementById('sites-search')}
          className="w-[calc(100%-2rem)] max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto bg-pp-surface border border-pp-border text-pp-fg rounded-pp-xl shadow-pp-lg p-6"
        >
          {deleteModal.site && (
            <>
              <div className="flex items-center gap-3 mb-6">
                <div className="w-12 h-12 shrink-0 bg-pp-danger-soft text-pp-danger rounded-pp-md flex items-center justify-center">
                  <AlertTriangle className="w-6 h-6" aria-hidden="true" />
                </div>
                <div>
                  <DialogTitle className="text-pp-lg font-semibold">{t('common.deleteSite.title')}</DialogTitle>
                  <DialogDescription className="text-pp-sm text-pp-fg-muted">{t('common.deleteSite.cannotUndo')}</DialogDescription>
                </div>
                <DialogClose
                  render={<Button type="button" />}
                  aria-label={tCommon('close')}
                  data-variant="ghost"
                  disabled={deleting}
                  className="ms-auto shrink-0 h-auto w-auto min-h-[44px] min-w-[44px] xl:min-h-[36px] xl:min-w-[32px]"
                >
                  <X className="w-5 h-5" />
                </DialogClose>
              </div>

              {deleteModal.site.subscription && ['trial', 'active', 'past_due'].includes(deleteModal.site.subscription.status) && (
                <div className="mb-6 p-4 bg-pp-info-soft border border-pp-info/30 text-pp-info rounded-pp-md text-pp-sm">
                  {t('common.deleteSite.remainingTime', {
                    plan: deleteModal.site.subscription.status === 'trial'
                      ? t('common.deleteSite.planFree')
                      : t('common.deleteSite.planPaid'),
                  })}
                </div>
              )}

              <div className="bg-pp-danger-soft text-pp-danger rounded-pp-md p-4 mb-6 text-pp-sm">
                <p>
                  <strong>{t('common.deleteSite.warningTitle')}</strong>{' '}
                  {t('common.deleteSite.warningListIntro', { name: deleteModal.site.name })}
                </p>
                <ul className="mt-2 list-disc list-inside space-y-1">
                  <li>{t('common.deleteSite.removesCustomers')}</li>
                  <li>{t('common.deleteSite.removesSales')}</li>
                  <li>{t('common.deleteSite.removesInventory')}</li>
                  <li>{t('common.deleteSite.removesWorkOrders')}</li>
                  <li>{t('common.deleteSite.removesStaff')}</li>
                </ul>
              </div>

              <div className="mb-6">
                <Label htmlFor="site-delete-password" className="block text-pp-sm font-medium mb-2">
                  {t('common.deleteSite.passwordLabel')}
                </Label>
                <Input
                  id="site-delete-password"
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
                  className="flex-1 h-auto min-h-[44px] xl:min-h-[36px] px-5"
                >
                  {tCommon('cancel')}
                </DialogClose>
                <Button
                  type="button"
                  data-variant="danger"
                  onClick={handleDeleteSite}
                  disabled={!deletePassword || deleting}
                  className="flex-1 h-auto min-h-[44px] xl:min-h-[36px] px-5"
                >
                  {deleting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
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
