'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import { Input } from '@ui-sdk/react/input'
import { toast } from '@/components/ui/toast'

/**
 * The staff file of a salon (station 4.13, T035).
 *
 * The screen shows the selection of the staff of the company and the file of
 * the member who is selected: one slot per type of document, and a slot
 * without a document is a slot that is MISSING.
 *
 * The screen reads the state of the file from the routes of the station and
 * never guesses it: the status of a slot is the status the server answers.
 */

type DocumentType = 'residence_permit' | 'health_certificate'

interface StaffRow {
  userId: string
  fullName: string
  isActive: boolean
}

interface DocumentProjection {
  id: string
  expiresOn: string
  uploadedAt: string
  mimeType: string
  fileSize: number
}

interface DocumentSlot {
  documentType: DocumentType
  status: 'missing' | 'valid' | 'expiring_soon' | 'expires_today' | 'expired'
  document: DocumentProjection | null
}

interface StaffFile {
  staff: { userId: string; fullName: string; isActive: boolean }
  asOfDate: string
  timeZone: string
  documents: DocumentSlot[]
}

const STATUS_STYLES: Record<DocumentSlot['status'], string> = {
  missing: 'bg-pp-surface-2 text-pp-fg-soft',
  valid: 'bg-pp-success-soft text-pp-success',
  expiring_soon: 'bg-pp-warning-soft text-pp-warning',
  expires_today: 'bg-pp-danger-soft text-pp-danger',
  expired: 'bg-pp-danger-soft text-pp-danger',
}

