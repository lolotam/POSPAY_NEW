'use client'

import { useState, useEffect, useCallback } from 'react'
import { Loader2, Shield, User, FileText, Clock, Globe } from 'lucide-react'
import { Badge, type BadgeTone } from '@/components/pospay/Badge'
import { Card } from '@/components/pospay/Card'

interface AuditLog {
  id: string
  action: string
  resource: string
  resourceId: string | null
  details: Record<string, unknown>
  ipAddress: string | null
  userAgent: string | null
  createdAt: string
  superAdmin: {
    id: string
    email: string
    fullName: string
  } | null
}

const actionTones: Record<string, BadgeTone> = {
  login: 'info',
  logout: 'neutral',
  view: 'accent',
  create: 'success',
  update: 'warning',
  delete: 'danger',
  approve: 'success',
  reject: 'warning',
  extend: 'info',
}

export default function AuditLogsPage() {
  const [logs, setLogs] = useState<AuditLog[]>([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState({
    action: 'all',
    resource: 'all',
    days: '7',
  })

  const fetchLogs = useCallback(async () => {
    try {
      const params = new URLSearchParams()
      if (filter.action !== 'all') params.set('action', filter.action)
      if (filter.resource !== 'all') params.set('resource', filter.resource)
      params.set('days', filter.days)

      const res = await fetch(`/api/sys-control/audit-logs?${params}`)
      if (res.ok) {
        const data = await res.json()
        setLogs(data)
      }
    } catch (error) {
      console.error('Failed to fetch audit logs:', error)
    } finally {
      setLoading(false)
    }
  }, [filter])

  useEffect(() => {
    fetchLogs()
  }, [fetchLogs])

  const formatDate = (dateStr: string) => {
    const date = new Date(dateStr)
    return date.toLocaleString()
  }

  const formatDetails = (details: Record<string, unknown>) => {
    if (!details || Object.keys(details).length === 0) return null
    return (
      <pre
        dir="ltr"
        className="mt-[4px] max-w-md overflow-x-auto rounded-pp-md bg-pp-surface-2 p-[8px] font-mono text-pp-xs text-pp-fg-soft"
      >
        {JSON.stringify(details, null, 2)}
      </pre>
    )
  }

  return (
    <div className="flex flex-col gap-[20px]">
      <div>
        <h1 className="flex items-center gap-[8px] text-pp-2xl font-semibold text-pp-fg">
          <Shield aria-hidden="true" className="size-[24px]" />
          Audit Logs
        </h1>
        <p className="mt-[4px] text-pp-sm text-pp-fg-muted">Track all admin actions and changes</p>
      </div>

      {/* Filters */}
      <Card>
        <div className="flex flex-wrap gap-[16px]">
          <div>
            <label
              htmlFor="audit-filter-action"
              className="mb-[4px] block text-pp-xs font-medium text-pp-fg-muted"
            >
              Action
            </label>
            <select
              id="audit-filter-action"
              value={filter.action}
              onChange={(e) => setFilter({ ...filter, action: e.target.value })}
              className="min-h-[44px] rounded-pp-md border border-pp-border bg-pp-surface px-[12px] py-[8px] text-pp-fg xl:min-h-0"
            >
              <option value="all">All Actions</option>
              <option value="login">Login</option>
              <option value="logout">Logout</option>
              <option value="view">View</option>
              <option value="create">Create</option>
              <option value="update">Update</option>
              <option value="delete">Delete</option>
              <option value="approve">Approve</option>
              <option value="reject">Reject</option>
              <option value="extend">Extend</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="audit-filter-resource"
              className="mb-[4px] block text-pp-xs font-medium text-pp-fg-muted"
            >
              Resource
            </label>
            <select
              id="audit-filter-resource"
              value={filter.resource}
              onChange={(e) => setFilter({ ...filter, resource: e.target.value })}
              className="min-h-[44px] rounded-pp-md border border-pp-border bg-pp-surface px-[12px] py-[8px] text-pp-fg xl:min-h-0"
            >
              <option value="all">All Resources</option>
              <option value="session">Session</option>
              <option value="user">User</option>
              <option value="payment">Payment</option>
              <option value="subscription">Subscription</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="audit-filter-days"
              className="mb-[4px] block text-pp-xs font-medium text-pp-fg-muted"
            >
              Time Period
            </label>
            <select
              id="audit-filter-days"
              value={filter.days}
              onChange={(e) => setFilter({ ...filter, days: e.target.value })}
              className="min-h-[44px] rounded-pp-md border border-pp-border bg-pp-surface px-[12px] py-[8px] text-pp-fg xl:min-h-0"
            >
              <option value="1">Last 24 hours</option>
              <option value="7">Last 7 days</option>
              <option value="30">Last 30 days</option>
              <option value="90">Last 90 days</option>
            </select>
          </div>
        </div>
      </Card>

      {/* Logs Table */}
      <Card className="overflow-hidden p-0">
        {loading ? (
          <div className="flex items-center justify-center py-[48px]">
            <Loader2 aria-hidden="true" className="size-[32px] animate-spin text-pp-fg-muted" />
          </div>
        ) : logs.length === 0 ? (
          <p className="px-[16px] py-[48px] text-center text-pp-sm text-pp-fg-muted">
            No audit logs found for the selected filters
          </p>
        ) : (
          <div role="region" aria-label="Audit log entries" tabIndex={0} className="relative overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-pp-accent">
            <table className="w-full">
            <thead>
              <tr className="bg-pp-surface-2">
                <th scope="col" className="px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                  Time
                </th>
                <th scope="col" className="px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                  Admin
                </th>
                <th scope="col" className="px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                  Action
                </th>
                <th scope="col" className="px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                  Resource
                </th>
                <th scope="col" className="px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                  Details
                </th>
                <th scope="col" className="px-[16px] py-[8px] text-start text-pp-2xs font-semibold uppercase tracking-[0.04em] text-pp-fg-muted md:text-pp-xs">
                  IP Address
                </th>
              </tr>
            </thead>
            <tbody>
              {logs.map((log) => (
                <tr
                  key={log.id}
                  className="border-b border-pp-border transition-colors last:border-b-0 hover:bg-pp-surface-2"
                >
                  <td className="px-[16px]">
                    <span className="inline-flex items-center gap-[8px] whitespace-nowrap text-pp-xs text-pp-fg-soft md:text-pp-sm">
                      <Clock aria-hidden="true" className="size-[16px] text-pp-fg-muted" />
                      {formatDate(log.createdAt)}
                    </span>
                  </td>
                  <td className="px-[16px]">
                    <span className="flex items-center gap-[8px]">
                      <span className="flex size-[32px] shrink-0 items-center justify-center rounded-full bg-pp-surface-2">
                        <User aria-hidden="true" className="size-[16px] text-pp-fg-muted" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-pp-xs font-medium text-pp-fg md:text-pp-sm">
                          {log.superAdmin?.fullName || 'Unknown'}
                        </span>
                        <span className="block text-pp-xs text-pp-fg-muted">
                          <bdi dir="ltr">{log.superAdmin?.email}</bdi>
                        </span>
                      </span>
                    </span>
                  </td>
                  <td className="px-[16px]">
                    <Badge tone={actionTones[log.action] || 'neutral'}>{log.action}</Badge>
                  </td>
                  <td className="px-[16px]">
                    <span className="flex items-center gap-[8px]">
                      <FileText aria-hidden="true" className="size-[16px] text-pp-fg-muted" />
                      <span className="text-pp-xs text-pp-fg md:text-pp-sm">{log.resource}</span>
                      {log.resourceId && (
                        <span className="font-mono text-pp-xs text-pp-fg-muted">
                          <bdi dir="ltr">{log.resourceId.slice(0, 8)}...</bdi>
                        </span>
                      )}
                    </span>
                  </td>
                  <td className="px-[16px]">{formatDetails(log.details)}</td>
                  <td className="px-[16px]">
                    <span className="inline-flex items-center gap-[8px] text-pp-xs text-pp-fg-muted md:text-pp-sm">
                      <Globe aria-hidden="true" className="size-[16px]" />
                      <bdi dir="ltr">{log.ipAddress || 'Unknown'}</bdi>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </Card>
    </div>
  )
}
