'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Button } from '@ui-sdk/react/button'
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@ui-sdk/react/dialog'
import { Input } from '@ui-sdk/react/input'
import { Pagination } from '@/components/ui/pagination'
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

/**
 * The detail the server answered belongs to the member that was requested:
 * a payload of another member is not a detail of this selection.
 */
function isStaffFileOf(body: unknown, userId: string): body is StaffFile {
  if (!body || typeof body !== 'object') return false
  const candidate = body as { staff?: { userId?: unknown }; documents?: unknown }
  return (
    !!candidate.staff &&
    typeof candidate.staff === 'object' &&
    candidate.staff.userId === userId &&
    Array.isArray(candidate.documents)
  )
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
  // The notice of the selection of the staff and the notice of the selected
  // member keep their own owner: a detail answer never hides a list refusal.
  const [listError, setListError] = useState<string | null>(null)
  const [selectionError, setSelectionError] = useState<string | null>(null)

  // The selected member and the lifetime of that selection: a new member or
  // a definitive refusal advances the generation, so reads and operations
  // that captured the earlier lifetime can no longer write.
  const selectionRef = useRef<{ id: string | null; generation: number }>({
    id: null,
    generation: 0,
  })
  const detailRequestRef = useRef(0)
  const downloadRequestRef = useRef(0)
  // The list read that owns the loading, rows and notice: an older answer
  // that settles after a newer read was issued changes nothing.
  const listRequestRef = useRef(0)
  const mountedRef = useRef(false)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      detailRequestRef.current += 1
    }
  }, [])

  const isCurrentSelection = useCallback((userId: string, generation: number) => {
    const current = selectionRef.current
    return mountedRef.current && current.id === userId && current.generation === generation
  }, [])

  // One retirement rule for the refusal of the list and the refusal of the
  // detail: the detail, any published selection notice, the local drafts, the
  // picker and the confirmation leave the screen at once and the lifetime
  // advances. Returns the new generation, which only the refusing request may
  // use for its own notice once its optional message body arrives.
  const retireSelection = useCallback(() => {
    selectionRef.current = {
      id: selectionRef.current.id,
      generation: selectionRef.current.generation + 1,
    }
    setFile(null)
    setSelectionError(null)
    setPending(null)
    setExpiresOn({})
    downloadRequestRef.current += 1
    setDownloading(null)
    return selectionRef.current.generation
  }, [])

  // The pages of the selection of the staff: the server answers the page it
  // read and the size of the page, and the screen shows them as they are.
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [pagination, setPagination] = useState({
    page: 1,
    pageSize: 25,
    total: 0,
    totalPages: 0,
  })

  // The state of the upload form, per type of document.
  const [expiresOn, setExpiresOn] = useState<Record<string, string>>({})
  const [uploading, setUploading] = useState<string | null>(null)
  const [downloading, setDownloading] = useState<string | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)

  /**
   * The confirmation that the screen asks for before a renewal or a removal.
   *
   * The confirmation names the member of the staff and the revision it acts
   * on: a change of member of the staff empties it, so a confirmation never
   * reaches the document of somebody else.
   */
  const [pending, setPending] = useState<{
    userId: string
    documentId: string
    documentType: DocumentType
    action: 'replace' | 'remove'
  } | null>(null)

  const loadStaff = useCallback(async () => {
    const request = listRequestRef.current + 1
    listRequestRef.current = request
    const ownsList = () => mountedRef.current && listRequestRef.current === request
    setLoading(true)
    setListError(null)
    try {
      const params = new URLSearchParams({
        search,
        status,
        page: String(page),
        pageSize: String(pageSize),
      })
      const response = await fetch(`/api/hr/staff-documents?${params.toString()}`)
      if (!ownsList()) return
      if (!response.ok) {
        // A definitive refusal acts on the status alone: it retires the
        // detail, the drafts, the confirmation and the rows even when the
        // body is absent; a transient list failure leaves them untouched.
        if (response.status < 500) {
          retireSelection()
          setStaff([])
          setPagination({ page: 1, pageSize, total: 0, totalPages: 0 })
        }
        const body = await response.json().catch(() => null)
        if (!ownsList()) return
        setListError(body?.code ?? body?.reason ?? 'INTERNAL_ERROR')
        return
      }
      const body = await response.json()
      if (!ownsList()) return
      setStaff(body.data ?? [])
      if (body.pagination) {
        setPagination({
          page: body.pagination.page ?? page,
          pageSize: body.pagination.pageSize ?? pageSize,
          total: body.pagination.total ?? 0,
          totalPages: body.pagination.totalPages ?? 0,
        })
      }
    } catch {
      if (!ownsList()) return
      setListError('INTERNAL_ERROR')
    } finally {
      if (ownsList()) setLoading(false)
    }
  }, [search, status, page, pageSize, retireSelection])

  useEffect(() => {
    void loadStaff()
  }, [loadStaff])

  const loadFile = useCallback(async (userId: string, generation: number) => {
    if (!isCurrentSelection(userId, generation)) return
    const request = detailRequestRef.current + 1
    detailRequestRef.current = request
    setFileLoading(true)
    setSelectionError(null)
    // The latest request alone owns its loading finalizer; only the same
    // request still within its original selection lifetime may retire or
    // update the selection.
    const ownsRequest = () => mountedRef.current && detailRequestRef.current === request
    const ownsSelection = (expectedGeneration = generation) =>
      ownsRequest() && isCurrentSelection(userId, expectedGeneration)
    try {
      const response = await fetch(`/api/hr/staff-documents/${userId}`)
      // The status decides the refusal before the optional body is read.
      const transient = response.status >= 500
      const refused = !response.ok && !transient
      let refusalGeneration = 0
      if (refused) {
        refusalGeneration = ownsSelection() ? retireSelection() : 0
      }
      let body: unknown = null
      let parsed = false
      try {
        body = await response.json()
        parsed = true
      } catch {
        parsed = false
      }
      if (!refused) {
        if (!ownsSelection()) return
        if (!parsed) {
          // An unreadable body is no usable answer: only a transient
          // server failure keeps the shown detail and the local drafts.
          if (!transient) retireSelection()
          setSelectionError('INTERNAL_ERROR')
          return
        }
        if (!response.ok) {
          const record = (body && typeof body === 'object' ? body : {}) as {
            code?: string
            reason?: string
          }
          setSelectionError(record.code ?? record.reason ?? 'INTERNAL_ERROR')
          return
        }
        if (!isStaffFileOf(body, userId)) {
          retireSelection()
          setSelectionError('INTERNAL_ERROR')
          return
        }
        setFile(body)
        return
      }
      // A refusal publishes only into the lifetime it retired: a later
      // deliberate recovery or newer read owns the screen and this notice
      // is dropped.
      if (!refusalGeneration || !ownsSelection(refusalGeneration)) {
        return
      }
      const record = (parsed && body && typeof body === 'object' ? body : {}) as {
        code?: string
        reason?: string
      }
      setSelectionError(record.code ?? record.reason ?? 'INTERNAL_ERROR')
    } catch {
      if (!ownsSelection()) return
      setSelectionError('INTERNAL_ERROR')
    } finally {
      if (ownsRequest()) setFileLoading(false)
    }
  }, [isCurrentSelection, retireSelection])

  const upload = useCallback(
    async (target: {
      userId: string
      documentType: DocumentType
      expectedDocumentId?: string
    }) => {
      const input = document.getElementById(`file-${target.documentType}`) as HTMLInputElement | null
      const chosen = input?.files?.[0]
      if (!chosen) {
        setSelectionError('VALIDATION_ERROR')
        return
      }

      const generation = selectionRef.current.generation
      setUploading(target.documentType)
      setSelectionError(null)
      try {
        const form = new FormData()
        form.set('documentType', target.documentType)
        form.set('expiresOn', expiresOn[target.documentType] ?? '')
        form.set('file', chosen)

        // A renewal names the revision it replaces and asks for its
        // confirmation: the server refuses a renewal without the two.
        if (target.expectedDocumentId) {
          form.set('expectedDocumentId', target.expectedDocumentId)
          form.set('confirmReplacement', 'true')
        }

        const response = await fetch(
          `/api/hr/staff-documents/${target.userId}/upload`,
          { method: 'POST', body: form },
        )
        const body = await response.json()
        if (!response.ok) {
          const code = body.code ?? body.reason ?? 'INTERNAL_ERROR'
          // Somebody else changed the document: the screen shows the state
          // that the server answers now, not the state it remembers. The
          // message of the conflict stays after the reload.
          if (code === 'DOCUMENT_CONFLICT') {
            await loadFile(target.userId, generation)
          }
          if (isCurrentSelection(target.userId, generation)) setSelectionError(code)
          return
        }
        if (!isCurrentSelection(target.userId, generation)) return
        toast.success(
          body.operation === 'replaced' ? t('messages.replaced') : t('messages.filed'),
        )
        await loadFile(target.userId, generation)
      } catch {
        if (isCurrentSelection(target.userId, generation)) setSelectionError('INTERNAL_ERROR')
      } finally {
        if (mountedRef.current) setUploading(null)
      }
    },
    [expiresOn, isCurrentSelection, loadFile, t],
  )

  /**
   * Removes the current revision of a document of the file.
   *
   * The screen asks for the explicit confirmation of the person, and it
   * sends it to the server with the request: the server refuses a removal
   * without it.
   */
  const remove = useCallback(
    async (target: {
      userId: string
      documentType: DocumentType
      documentId: string
    }) => {
      const generation = selectionRef.current.generation
      setRemoving(target.documentType)
      setSelectionError(null)
      try {
        const response = await fetch(
          `/api/hr/staff-documents/${target.userId}/${target.documentId}`,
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
            await loadFile(target.userId, generation)
          }
          if (isCurrentSelection(target.userId, generation)) setSelectionError(code)
          return
        }

        if (!isCurrentSelection(target.userId, generation)) return
        toast.success(t('messages.removed'))
        await loadFile(target.userId, generation)
      } catch {
        if (isCurrentSelection(target.userId, generation)) setSelectionError('INTERNAL_ERROR')
      } finally {
        if (mountedRef.current) setRemoving(null)
      }
    },
    [isCurrentSelection, loadFile, t],
  )

  /**
   * The confirmation acts on the document it names: the member of the staff
   * and the revision come from the confirmation, never from the screen that
   * is on the display now.
   */
  const confirmPending = useCallback(async () => {
    const current = pending
    if (!current) return
    // The confirmation acts only for the member that is selected now: the
    // dialog of a former member is never confirmed on another one.
    if (selectionRef.current.id !== current.userId) {
      setPending(null)
      return
    }
    setPending(null)

    if (current.action === 'remove') {
      await remove({
        userId: current.userId,
        documentType: current.documentType,
        documentId: current.documentId,
      })
      return
    }

    await upload({
      userId: current.userId,
      documentType: current.documentType,
      expectedDocumentId: current.documentId,
    })
  }, [pending, remove, upload])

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

      const userId = file.staff.userId
      const generation = selectionRef.current.generation
      const request = ++downloadRequestRef.current
      setDownloading(slot.documentType)
      setSelectionError(null)
      try {
        const response = await fetch(
          `/api/hr/staff-documents/${userId}/${slot.document.id}/download`,
        )
        if (!response.ok) {
          const body = await response.json().catch(() => ({}))
          if (isCurrentSelection(userId, generation)) {
            setSelectionError(body.code ?? body.reason ?? 'INTERNAL_ERROR')
          }
          return
        }

        if (!isCurrentSelection(userId, generation)) return
        const blob = await response.blob()
        if (!isCurrentSelection(userId, generation)) return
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
        if (isCurrentSelection(userId, generation)) setSelectionError('INTERNAL_ERROR')
      } finally {
        if (mountedRef.current && downloadRequestRef.current === request) setDownloading(null)
      }
    },
    [file, isCurrentSelection],
  )

  const translateError = useCallback(
    (error: string) => {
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
      if (error === 'INVALID_EXPIRY_DATE') return t('messages.invalidExpiryDate')
      if (error === 'INVALID_DOCUMENT_TYPE') return t('messages.invalidDocumentType')
      if (error === 'INVALID_FILE_TYPE') return t('messages.invalidFileType')
      if (error === 'FILE_TYPE_MISMATCH') return t('messages.fileTypeMismatch')
      if (error === 'EMPTY_FILE') return t('messages.emptyFile')
      if (error === 'FILE_TOO_LARGE') return t('messages.fileTooLarge')
      if (error === 'STORAGE_LIMIT') return t('messages.storageLimit')
      if (error === 'STORAGE_UNAVAILABLE') return t('messages.storageUnavailable')
      if (error === 'STAFF_INACTIVE') return t('messages.staffInactive')
      return t('messages.loadFailed')
    },
    [t],
  )

  // The refusal of the selection keeps its own alert: a later detail notice
  // never hides why the list is empty.
  const listMessage = listError ? translateError(listError) : null
  const selectionMessage = selectionError ? translateError(selectionError) : null

  // The detail on the screen is shown only when it is the detail of the
  // member that is selected now.
  const shownFile = file !== null && selectedId !== null && file.staff.userId === selectedId ? file : null

  function formatFileSize(bytes: number) {
    if (bytes < 1024) return `${bytes} ${t('sizeUnits.bytes')}`
    const kb = bytes / 1024
    if (kb < 1023.95) {
      return `${kb.toFixed(1).replace(/\.0$/, '')} ${t('sizeUnits.kb')}`
    }
    const mb = bytes / (1024 * 1024)
    return `${mb.toFixed(1).replace(/\.0$/, '')} ${t('sizeUnits.mb')}`
  }

  return (
    <div className="flex flex-col gap-4" data-testid="staff-file">
      <header className="flex flex-col gap-1">
        <h1 className="text-xl font-semibold text-pp-fg">{t('title')}</h1>
        <p className="text-sm text-pp-fg-soft">{t('subtitle')}</p>
      </header>

      {listMessage ? (
        <p role="alert" className="text-sm text-pp-danger">
          {listMessage}
        </p>
      ) : null}
      {selectionMessage && selectionMessage !== listMessage ? (
        <p role="alert" className="text-sm text-pp-danger">
          {selectionMessage}
        </p>
      ) : null}

      <div className="flex flex-col gap-3 md:flex-row md:items-end">
        <label className="flex flex-col gap-1 text-sm text-pp-fg-soft">
          {t('staffMember')}
          <Input
            value={search}
            onValueChange={(value) => {
              setSearch(String(value ?? ''))
              // A new search starts at the first page: the pages of the
              // former search are pages of another list.
              setPage(1)
            }}
            placeholder={t('searchPlaceholder')}
            aria-label={t('searchPlaceholder')}
            className="min-h-[44px] min-w-[44px]"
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
            onChange={(event) => {
              setStatus(event.target.value as 'active' | 'inactive' | 'all')
              setPage(1)
            }}
            aria-label={t('staffMember')}
            className="min-h-[44px] min-w-[44px] rounded border border-pp-border bg-pp-surface px-2 text-pp-fg"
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
                  const previous = selectionRef.current
                  if (previous.id === row.userId) {
                    // Pressing the selected member again repeats its read:
                    // it does not clear the detail or the form on the screen.
                    void loadFile(row.userId, previous.generation)
                    return
                  }
                  selectionRef.current = {
                    id: row.userId,
                    generation: previous.generation + 1,
                  }
                  // Earlier reads belong to the former selection from now on,
                  // and the detail of the former member leaves the screen.
                  detailRequestRef.current += 1
                  downloadRequestRef.current += 1
                  setDownloading(null)
                  setSelectedId(row.userId)
                  setFile(null)
                  setSelectionError(null)
                  setPending(null)
                  setExpiresOn({})
                  setFileLoading(true)
                  void loadFile(row.userId, previous.generation + 1)
                }}
                aria-pressed={selectedId === row.userId}
                className={`flex min-h-[44px] min-w-[44px] w-full items-center justify-between rounded border px-3 py-2 text-start text-sm ${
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

        {/*
          The pager of the selection: the pages after the first one are
          part of the screen, and the server answers the page it read.
        */}
        <Pagination
          page={pagination.page}
          pageSize={pagination.pageSize}
          total={pagination.total}
          totalPages={pagination.totalPages}
          onPageChange={(nextPage) => setPage(nextPage)}
          onPageSizeChange={(nextSize) => {
            setPageSize(nextSize)
            setPage(1)
          }}
          showPageSize={false}
        />
      </div>

      {fileLoading ? <p className="text-sm text-pp-fg-soft">{t('loading')}</p> : null}

      {shownFile ? (
        <section className="flex flex-col gap-3" aria-label={shownFile.staff.fullName}>
          <h2 className="text-base font-semibold text-pp-fg">{shownFile.staff.fullName}</h2>
          <p className="text-xs text-pp-fg-soft">
            {t('asOf', { date: shownFile.asOfDate })}
          </p>

          {shownFile.documents.map((slot) => (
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
                    className="inline-flex min-h-[44px] min-w-[44px] items-center text-sm text-pp-primary underline disabled:opacity-60"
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
                    onClick={() => {
                      // The revision is read here, in the press of the
                      // button: the confirmation names the revision that
                      // is on the screen.
                      const documentId = slot.document?.id
                      if (!documentId) return
                      setPending({
                        userId: shownFile.staff.userId,
                        documentId,
                        documentType: slot.documentType,
                        action: 'remove',
                      })
                    }}
                    disabled={removing !== null}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center text-sm text-pp-danger underline disabled:opacity-60"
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
                  <dd className="text-pp-fg">{formatFileSize(slot.document.fileSize)}</dd>
                </dl>
              ) : null}

              {shownFile.staff.isActive ? null : (
                <p className="text-xs text-pp-fg-soft">{t('messages.inactiveStaff')}</p>
              )}

              {shownFile.staff.isActive ? (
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
                    className="min-h-[44px] min-w-[44px]"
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
                  className="min-h-[44px] min-w-[44px] max-w-full py-2 text-xs text-pp-fg"
                />

                <Button
                  className="min-h-[44px] min-w-[44px]"
                  onClick={async () => {
                    // A renewal asks for its confirmation first: the screen
                    // never replaces a revision without asking the person.
                    if (slot.document) {
                      setPending({
                        userId: shownFile.staff.userId,
                        documentId: slot.document.id,
                        documentType: slot.documentType,
                        action: 'replace',
                      })
                      return
                    }
                    await upload({
                      userId: shownFile.staff.userId,
                      documentType: slot.documentType,
                    })
                  }}
                  disabled={uploading !== null}
                >
                  {slot.document ? t('replace') : t('submit')}
                </Button>
              </div>
              ) : null}

            </article>
          ))}
        </section>
      ) : null}

      {/*
        The confirmation is a dialog of ui-sdk: it keeps the focus inside it,
        closes with Escape, and gives the focus back to the button that
        opened it.
      */}
      <Dialog
        open={pending !== null && shownFile !== null && pending.userId === shownFile.staff.userId}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setPending(null)
        }}
      >
        <DialogBackdrop className="fixed inset-0 z-50 bg-pp-fg/50" />
        <DialogContent className="fixed inset-0 z-50 m-auto h-fit w-[calc(100%-2rem)] max-w-md rounded border border-pp-border bg-pp-surface p-4 text-pp-fg shadow-pp-lg">
          <DialogTitle className="text-base font-semibold">
            {pending?.action === 'remove'
              ? t('messages.removeTitle')
              : t('messages.replaceTitle')}
          </DialogTitle>
          <DialogDescription className="mt-2 text-sm text-pp-fg-soft">
            {pending?.action === 'remove'
              ? t('messages.removeQuestion')
              : t('messages.replaceQuestion')}
          </DialogDescription>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <Button
              className="min-h-[44px] min-w-[44px]"
              onClick={() => {
                void confirmPending()
              }}
              disabled={removing !== null || uploading !== null}
            >
              {t('messages.confirm')}
            </Button>
            <button
              type="button"
              onClick={() => setPending(null)}
              className="inline-flex min-h-[44px] min-w-[44px] items-center text-sm text-pp-fg-soft underline"
            >
              {t('messages.cancel')}
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