export default function StaffFile() {
  const t = useTranslations('staff.documents')

  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<'active' | 'inactive' | 'all'>('active')
  const [staff, setStaff] = useState<StaffRow[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [file, setFile] = useState<StaffFile | null>(null)
  const [fileLoading, setFileLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // The state of the upload form, per type of document.
  const [expiresOn, setExpiresOn] = useState<Record<string, string>>({})
  const [uploading, setUploading] = useState<string | null>(null)
  const [downloading, setDownloading] = useState<string | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)

  // The confirmation that the screen asks for before a renewal or a removal.
  const [pending, setPending] = useState<{
    documentType: string
    action: 'replace' | 'remove'
  } | null>(null)

  const loadStaff = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({ search, status, page: '1', pageSize: '25' })
      const response = await fetch(`/api/hr/staff-documents?${params.toString()}`)
      const body = await response.json()
      if (!response.ok) {
        setError(body.code ?? body.reason ?? 'INTERNAL_ERROR')
        setStaff([])
        return
      }
      setStaff(body.data ?? [])
    } catch {
      setError('INTERNAL_ERROR')
    } finally {
      setLoading(false)
    }
  }, [search, status])

  useEffect(() => {
    void loadStaff()
  }, [loadStaff])

  const loadFile = useCallback(async (userId: string) => {
    setFileLoading(true)
    setError(null)
    try {
      const response = await fetch(`/api/hr/staff-documents/${userId}`)
      const body = await response.json()
      if (!response.ok) {
        setError(body.code ?? body.reason ?? 'INTERNAL_ERROR')
        setFile(null)
        return
      }
      setFile(body)
    } catch {
      setError('INTERNAL_ERROR')
    } finally {
      setFileLoading(false)
    }
  }, [])

  const upload = useCallback(
    async (slot: DocumentSlot) => {
      if (!file) return
      const input = document.getElementById(`file-${slot.documentType}`) as HTMLInputElement | null
      const chosen = input?.files?.[0]
      if (!chosen) {
        setError('VALIDATION_ERROR')
        return
      }

      setUploading(slot.documentType)
      setError(null)
      try {
        const form = new FormData()
        form.set('documentType', slot.documentType)
        form.set('expiresOn', expiresOn[slot.documentType] ?? '')
        form.set('file', chosen)

        // A renewal names the revision it replaces and asks for its
        // confirmation: the server refuses a renewal without the two.
        if (slot.document) {
          form.set('expectedDocumentId', slot.document.id)
          form.set('confirmReplacement', 'true')
        }

        const response = await fetch(
          `/api/hr/staff-documents/${file!.staff.userId}/upload`,
          { method: 'POST', body: form },
        )
        const body = await response.json()
        if (!response.ok) {
          const code = body.code ?? body.reason ?? 'INTERNAL_ERROR'
          // Somebody else changed the document: the screen shows the state
          // that the server answers now, not the state it remembers. The
          // message of the conflict stays after the reload.
          if (code === 'DOCUMENT_CONFLICT') {
            await loadFile(file!.staff.userId)
          }
          setError(code)
          return
        }
        toast.success(
          body.operation === 'replaced' ? t('messages.replaced') : t('messages.filed'),
        )
        await loadFile(file!.staff.userId)
      } catch {
        setError('INTERNAL_ERROR')
      } finally {
        setUploading(null)
      }
    },
    [expiresOn, file, loadFile, t],
  )

  /**
   * Removes the current revision of a document of the file.
   *
   * The screen asks for the explicit confirmation of the person, and it
   * sends it to the server with the request: the server refuses a removal
   * without it.
   */
  const remove = useCallback(
    async (slot: DocumentSlot) => {
      if (!file || !slot.document) return

      setRemoving(slot.documentType)
      setError(null)
      try {
        const response = await fetch(
          `/api/hr/staff-documents/${file.staff.userId}/${slot.document.id}`,
          {
            method: 'DELETE',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ confirm: true }),
          },
        )

        if (!response.ok) {
          const body = await response.json().catch(() => ({}))
          const code = body.code ?? body.reason ?? 'INTERNAL_ERROR'
          if (code === 'DOCUMENT_CONFLICT') {
            await loadFile(file.staff.userId)
          }
          setError(code)
          return
        }

        toast.success(t('messages.removed'))
        await loadFile(file.staff.userId)
      } catch {
        setError('INTERNAL_ERROR')
      } finally {
        setRemoving(null)
      }
    },
    [file, loadFile, t],
  )

  /**
   * Downloads a document through the protected endpoint of the station.
   *
   * The screen never builds a public URL and never hands out a key: it asks
   * the application for the bytes and offers them to the browser with the name
   * that the server generated. A refusal of the server is shown with its own
   * message, so a person whose access was revoked reads why the download did
   * not happen.
   */
  const download = useCallback(
    async (slot: DocumentSlot) => {
      if (!file || !slot.document) return

      setDownloading(slot.documentType)
      setError(null)
      try {
        const response = await fetch(
          `/api/hr/staff-documents/${file.staff.userId}/${slot.document.id}/download`,
        )
        if (!response.ok) {
          const body = await response.json().catch(() => ({}))
          setError(body.code ?? body.reason ?? 'INTERNAL_ERROR')
          return
        }

        const blob = await response.blob()
        const disposition = response.headers.get('content-disposition') ?? ''
        const match = /filename="([^"]+)"/.exec(disposition)
        const name = match ? match[1] : slot.documentType

        const url = URL.createObjectURL(blob)
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = name
        document.body.appendChild(anchor)
        anchor.click()
        anchor.remove()
        URL.revokeObjectURL(url)
      } catch {
        setError('INTERNAL_ERROR')
      } finally {
        setDownloading(null)
      }
    },
    [file],
  )

  const errorMessage = useMemo(() => {
    if (!error) return null
    if (error === 'COMPANY_SCOPE_REQUIRED') return t('messages.scopeRequired')
    if (error === 'UNAUTHORIZED' || error === 'COMPANY_ACCESS_DENIED') {
      return t('messages.unauthorized')
    }
    if (error === 'PERMISSION_NOT_HELD' || error === 'MODULE_DISABLED') {
      return t('messages.unauthorized')
    }
    if (error === 'FEATURE_UNAVAILABLE') return t('messages.unavailable')
    if (error === 'VALIDATION_ERROR') return t('messages.validationFailed')
    if (error === 'DOCUMENT_UNAVAILABLE') return t('messages.documentUnavailable')
    if (error === 'DOCUMENT_CONFLICT') return t('messages.conflict')
    if (error === 'FOREIGN_FILE_DEPENDENCIES') return t('messages.foreignDependencies')
    return t('messages.loadFailed')
  }, [error, t])

  return (
    <div className="flex flex-col gap-4" data-testid="staff-file">
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold text-pp-fg">{t('title')}</h1>
        <p className="text-sm text-pp-fg-soft">{t('subtitle')}</p>
      </header>

      {errorMessage ? (
        <p role="alert" className="text-sm text-pp-danger">
          {errorMessage}
        </p>
      ) : null}

      <div className="flex flex-col gap-3 md:flex-row md:items-end">
        <label className="flex flex-col gap-1 text-sm text-pp-fg-soft">
          {t('staffMember')}
          <Input
            value={search}
            onValueChange={(value) => setSearch(String(value ?? ''))}
            placeholder={t('searchPlaceholder')}
            aria-label={t('searchPlaceholder')}
          />
        </label>
        {/*
          The state filter is a native select: the ui-sdk select opens a popup
          that the shell of the product does not mount yet, and a company screen
          must not depend on a container that may be missing.
        */}
        <label className="flex flex-col gap-1 text-sm text-pp-fg-soft">
          {t('staffMember')}
          <select
            value={status}
            onChange={(event) =>
              setStatus(event.target.value as 'active' | 'inactive' | 'all')
            }
            aria-label={t('staffMember')}
            className="h-10 rounded border border-pp-border bg-pp-surface px-2 text-pp-fg"
          >
            <option value="active">{t('active')}</option>
            <option value="inactive">{t('inactive')}</option>
            <option value="all">{t('allStatuses')}</option>
          </select>
        </label>
      </div>

      <div className="flex flex-col gap-2">
        {loading ? <p className="text-sm text-pp-fg-soft">{t('loading')}</p> : null}
        {!loading && staff.length === 0 ? (
          <p className="text-sm text-pp-fg-soft">{t('emptyStaff')}</p>
        ) : null}
        <ul className="flex flex-col gap-1">
          {staff.map((row) => (
            <li key={row.userId}>
              <button
                type="button"
                onClick={() => {
                  setSelectedId(row.userId)
                  void loadFile(row.userId)
                }}
                aria-pressed={selectedId === row.userId}
                className={`flex min-h-[44px] w-full items-center justify-between rounded border px-3 py-2 text-start text-sm ${
                  selectedId === row.userId
                    ? 'border-pp-primary bg-pp-primary-soft text-pp-fg'
                    : 'border-pp-border bg-pp-surface text-pp-fg'
                }`}
              >
                <span>{row.fullName}</span>
                <span className="text-xs text-pp-fg-soft">
                  {row.isActive ? t('active') : t('inactive')}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>

      {fileLoading ? <p className="text-sm text-pp-fg-soft">{t('loading')}</p> : null}

      {file ? (
        <section className="flex flex-col gap-3" aria-label={file.staff.fullName}>
          <h2 className="text-base font-semibold text-pp-fg">{file.staff.fullName}</h2>
          <p className="text-xs text-pp-fg-soft">
            {t('asOf', { date: file.asOfDate })}
          </p>

          {file.documents.map((slot) => (
            <article
              key={slot.documentType}
              className="flex flex-col gap-2 rounded border border-pp-border bg-pp-surface p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-medium text-pp-fg">
                  {t(`types.${slot.documentType}`)}
                </h3>
                <span
                  className={`rounded px-2 py-1 text-xs ${STATUS_STYLES[slot.status]}`}
                >
                  {t(`statuses.${slot.status}`)}
                </span>
              </div>

              {slot.document ? (
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      void download(slot)
                    }}
                    disabled={downloading !== null}
                    className="inline-flex min-h-[44px] items-center text-sm text-pp-primary underline disabled:opacity-60"
                  >
                    {t('download')}
                  </button>

                  {/*
                    The removal of a document stays available for a member of
                    the staff who left the company: the permission of the
                    station decides, not the state of the person.
                  */}
                  <button
                    type="button"
                    onClick={() =>
                      setPending({ documentType: slot.documentType, action: 'remove' })
                    }
                    disabled={removing !== null}
                    className="inline-flex min-h-[44px] items-center text-sm text-pp-danger underline disabled:opacity-60"
                  >
                    {t('messages.remove')}
                  </button>
                </div>
              ) : null}

              {slot.document ? (
                <dl className="grid grid-cols-2 gap-1 text-xs text-pp-fg-soft">
                  <dt>{t('expiresOn')}</dt>
                  <dd className="text-pp-fg">{slot.document.expiresOn}</dd>
                  <dt>{t('uploadedAt')}</dt>
                  <dd className="text-pp-fg">{slot.document.uploadedAt.slice(0, 10)}</dd>
                  <dt>{t('fileSize')}</dt>
                  <dd className="text-pp-fg">{slot.document.fileSize}</dd>
                </dl>
              ) : null}

              {file.staff.isActive ? null : (
                <p className="text-xs text-pp-fg-soft">{t('messages.inactiveStaff')}</p>
              )}

              {file.staff.isActive ? (
              <div className="flex flex-wrap items-end gap-2">
                <label className="flex flex-col gap-1 text-xs text-pp-fg-soft">
                  {t('expiresOn')}
                  <Input
                    type="date"
                    value={expiresOn[slot.documentType] ?? ''}
                    onValueChange={(value) =>
                      setExpiresOn((current) => ({
                        ...current,
                        [slot.documentType]: String(value ?? ''),
                      }))
                    }
                    aria-label={t('expiresOn')}
                  />
                </label>

                {/*
                  The file picker is a native input: the form of the station
                  submits the file itself, and a native picker is the one
                  control every browser of the salon opens the same way.
                */}
                <input
                  id={`file-${slot.documentType}`}
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png"
                  aria-label={t('chooseFile')}
                  className="h-10 text-xs text-pp-fg"
                />

                <Button
                  onClick={async () => {
                    // A renewal asks for its confirmation first: the screen
                    // never replaces a revision without asking the person.
                    if (slot.document) {
                      setPending({ documentType: slot.documentType, action: 'replace' })
                      return
                    }
                    await upload(slot)
                  }}
                  disabled={uploading !== null}
                >
                  {slot.document ? t('replace') : t('submit')}
                </Button>
              </div>
              ) : null}

              {/*
                The confirmation is shown inside the slot, as a dialog that
                the person can read and cancel: the screen never depends on a
                popup host that the shell of the product may not mount.
              */}
              {pending && pending.documentType === slot.documentType ? (
                <div
                  role="dialog"
                  aria-label={
                    pending.action === 'remove'
                      ? t('messages.removeTitle')
                      : t('messages.replaceTitle')
                  }
                  className="flex flex-col gap-2 rounded border border-pp-border bg-pp-surface-2 p-3"
                >
                  <p className="text-sm text-pp-fg">
                    {pending.action === 'remove'
                      ? t('messages.removeQuestion')
                      : t('messages.replaceQuestion')}
                  </p>
                  <div className="flex flex-wrap items-center gap-3">
                    <Button
                      onClick={async () => {
                        const action = pending.action
                        setPending(null)
                        if (action === 'remove') {
                          await remove(slot)
                        } else {
                          await upload(slot)
                        }
                      }}
                      disabled={removing !== null || uploading !== null}
                    >
                      {t('messages.confirm')}
                    </Button>
                    <button
                      type="button"
                      onClick={() => setPending(null)}
                      className="inline-flex min-h-[44px] items-center text-sm text-pp-fg-soft underline"
                    >
                      {t('messages.cancel')}
                    </button>
                  </div>
                </div>
              ) : null}
            </article>
          ))}
        </section>
      ) : null}
    </div>
  )
}
