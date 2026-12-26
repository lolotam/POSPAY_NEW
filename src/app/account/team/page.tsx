'use client'

import { useState, useEffect, useCallback } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Dialog, DialogBackdrop, DialogContent, DialogTitle, DialogClose } from '@ui-sdk/react/dialog'
import { Input } from '@ui-sdk/react/input'
import { Label } from '@ui-sdk/react/label'
import { Badge } from '@/components/pospay/Badge'
import { Card } from '@/components/pospay/Card'
import {
  Users,
  Mail,
  Search,
  MoreHorizontal,
  UserPlus,
  Clock,
  X,
  Loader2,
  Crown,
  CheckCircle,
  XCircle,
  Building2
} from 'lucide-react'

interface TeamMember {
  id: string
  accountId: string
  fullName: string
  email: string
  role: string
  isOwner: boolean
  sites: { id: string; name: string; role: string }[]
  joinedAt: string
}

interface InviteResult {
  tone: 'success' | 'error'
  kind: 'invite' | 'resend'
  email?: string
}

interface Invite {
  id: string
  email: string
  status: string
  expiresAt: string
  createdAt: string
  tenantAssignments: { tenantId: string; tenantName: string; role: string }[]
}

export default function TeamPage() {
  const t = useTranslations('account')
  const tCommon = useTranslations('common')
  const [members, setMembers] = useState<TeamMember[]>([])
  const [invites, setInvites] = useState<Invite[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [showInviteModal, setShowInviteModal] = useState(false)
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviting, setInviting] = useState(false)
  const [resending, setResending] = useState<string | null>(null)
  const [inviteResult, setInviteResult] = useState<InviteResult | null>(null)

  const fetchTeam = useCallback(async () => {
    try {
      const [membersRes, invitesRes] = await Promise.all([
        fetch('/api/account/team'),
        fetch('/api/account/invites'),
      ])

      if (membersRes.ok) {
        const data = await membersRes.json()
        setMembers(data.members || [])
      }

      if (invitesRes.ok) {
        const data = await invitesRes.json()
        setInvites(data || [])
      }
    } catch (error) {
      console.error('Failed to fetch team:', error)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchTeam()
  }, [fetchTeam])

  const handleInvite = async () => {
    if (!inviteEmail) return
    setInviting(true)
    setInviteResult(null)

    try {
      const res = await fetch('/api/account/invites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: inviteEmail,
          tenantAssignments: [],
        }),
      })

      if (res.ok) {
        setInviteResult({ tone: 'success', kind: 'invite', email: inviteEmail })
        setInviteEmail('')
        setShowInviteModal(false)
        fetchTeam()
      } else {
        setInviteResult({ tone: 'error', kind: 'invite', email: inviteEmail })
      }
    } catch (error) {
      console.error('Failed to send invite:', error)
      setInviteResult({ tone: 'error', kind: 'invite', email: inviteEmail })
    } finally {
      setInviting(false)
    }
  }

  const handleResendInvite = async (inviteId: string) => {
    setResending(inviteId)
    try {
      const res = await fetch(`/api/account/invites/${inviteId}/resend`, {
        method: 'POST',
      })
      if (res.ok) {
        const email = invites.find((invite) => invite.id === inviteId)?.email
        setInviteResult({ tone: 'success', kind: 'resend', email })
        fetchTeam()
      } else {
        setInviteResult({ tone: 'error', kind: 'resend' })
      }
    } catch (error) {
      console.error('Failed to resend invite:', error)
      setInviteResult({ tone: 'error', kind: 'resend' })
    } finally {
      setResending(null)
    }
  }

  const inviteResultMessage = (result: InviteResult) => {
    if (result.kind === 'invite') {
      return result.tone === 'success'
        ? t.rich('team.inviteSent', {
            email: result.email ?? '',
            emailText: (chunks) => <bdi dir="ltr">{chunks}</bdi>,
          })
        : t('team.inviteFailed')
    }
    return result.tone === 'success'
      ? t.rich('team.resendSent', {
          email: result.email ?? '',
          emailText: (chunks) => <bdi dir="ltr">{chunks}</bdi>,
        })
      : t('team.resendFailed')
  }

  const filteredMembers = members.filter(
    (m) =>
      m.fullName.toLowerCase().includes(search.toLowerCase()) ||
      m.email.toLowerCase().includes(search.toLowerCase())
  )

  const pendingInvites = invites.filter((i) => i.status === 'pending')

  /** The caption of a site role; an unknown code keeps its raw value. */
  const roleCaption = (role: string) => {
    const key = `common.roles.${role}` as Parameters<typeof t.has>[0]
    return t.has(key) ? t(key) : role
  }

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
        <div className="max-w-2xl">
          <h1 className="text-pp-2xl font-semibold tracking-tight text-pp-fg">{t('team.title')}</h1>
          <p className="text-pp-sm text-pp-fg-muted mt-1">
            {t('team.description')}
          </p>
        </div>
        <Button
          id="team-invite-trigger"
          type="button"
          data-variant="primary"
          className="h-auto min-h-[44px] xl:min-h-[36px] px-4 shrink-0"
          onClick={() => setShowInviteModal(true)}
        >
          <UserPlus className="w-4 h-4" />
          {t('team.inviteMember')}
        </Button>
      </div>

      {/* Invite result */}
      {inviteResult && !(showInviteModal && inviteResult.kind === 'invite' && inviteResult.tone === 'error') && (
        <div
          role={inviteResult.tone === 'error' ? 'alert' : 'status'}
          className={`flex items-center gap-3 rounded-pp-md border px-4 py-3 text-pp-sm ${
            inviteResult.tone === 'error'
              ? 'border-pp-danger/30 bg-pp-danger-soft text-pp-danger'
              : 'border-pp-success/30 bg-pp-success-soft text-pp-success'
          }`}
        >
          {inviteResult.tone === 'error' ? (
            <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          ) : (
            <CheckCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          )}
          <span>{inviteResultMessage(inviteResult)}</span>
        </div>
      )}

      {/* Search */}
      <div className="relative max-w-md">
        <Search className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-pp-fg-muted" />
        <Input
          type="text"
          aria-label={t('team.searchPlaceholder')}
          placeholder={t('team.searchPlaceholder')}
          value={search}
          onValueChange={setSearch}
          className="account-input ps-10"
        />
      </div>

      {/* Pending Invites */}
      {pendingInvites.length > 0 && (
        <div className="rounded-pp-lg border border-pp-warning/35 bg-pp-warning-soft/50 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-pp-warning/25 flex items-center gap-3">
            <span className="account-icon-box bg-pp-warning-soft text-pp-warning">
              <Clock className="w-4 h-4" />
            </span>
            <div>
              <h3 className="text-pp-sm font-semibold text-pp-fg">{t('team.pendingInvitations')}</h3>
              <p className="text-pp-xs text-pp-fg-soft">
                {t('team.pendingCount', {
                  count: pendingInvites.length,
                  countText: String(pendingInvites.length),
                })}
              </p>
            </div>
          </div>
          <div className="account-ledger-list">
            {pendingInvites.map((invite) => (
              <div
                key={invite.id}
                className="account-ledger-row flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="account-icon-box bg-pp-surface text-pp-warning">
                    <Mail className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="font-medium text-pp-fg truncate">
                      <bdi dir="ltr">{invite.email}</bdi>
                    </p>
                    <p className="text-pp-xs text-pp-fg-muted account-ledger-num">
                      {t('team.expiresOn', {
                        date: new Date(invite.expiresAt).toLocaleDateString(),
                      })}
                    </p>
                  </div>
                </div>
                <Button
                  type="button"
                  data-variant="ghost"
                  aria-label={t('team.resend')}
                  onClick={() => handleResendInvite(invite.id)}
                  disabled={resending === invite.id}
                  className="h-auto w-auto min-h-[44px] min-w-[44px] xl:min-h-[34px] xl:min-w-[34px] px-3.5 text-pp-xs font-semibold text-pp-warning hover:bg-pp-warning-soft"
                >
                  {resending === invite.id ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    t('team.resend')
                  )}
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Members List — Ledger Pro compact rows */}
      <Card className="p-0 overflow-hidden">
        <div className="account-card-header">
          <div className="flex items-center gap-3">
            <span className="account-icon-box account-icon-box-accent">
              <Users className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-pp-lg font-semibold text-pp-fg">{t('team.membersTitle')}</h2>
              <p className="text-pp-xs text-pp-fg-muted">
                {t('team.memberCount', {
                  count: members.length,
                  countText: String(members.length),
                })}
              </p>
            </div>
          </div>
        </div>
        {filteredMembers.length === 0 ? (
          <div className="p-10 text-center">
            <div className="w-12 h-12 bg-pp-surface-2 rounded-pp-lg flex items-center justify-center mx-auto mb-3 text-pp-fg-muted">
              <Users className="w-6 h-6" />
            </div>
            <p className="text-pp-sm text-pp-fg font-medium">{t('team.emptyTitle')}</p>
            {members.length === 0 && (
              <p className="text-pp-xs text-pp-fg-muted mt-1">{t('team.emptyDescription')}</p>
            )}
          </div>
        ) : (
          <div className="account-ledger-list">
            {filteredMembers.map((member) => (
              <div key={member.id} className="account-ledger-row flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 bg-pp-primary text-pp-primary-fg rounded-pp-md flex items-center justify-center shrink-0">
                    <span className="text-pp-sm font-semibold">
                      {member.fullName.charAt(0).toUpperCase()}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="font-semibold text-pp-fg truncate">{member.fullName}</p>
                      {member.isOwner && (
                        <Badge tone="accent">
                          <Crown className="w-3 h-3" />
                          {t('team.ownerBadge')}
                        </Badge>
                      )}
                    </div>
                    <p className="text-pp-xs text-pp-fg-muted truncate">
                      <bdi dir="ltr">{member.email}</bdi>
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <div className="hidden md:flex flex-wrap gap-1.5 max-w-xs">
                    {member.sites.slice(0, 2).map((site) => (
                      <Badge key={site.id} tone="neutral">
                        <Building2 className="w-3 h-3" />
                        {site.name} ({roleCaption(site.role)})
                      </Badge>
                    ))}
                    {member.sites.length > 2 && (
                      <span className="text-pp-xs text-pp-fg-muted px-1.5 py-0.5">
                        {t('team.moreSites', {
                          count: member.sites.length - 2,
                          countText: String(member.sites.length - 2),
                        })}
                      </span>
                    )}
                  </div>
                  <div className="hidden lg:block text-pp-xs text-pp-fg-muted account-ledger-num">
                    {new Date(member.joinedAt).toLocaleDateString()}
                  </div>
                  <Button
                    type="button"
                    data-variant="ghost"
                    aria-label={t('team.moreOptions')}
                    className="p-2 h-auto w-auto min-h-[44px] min-w-[44px] xl:min-h-[34px] xl:min-w-[34px] text-pp-fg-muted hover:text-pp-fg"
                  >
                    <MoreHorizontal className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Dialog open={showInviteModal} onOpenChange={setShowInviteModal}>
        <DialogBackdrop className="bg-[color:var(--pp-overlay)]" />
        <DialogContent
          finalFocus="#team-invite-trigger"
          className="w-[calc(100%-2rem)] max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto gap-0 bg-pp-surface border border-pp-border text-pp-fg rounded-pp-xl shadow-pp-lg p-0"
        >
          <div className="flex items-center justify-between gap-3 p-6 border-b border-pp-border">
            <div className="flex items-center gap-3">
              <span className="account-icon-box bg-pp-info-soft text-pp-info">
                <UserPlus className="w-5 h-5" aria-hidden="true" />
              </span>
              <DialogTitle className="text-pp-lg font-semibold">{t('team.inviteTitle')}</DialogTitle>
            </div>
            <DialogClose
              render={<Button type="button" />}
              aria-label={tCommon('close')}
              data-variant="ghost"
              className="shrink-0 h-auto w-auto min-h-[44px] min-w-[44px] xl:min-h-[36px] xl:min-w-[32px]"
            >
              <X className="w-5 h-5" />
            </DialogClose>
          </div>
          <div className="p-6 space-y-4">
            <div>
              <Label htmlFor="team-invite-email" className="block text-pp-sm font-medium mb-2">
                {t('common.emailAddress')}
              </Label>
              <div className="relative">
                <Mail className="pointer-events-none absolute start-4 top-1/2 -translate-y-1/2 w-5 h-5 text-pp-fg-muted" />
                <Input
                  id="team-invite-email"
                  type="email"
                  value={inviteEmail}
                  onValueChange={setInviteEmail}
                  placeholder="colleague@example.com"
                  className="account-input ps-11"
                />
              </div>
            </div>
            <p className="p-4 bg-pp-info-soft rounded-pp-md text-pp-sm text-pp-info">
              {t('team.inviteNote')}
            </p>
            {inviteResult?.kind === 'invite' && inviteResult.tone === 'error' && (
              <p role="alert" className="text-pp-sm text-pp-danger">{inviteResultMessage(inviteResult)}</p>
            )}
          </div>
          <div className="flex flex-wrap justify-end gap-3 p-6 border-t border-pp-border bg-pp-surface-2">
            <DialogClose
              render={<Button type="button" />}
              data-variant="secondary"
              className="h-auto min-h-[44px] xl:min-h-[36px] px-5"
            >
              {tCommon('cancel')}
            </DialogClose>
            <Button
              type="button"
              data-variant="primary"
              onClick={handleInvite}
              disabled={!inviteEmail || inviting}
              className="h-auto min-h-[44px] xl:min-h-[36px] px-5"
            >
              {inviting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {t('team.sending')}
                </>
              ) : (
                <>
                  <Mail className="w-4 h-4" />
                  {t('team.sendInvite')}
                </>
              )}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
