'use client'

import { useState, useEffect, useCallback, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import dynamic from 'next/dynamic'
import { useTranslations } from 'next-intl'
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogTitle,
} from '@ui-sdk/react/dialog'
import {
  X, ChevronLeft, ChevronRight, Download, ZoomIn, ZoomOut, RotateCw,
  FileText, Image as ImageIcon, FileSpreadsheet, Play, FileType2
} from 'lucide-react'
import { Button } from './button'

// Lazy-load heavy viewer components (zero impact on initial page load)
const ExcelViewer = dynamic(() => import('@/components/viewers/ExcelViewer'), {
  loading: () => <ViewerLoading messageKey="loadingSpreadsheet" />,
  ssr: false,
})

const DocxViewer = dynamic(() => import('@/components/viewers/DocxViewer'), {
  loading: () => <ViewerLoading messageKey="loadingDocument" />,
  ssr: false,
})

const VideoPlayer = dynamic(() => import('@/components/viewers/VideoPlayer'), {
  loading: () => <ViewerLoading messageKey="loadingVideo" />,
  ssr: false,
})

const TextViewer = dynamic(() => import('@/components/viewers/TextViewer'), {
  loading: () => <ViewerLoading messageKey="loadingText" />,
  ssr: false,
})

function ViewerLoading({
  messageKey,
}: {
  messageKey: 'loadingSpreadsheet' | 'loadingDocument' | 'loadingVideo' | 'loadingText'
}) {
  const t = useTranslations('ui')
  return (
    <div className="flex flex-col items-center justify-center text-pp-fg">
      <div className="w-10 h-10 border-4 border-pp-border border-t-pp-fg rounded-full animate-spin mb-4" />
      <p className="text-sm text-pp-fg-muted">{t(`viewer.${messageKey}`)}</p>
    </div>
  )
}

type ViewerType = 'image' | 'pdf' | 'excel' | 'docx' | 'video' | 'csv' | 'text' | 'unsupported'

function getViewerType(fileType: string, fileName: string): ViewerType {
  if (fileType.startsWith('image/')) return 'image'
  if (fileType === 'application/pdf') return 'pdf'

  // Excel
  if (
    fileType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    fileType === 'application/vnd.ms-excel' ||
    fileName.endsWith('.xlsx') || fileName.endsWith('.xls')
  ) return 'excel'

  // Word (DOCX only - mammoth doesn't support .doc binary format)
  if (
    fileType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    fileType === 'application/msword' ||
    fileName.endsWith('.docx') || fileName.endsWith('.doc')
  ) return 'docx'

  // Video
  if (fileType.startsWith('video/') || fileName.endsWith('.mkv')) return 'video'

  // CSV
  if (fileType === 'text/csv' || fileName.endsWith('.csv')) return 'csv'

  // Plain text
  if (fileType === 'text/plain' || fileName.endsWith('.txt')) return 'text'

  return 'unsupported'
}

interface Attachment {
  id: string
  fileName: string
  fileType: string
  fileSize: number
  contentUrl: string
  thumbnailPath?: string | null
  category?: string | null
  description?: string | null
  createdAt: string
  uploadedByUser?: { fullName: string } | null
}

interface DocumentViewerProps {
  isOpen: boolean
  onClose: () => void
  attachments: Attachment[]
  initialIndex?: number
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleString()
}

function getHeaderIcon(viewerType: ViewerType) {
  switch (viewerType) {
    case 'image': return <ImageIcon size={20} className="text-pp-info" aria-hidden="true" />
    case 'pdf': return <FileText size={20} className="text-pp-danger" aria-hidden="true" />
    case 'excel': case 'csv': return <FileSpreadsheet size={20} className="text-pp-success" aria-hidden="true" />
    case 'docx': return <FileType2 size={20} className="text-pp-info" aria-hidden="true" />
    case 'video': return <Play size={20} className="text-pp-accent" aria-hidden="true" />
    case 'text': return <FileText size={20} className="text-pp-fg-muted" aria-hidden="true" />
    default: return <FileText size={20} className="text-pp-fg-muted" aria-hidden="true" />
  }
}

