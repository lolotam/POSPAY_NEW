'use client'
import { adminError } from '@/app/sys-control/translations'
import { useFormatting } from '@/hooks/useFormatting'

import { useTranslations } from 'next-intl'
import { useState, useEffect, useCallback } from 'react'
import { Search, Loader2, Building2, UserX, UserCheck } from 'lucide-react'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { Textarea } from '@ui-sdk/react/textarea'
import { Badge } from '@/components/pospay/Badge'
import { Card } from '@/components/pospay/Card'
import { Modal, ModalFooter } from '@/components/ui/modal'
import { cn } from '@/lib/utils'

interface Account {
  id: string
  email: string
  fullName: string
  phone: string | null
  emailVerified: boolean
  isActive: boolean
  deactivatedAt: string | null
  deactivationReason: string | null
  lastLoginAt: string | null
  createdAt: string
  _count: {
    companies: number
  }
}

export default function UsersPage() {
  const t = useTranslations('sysControl')
  const formatting = useFormatting()
  const [accounts, setAccounts] = useState<Account[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [togglingActive, setTogglingActive] = useState<string | null>(null)
  const [showDeactivateModal, setShowDeactivateModal] = useState(false)
  const [deactivatingAccount, setDeactivatingAccount] = useState<Account | null>(null)
  const [deactivationReason, setDeactivationReason] = useState('')

  const fetchAccounts = useCallback(async () => {
    try {
      const res = await fetch(`/api/sys-control/users?search=${encodeURIComponent(search)}`)
      if (res.ok) {
        const data = await res.json()
        setAccounts(data)
      }
    } catch (error) {
      console.error('Failed to fetch accounts:', error)
    } finally {
      setLoading(false)
    }
  }, [search])

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchAccounts()
    }, 300)
    return () => clearTimeout(timer)
  }, [fetchAccounts])

  const handleDeactivateClick = (account: Account) => {
    setDeactivatingAccount(account)
    setDeactivationReason('')
    setShowDeactivateModal(true)
  }

  const toggleAccountActive = async (accountId: string, activate: boolean, reason?: string) => {
    setTogglingActive(accountId)
    try {
      const res = await fetch(`/api/sys-control/users/${accountId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          isActive: activate,
          deactivationReason: !activate ? reason : null,
        }),
      })

      if (res.ok) {
        setShowDeactivateModal(false)
        setDeactivatingAccount(null)
        fetchAccounts()
      } else {
        const data = await res.json()
        alert(adminError(t, data, 'failedToUpdateUser'))
      }
    } catch (error) {
      console.error('Failed to update user:', error)
      alert(t('failedToUpdateUser'))
    } finally {
      setTogglingActive(null)
    }
  }

  const closeDeactivateModal = () => {
    setShowDeactivateModal(false)
    setDeactivatingAccount(null)
  }

  return (
    <div className="flex flex-col gap-[20px]">
      <div>
        <h1 className="text-pp-2xl font-semibold text-pp-fg">{t('users')}</h1>
        <p className="mt-[4px] text-pp-sm text-pp-fg-muted">{t('manageUserAccounts')}</p>
      </div>

      {/* Search */}
      <div className="relative max-w-md">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute start-[10px] top-1/2 size-[20px] -translate-y-1/2 text-pp-fg-muted"
        />
        <Input
          type="text"
          aria-label={t('searchByNameOrEmail')}
          placeholder={t('searchByNameOrEmailLabel')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="!ps-[40px] pe-[16px] min-h-[44px]"
        />
      </div>

      {/* Users Table */}
      <Card className="overflow-hidden p-0">
        {loading ? (
          <div className="flex items-center justify-center py-[48px]">
            <Loader2 aria-hidden="true" className="size-[32px] animate-spin text-pp-fg-muted" />
          </div>
        ) : accounts.length === 0 ? (
          <p className="px-[16px] py-[48px] text-center text-pp-sm text-pp-fg-muted">
            {t('noUsersFound')}
          </p>
        ) : (
          <div role="region" aria-label={t('users')} tabIndex={0} className="relative overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-pp-accent">
            <table className="w-full">
            <thead>
              <tr className="bg-pp-surface-2">
                <th scope="col" className="px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                  {t('user')}
                </th>
                <th scope="col" className="px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                  {t('phone')}
                </th>
                <th scope="col" className="px-[16px] py-[8px] text-end text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                  {t('companies')}
                </th>
                <th scope="col" className="px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                  {t('lastLogin')}
                </th>
                <th scope="col" className="px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                  {t('registered')}
                </th>
                <th scope="col" className="px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                  {t('statusLabel')}
                </th>
                <th scope="col" className="px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                  {t('actions')}
                </th>
              </tr>
            </thead>
            <tbody>
              {accounts.map((account) => (
                <tr
                  key={account.id}
                  className={cn(
                    'h-[40px] border-b border-pp-border transition-colors last:border-b-0 hover:bg-pp-surface-2',
                    account.isActive === false && 'opacity-60',
                  )}
                >
                  <td className="px-[16px]">
                    <span className="block text-pp-xs font-medium text-pp-fg md:text-pp-sm">{account.fullName}</span>
                    <span className="block text-pp-xs text-pp-fg-muted">
                      <bdi dir="ltr">{account.email}</bdi>
                    </span>
                  </td>
                  <td className="px-[16px]">
                    <span className="text-pp-xs text-pp-fg-soft md:text-pp-sm">
                      <bdi dir="ltr">{account.phone || '-'}</bdi>
                    </span>
                  </td>
                  <td className="px-[16px] text-end">
                    <span className="inline-flex items-center gap-[6px] text-pp-xs tabular-nums text-pp-fg-soft md:text-pp-sm">
                      <Building2 aria-hidden="true" className="size-[16px]" />
                      {formatting.formatCount(account._count?.companies || 0)}
                    </span>
                  </td>
                  <td className="px-[16px]">
                    <span className="whitespace-nowrap text-pp-xs text-pp-fg-soft md:text-pp-sm">
                      {account.lastLoginAt
                        ? formatting.formatCivilDate(account.lastLoginAt)
                        : t('never')}
                    </span>
                  </td>
                  <td className="px-[16px]">
                    <span className="whitespace-nowrap text-pp-xs text-pp-fg-soft md:text-pp-sm">
                      {formatting.formatCivilDate(account.createdAt)}
                    </span>
                  </td>
                  <td className="px-[16px]">
                    <Badge tone={account.isActive !== false ? 'success' : 'danger'}>
                      {account.isActive !== false ? t('active') : t('deactivated')}
                    </Badge>
                    {account.isActive === false && account.deactivationReason && (
                      <span
                        className="mt-[4px] block max-w-[150px] truncate text-pp-xs text-pp-fg-muted"
                        title={account.deactivationReason}
                      >
                        {account.deactivationReason}
                      </span>
                    )}
                  </td>
                  <td className="px-[16px]">
                    {account.isActive !== false ? (
                      <Button
                        data-variant="danger"
                        data-size="sm"
                        className="min-h-[44px]"
                        onClick={() => handleDeactivateClick(account)}
                        disabled={togglingActive === account.id}
                      >
                        {togglingActive === account.id ? (
                          <Loader2 aria-hidden="true" className="size-[16px] animate-spin" />
                        ) : (
                          <UserX aria-hidden="true" className="size-[16px]" />
                        )}
                        {t('deactivate')}
                      </Button>
                    ) : (
                      <Button
                        data-variant="secondary"
                        data-size="sm"
                        className="min-h-[44px]"
                        onClick={() => { void toggleAccountActive(account.id, true) }}
                        disabled={togglingActive === account.id}
                      >
                        {togglingActive === account.id ? (
                          <Loader2 aria-hidden="true" className="size-[16px] animate-spin" />
                        ) : (
                          <UserCheck aria-hidden="true" className="size-[16px]" />
                        )}
                        {t('activate')}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </Card>

      {/* Deactivation Modal */}
      <Modal
        isOpen={showDeactivateModal && deactivatingAccount !== null}
        onClose={closeDeactivateModal}
        title={t('deactivateUserAccount')}
        size="sm"
        footer={
          <ModalFooter>
            <Button data-variant="secondary" className="min-h-[44px]" onClick={closeDeactivateModal}>
              {t('cancel')}
            </Button>
            {deactivatingAccount && (
              <Button
                data-variant="danger"
                onClick={() => { void toggleAccountActive(deactivatingAccount.id, false, deactivationReason) }}
                disabled={togglingActive === deactivatingAccount.id}
                className="min-h-[44px]"
              >
                {togglingActive === deactivatingAccount.id ? (
                  <Loader2 aria-hidden="true" className="size-[16px] animate-spin" />
                ) : (
                  <UserX aria-hidden="true" className="size-[16px]" />
                )}
                {t('deactivate')}
              </Button>
            )}
          </ModalFooter>
        }
      >
        {deactivatingAccount && (
          <>
            <p className="mb-[16px] text-pp-sm text-pp-fg-soft">
              {t.rich('deactivateAccountConfirm', {
                fullName: deactivatingAccount.fullName ?? '',
                emailAddress: deactivatingAccount.email,
                name: (chunks) => <strong className="text-pp-fg">{chunks}</strong>,
                email: (chunks) => <bdi dir="ltr">{chunks}</bdi>,
              })}
            </p>
            <p className="mb-[16px] text-pp-sm text-pp-fg-muted">
              {t('thisUserWillNoLongerBeAbleToLog')}
            </p>
            <div>
              <label
                htmlFor="deactivation-reason"
                className="mb-[4px] block text-pp-sm font-medium text-pp-fg-soft"
              >
                {t('reasonForDeactivationOptional')}
              </label>
              <Textarea
                id="deactivation-reason"
                value={deactivationReason}
                onChange={(e) => setDeactivationReason(e.target.value)}
                rows={3}
                placeholder={t('eGUnpaidSubscriptionViolationOfTerms')}
                className="w-full"
              />
            </div>
          </>
        )}
      </Modal>
    </div>
  )
}