function getThumbnailIcon(attachment: Attachment) {
  const vt = getViewerType(attachment.fileType, attachment.fileName)
  switch (vt) {
    case 'excel': case 'csv': return <FileSpreadsheet size={24} className="text-pp-success" aria-hidden="true" />
    case 'docx': return <FileType2 size={24} className="text-pp-info" aria-hidden="true" />
    case 'video': return <Play size={24} className="text-pp-accent" aria-hidden="true" />
    case 'text': return <FileText size={24} className="text-pp-warning" aria-hidden="true" />
    default: return <FileText size={24} className="text-pp-fg-muted" aria-hidden="true" />
  }
}

export function DocumentViewer({ isOpen, onClose, attachments, initialIndex = 0 }: DocumentViewerProps) {
  const t = useTranslations('ui')
  const [currentIndex, setCurrentIndex] = useState(initialIndex)
  const [zoom, setZoom] = useState(1)
  const [rotation, setRotation] = useState(0)
  const [loading, setLoading] = useState(true)

  const currentAttachment = attachments[currentIndex]
  const viewerType = currentAttachment ? getViewerType(currentAttachment.fileType, currentAttachment.fileName) : 'unsupported'

  // Reset state when attachment changes
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setZoom(1); setRotation(0); setLoading(true) }, [currentIndex])

  // Reset index when attachments change or modal opens
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { if (isOpen) setCurrentIndex(initialIndex) }, [isOpen, initialIndex])

  const goToPrevious = useCallback(() => {
    if (currentIndex > 0) {
      setCurrentIndex(currentIndex - 1)
    }
  }, [currentIndex])

  const goToNext = useCallback(() => {
    if (currentIndex < attachments.length - 1) {
      setCurrentIndex(currentIndex + 1)
    }
  }, [currentIndex, attachments.length])

  const handleZoomIn = () => setZoom(prev => Math.min(prev + 0.25, 3))
  const handleZoomOut = () => setZoom(prev => Math.max(prev - 0.25, 0.5))

  // Keyboard navigation lives on the dialog popup: focus is trapped inside it, and
  // Escape is the SDK dialog's own dismissal, so nothing listens on window.
  const handleDialogKeyDown = useCallback((e: ReactKeyboardEvent<HTMLDivElement>) => {
    // Don't intercept Ctrl+F/Ctrl+C when sub-viewers handle them
    if (viewerType === 'excel' || viewerType === 'csv') {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    }

    const isRtl =
      getComputedStyle(e.currentTarget).direction === 'rtl' ||
      e.currentTarget.closest('[dir]')?.getAttribute('dir')?.toLowerCase() === 'rtl'

    switch (e.key) {
      case 'ArrowLeft':
        if (isRtl) goToNext()
        else goToPrevious()
        break
      case 'ArrowRight':
        if (isRtl) goToPrevious()
        else goToNext()
        break
      case '+':
      case '=':
        if (viewerType === 'image') handleZoomIn()
        break
      case '-':
        if (viewerType === 'image') handleZoomOut()
        break
    }
  }, [viewerType, goToPrevious, goToNext])

  const handleRotate = () => setRotation(prev => (prev + 90) % 360)

  const handleDownload = () => {
    if (currentAttachment) {
      const link = document.createElement('a')
      link.href = currentAttachment.contentUrl
      link.download = currentAttachment.fileName
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
    }
  }

  if (!isOpen || !currentAttachment) return null

  return (
    <Dialog
      open
      modal
      closeOnOutsidePress={false}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose()
      }}
    >
      <DialogBackdrop className="fixed inset-0 z-50 bg-[var(--pp-overlay)]" />
      <DialogContent
        onKeyDown={handleDialogKeyDown}
        className="fixed inset-0 z-50 m-0 p-0 gap-0 border-0 rounded-none w-[100dvw] h-[100dvh] max-w-none max-h-none flex flex-col bg-pp-surface text-pp-fg overflow-hidden"
      >
        {/* Header — below md: title + close share row one, the toolbar wraps onto row two */}
        <div className="flex flex-wrap items-center justify-between gap-2 p-4 bg-pp-surface-2 text-pp-fg flex-shrink-0">
          <div className="order-1 flex items-center gap-4 min-w-0 flex-1">
            {getHeaderIcon(viewerType)}
            <div className="min-w-0">
              <DialogTitle className="m-0 font-medium truncate text-pp-fg">
                {currentAttachment.fileName}
              </DialogTitle>
              <p className="text-sm text-pp-fg-muted truncate">
                {formatFileSize(currentAttachment.fileSize)}
                {currentAttachment.uploadedByUser && ` • ${t('viewer.uploadedBy', { name: currentAttachment.uploadedByUser.fullName })}`}
                {currentAttachment.createdAt && ` • ${formatDate(currentAttachment.createdAt)}`}
              </p>
            </div>
          </div>

          <div className="order-3 md:order-2 w-full md:w-auto flex items-center gap-2 flex-wrap justify-end">
            {/* Zoom controls (for images only) */}
            {viewerType === 'image' && (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={handleZoomOut}
                  aria-label={t('viewer.zoomOut')}
                  title={t('viewer.zoomOutShortcut')}
                  className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 text-pp-fg hover:bg-pp-surface-3"
                >
                  <ZoomOut size={20} aria-hidden="true" />
                </Button>
                <span className="text-sm min-w-[4rem] text-center">{Math.round(zoom * 100)}%</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={handleZoomIn}
                  aria-label={t('viewer.zoomIn')}
                  title={t('viewer.zoomInShortcut')}
                  className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 text-pp-fg hover:bg-pp-surface-3"
                >
                  <ZoomIn size={20} aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={handleRotate}
                  aria-label={t('viewer.rotate')}
                  title={t('viewer.rotate')}
                  className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 text-pp-fg hover:bg-pp-surface-3"
                >
                  <RotateCw size={20} aria-hidden="true" />
                </Button>
                <div className="w-px h-6 bg-pp-border mx-2" />
              </>
            )}

            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={handleDownload}
              aria-label={t('viewer.download')}
              title={t('viewer.download')}
              className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 text-pp-fg hover:bg-pp-surface-3"
            >
              <Download size={20} aria-hidden="true" />
            </Button>

          </div>

          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => onClose()}
            aria-label={t('viewer.close')}
            title={t('viewer.closeShortcut')}
            className="order-2 md:order-3 min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 ms-2 text-pp-fg hover:bg-pp-surface-3"
          >
            <X size={24} aria-hidden="true" />
          </Button>
        </div>

        {/* Content area */}
        <div className="flex-1 relative overflow-hidden flex items-center justify-center">
          {/* Navigation arrows */}
          {attachments.length > 1 && (
            <>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={goToPrevious}
                disabled={currentIndex === 0}
                aria-label={t('viewer.previous')}
                className="absolute start-4 top-1/2 -translate-y-1/2 p-3 h-auto w-auto rounded-full bg-pp-surface-3 text-pp-fg hover:bg-pp-surface-2 transition z-20"
              >
                <ChevronLeft size={32} aria-hidden="true" className="rtl:-scale-x-100" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={goToNext}
                disabled={currentIndex === attachments.length - 1}
                aria-label={t('viewer.next')}
                className="absolute end-4 top-1/2 -translate-y-1/2 p-3 h-auto w-auto rounded-full bg-pp-surface-3 text-pp-fg hover:bg-pp-surface-2 transition z-20"
              >
                <ChevronRight size={32} aria-hidden="true" className="rtl:-scale-x-100" />
              </Button>
            </>
          )}

          {/* Image viewer — progressive: thumbnail first, then full image */}
          {viewerType === 'image' && (
            <div className="w-full h-full flex items-center justify-center overflow-auto p-4">
              {loading && currentAttachment.thumbnailPath && (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={currentAttachment.thumbnailPath}
                  alt={currentAttachment.fileName}
                  className="max-w-full max-h-full object-contain transition-transform duration-200"
                  style={{
                    transform: `scale(${zoom}) rotate(${rotation}deg)`,
                  }}
                  draggable={false}
                />
              )}
              {loading && !currentAttachment.thumbnailPath && (
                <div className="absolute inset-0 flex items-center justify-center">
                  <div className="w-10 h-10 border-4 border-pp-border border-t-pp-fg rounded-full animate-spin" />
                </div>
              )}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={currentAttachment.contentUrl}
                alt={currentAttachment.fileName}
                onLoad={() => setLoading(false)}
                className="max-w-full max-h-full object-contain transition-transform duration-200"
                style={{
                  transform: `scale(${zoom}) rotate(${rotation}deg)`,
                  opacity: loading ? 0 : 1,
                  position: loading ? 'absolute' : 'relative',
                }}
                draggable={false}
              />
            </div>
          )}

          {/* PDF viewer */}
          {viewerType === 'pdf' && (
            <div className="w-full h-full flex items-center justify-center p-4">
              <iframe
                src={`${currentAttachment.contentUrl}#toolbar=1&navpanes=0`}
                className="w-full max-w-4xl h-full bg-pp-surface rounded shadow-pp-md"
                title={currentAttachment.fileName}
              />
            </div>
          )}

          {/* Excel viewer */}
          {viewerType === 'excel' && (
            <div className="w-full h-full p-2">
              <ExcelViewer
                contentUrl={currentAttachment.contentUrl}
                fileName={currentAttachment.fileName}
                fileType={currentAttachment.fileType}
              />
            </div>
          )}

          {/* Word document viewer */}
          {viewerType === 'docx' && (
            <DocxViewer
              contentUrl={currentAttachment.contentUrl}
              fileName={currentAttachment.fileName}
              fileType={currentAttachment.fileType}
            />
          )}

          {/* Video player */}
          {viewerType === 'video' && (
            <VideoPlayer
              contentUrl={currentAttachment.contentUrl}
              fileName={currentAttachment.fileName}
              fileType={currentAttachment.fileType}
            />
          )}

          {/* CSV viewer */}
          {viewerType === 'csv' && (
            <div className="w-full h-full">
              <TextViewer
                contentUrl={currentAttachment.contentUrl}
                fileName={currentAttachment.fileName}
                fileType={currentAttachment.fileType}
                mode="csv"
              />
            </div>
          )}

          {/* Text viewer */}
          {viewerType === 'text' && (
            <TextViewer
              contentUrl={currentAttachment.contentUrl}
              fileName={currentAttachment.fileName}
              fileType={currentAttachment.fileType}
              mode="text"
            />
          )}

          {/* Unsupported file type */}
          {viewerType === 'unsupported' && (
            <div className="text-center text-pp-fg">
              <FileText size={64} className="mx-auto mb-4 text-pp-fg-muted" aria-hidden="true" />
              <p className="text-lg mb-2">{t('viewer.unsupported')}</p>
              <p className="text-pp-fg-muted mb-4">{currentAttachment.fileType}</p>
              <Button
                type="button"
                onClick={handleDownload}
                className="min-h-[44px] xl:min-h-0 px-4 py-2"
              >
                {t('viewer.downloadFile')}
              </Button>
            </div>
          )}
        </div>

        {/* Footer - thumbnails */}
        {attachments.length > 1 && (
          <div className="p-4 bg-pp-surface-2 flex-shrink-0 overflow-x-auto">
            <div className="flex items-center gap-2 w-max mx-auto">
              {attachments.map((attachment, index) => {
                const isImg = attachment.fileType.startsWith('image/')
                return (
                  <Button
                    key={attachment.id}
                    type="button"
                    variant="ghost"
                    onClick={() => setCurrentIndex(index)}
                    aria-label={t('viewer.showAttachment', { fileName: attachment.fileName })}
                    aria-current={index === currentIndex ? 'true' : undefined}
                    className={`flex-shrink-0 w-16 h-16 p-0 rounded overflow-hidden border-2 transition ${
                      index === currentIndex
                        ? 'border-pp-accent ring-2 ring-pp-accent/50'
                        : 'border-transparent hover:border-pp-border-strong'
                    }`}
                  >
                    {isImg ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={attachment.thumbnailPath || attachment.contentUrl}
                        alt={attachment.fileName}
                        className="w-full h-full object-cover"
                        loading="lazy"
                        decoding="async"
                      />
                    ) : (
                      <div className="w-full h-full bg-pp-surface-3 flex items-center justify-center">
                        {getThumbnailIcon(attachment)}
                      </div>
                    )}
                  </Button>
                )
              })}
            </div>
            <p className="text-center text-pp-fg-muted text-sm mt-2">
              {t('viewer.pageOf', { current: currentIndex + 1, total: attachments.length })}
            </p>
          </div>
        )}

        {/* Category/Description info */}
        {(currentAttachment.category || currentAttachment.description) && (
          <div className="absolute bottom-24 inset-x-0 mx-auto w-fit max-w-md bg-pp-surface-3 text-pp-fg px-4 py-2 rounded text-center">
            {currentAttachment.category && (
              <span className="inline-block px-2 py-0.5 bg-pp-accent-soft text-pp-accent-soft-fg text-xs rounded me-2">
                {currentAttachment.category}
              </span>
            )}
            {currentAttachment.description && (
              <span className="text-sm">{currentAttachment.description}</span>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
