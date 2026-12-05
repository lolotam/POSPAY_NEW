'use client'

import { useState, useRef, useEffect, useLayoutEffect } from 'react'
import { useTranslations } from 'next-intl'
import {
  FileInput,
  FileInputDropzone,
  FileInputTrigger,
  createFileInputController,
} from '@ui-sdk/react/file-input'
import { Upload, X, Loader2, Image as ImageIcon, Crop } from 'lucide-react'
import { toast } from '@/components/ui/toast'
import { cn } from '@/lib/utils'

interface LogoUploadProps {
  /** Current logo URL (if any) */
  currentLogoUrl?: string | null
  /** Callback when logo is successfully uploaded */
  onLogoUploaded: (logoUrl: string) => void
  /** Callback when logo is removed */
  onLogoRemoved?: () => void
  /** Whether the upload is in progress */
  uploading?: boolean
  /** Maximum file size in MB */
  maxSizeMB?: number
  /** Whether to show remove button */
  showRemoveButton?: boolean
  /** Acceptable file types */
  accept?: string
  /** Auto-upload immediately after file selection (useful in setup wizards) */
  autoUpload?: boolean
}

export function LogoUpload({
  currentLogoUrl,
  onLogoUploaded,
  onLogoRemoved,
  uploading = false,
  maxSizeMB = 2,
  showRemoveButton = true,
  accept = 'image/png,image/jpeg,image/jpg,image/webp',
  autoUpload = false,
}: LogoUploadProps) {
  const t = useTranslations('ui')
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [fileInputController] = useState(() => createFileInputController())
  const rootRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)

  // Keep caller's `accept` on the hidden picker input while preserving MIME validation for drops
  useLayoutEffect(() => {
    const inputEl = rootRef.current?.querySelector('input[type="file"]')
    if (inputEl instanceof HTMLInputElement) {
      inputEl.accept = accept
    }
  }, [accept])

  // Set preview URL from current logo or selected file
  useEffect(() => {
    if (currentLogoUrl && !selectedFile) {
      setPreviewUrl(currentLogoUrl)
    } else if (selectedFile) {
      const url = URL.createObjectURL(selectedFile)
      setPreviewUrl(url)
      return () => URL.revokeObjectURL(url)
    } else {
      setPreviewUrl(null)
    }
  }, [currentLogoUrl, selectedFile])

  // Function to resize image on client side
  const resizeImage = (file: File): Promise<Blob> => {
    return new Promise((resolve, reject) => {
      const img = new Image()
      const canvas = canvasRef.current || document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      
      if (!ctx) {
        reject(new Error('Canvas context not available'))
        return
      }

      img.onload = () => {
        URL.revokeObjectURL(img.src)
        // Calculate new dimensions (max 500px on the longest side)
        const maxDimension = 500
        let width = img.width
        let height = img.height

        if (width > height && width > maxDimension) {
          height = (height * maxDimension) / width
          width = maxDimension
        } else if (height > maxDimension) {
          width = (width * maxDimension) / height
          height = maxDimension
        }

        canvas.width = Math.round(width)
        canvas.height = Math.round(height)

        // Draw resized image
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)

        // Convert to blob (quality param only applies to JPEG/WebP)
        const quality = ['image/jpeg', 'image/webp'].includes(file.type) ? 0.85 : undefined
        canvas.toBlob(
          (blob) => {
            if (blob) {
              resolve(blob)
            } else {
              reject(new Error('Failed to create blob'))
            }
          },
          file.type,
          quality
        )
      }

      img.onerror = () => {
        URL.revokeObjectURL(img.src)
        reject(new Error('Failed to load image'))
      }
      img.src = URL.createObjectURL(file)
    })
  }

  const uploadFile = async (file: File) => {
    const formData = new FormData()
    formData.append('logo', file)

    try {
      const response = await fetch('/api/settings/logo', {
        method: 'POST',
        body: formData,
      })

      if (!response.ok) {
        const error = await response.json()
        throw new Error(error.error || t('logoUpload.uploadHttpFailed'))
      }

      const data = await response.json()
      onLogoUploaded(data.logoUrl)
      setSelectedFile(null)
      toast.success(t('logoUpload.uploadSuccess'))
    } catch (error) {
      console.error('Logo upload error:', error)
      toast.error(error instanceof Error ? error.message : t('logoUpload.uploadFailed'))
    }
  }

  const handleFileSelect = async (files: readonly File[]) => {
    if (files.length === 0) return

    const file = files[0]

    // Validate file type
    const allowedTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp']
    if (!allowedTypes.includes(file.type)) {
      toast.error(t('logoUpload.invalidType'))
      return
    }

    // Validate file size
    const maxSizeBytes = maxSizeMB * 1024 * 1024
    let finalFile = file

    if (file.size > maxSizeBytes) {
      // For images larger than max size, try to resize
      try {
        const resizedBlob = await resizeImage(file)
        finalFile = new File([resizedBlob], file.name, {
          type: file.type,
          lastModified: Date.now(),
        })
      } catch (error) {
        console.error('Failed to resize image:', error)
        toast.error(t('logoUpload.fileTooLarge', { maxSizeMB }))
        return
      }
    }

    if (autoUpload) {
      setSelectedFile(finalFile)
      await uploadFile(finalFile)
    } else {
      setSelectedFile(finalFile)
    }
  }

  const handleUpload = async () => {
    if (!selectedFile) return
    await uploadFile(selectedFile)
  }

  const handleRemove = async () => {
    try {
      const response = await fetch('/api/settings/logo', {
        method: 'DELETE',
      })

      if (response.ok) {
        setSelectedFile(null)
        setPreviewUrl(null)
        onLogoRemoved?.()
        toast.success(t('logoUpload.removeSuccess'))
      } else {
        throw new Error(t('logoUpload.removeFailed'))
      }
    } catch (error) {
      console.error('Logo removal error:', error)
      toast.error(t('logoUpload.removeFailed'))
    }
  }

  const formatSize = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }

  return (
    <div ref={rootRef} className="space-y-4">
      {/* Hidden canvas for image resizing */}
      <canvas ref={canvasRef} className="hidden" />

      {/* Preview and Upload Area */}
      <div className="flex flex-col md:flex-row gap-6">
        {/* Preview */}
        <div className="flex-shrink-0">
          <div className="w-32 h-32 border-2 border-dashed border-pp-border-strong rounded-pp-md flex items-center justify-center bg-pp-surface-2 overflow-hidden">
            {previewUrl ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={previewUrl}
                alt={t('logoUpload.previewAlt')}
                className="w-full h-full object-contain p-2"
              />
            ) : selectedFile ? (
              <div className="text-center p-4">
                <ImageIcon size={32} className="mx-auto text-pp-fg-muted mb-2" aria-hidden="true" />
                <p className="text-pp-xs text-pp-fg-muted truncate">{selectedFile.name}</p>
                <p className="text-pp-xs text-pp-fg-muted">{formatSize(selectedFile.size)}</p>
              </div>
            ) : (
              <ImageIcon size={32} className="text-pp-fg-muted" aria-hidden="true" />
            )}
          </div>
        </div>

        {/* Upload Controls */}
        <FileInput
          controller={fileInputController}
          value={selectedFile ? [selectedFile] : []}
          onValueChange={(nextFiles, details) => {
            details.cancel()
            void handleFileSelect(nextFiles)
          }}
          className="flex-1 space-y-4"
        >
          {/* Drop Zone */}
          <FileInputDropzone
            onClick={() => fileInputController.open()}
            className={cn(
              'border-2 border-dashed rounded-pp-lg p-6 text-center transition-colors cursor-pointer',
              'border-pp-border-strong hover:border-pp-primary',
              'data-dragging:border-pp-accent data-dragging:bg-pp-accent-soft'
            )}
          >
            <Upload size={28} className="mx-auto mb-3 text-pp-fg-muted" aria-hidden="true" />
            <p className="text-pp-sm font-medium text-pp-fg-soft mb-1">
              {t('logoUpload.dropzoneTitle')}
            </p>
            <p className="text-pp-xs text-pp-fg-muted">
              {t('logoUpload.dropzoneFormats', { maxSizeMB })}
            </p>
            <p className="text-pp-xs text-pp-fg-muted mt-1">
              {t('logoUpload.dropzoneResizeHint')}
            </p>
          </FileInputDropzone>

          {/* Selected File Info */}
          {selectedFile && (
            <div className="bg-pp-info-soft border border-pp-info/30 rounded-pp-md p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <ImageIcon size={16} className="text-pp-info shrink-0" aria-hidden="true" />
                  <span className="text-pp-sm font-medium text-pp-fg truncate">
                    {selectedFile.name}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedFile(null)}
                  aria-label={t('logoUpload.clearFile')}
                  className="text-pp-fg-muted hover:text-pp-danger min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center rounded-pp-sm shrink-0"
                  disabled={uploading}
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
              <div className="mt-1 text-pp-xs text-pp-fg-muted">
                {formatSize(selectedFile.size)} • {t('logoUpload.readyToUpload')}
              </div>
            </div>
          )}

          {/* Actions */}
          <div className="flex flex-wrap gap-2">
            {selectedFile && (
              <button
                type="button"
                onClick={handleUpload}
                disabled={uploading}
                className="min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-primary text-pp-primary-fg rounded-pp-md hover:bg-pp-primary-hover transition-colors text-pp-sm font-medium flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {uploading ? (
                  <>
                    <Loader2 size={14} className="animate-spin" aria-hidden="true" />
                    {t('logoUpload.uploading')}
                  </>
                ) : (
                  <>
                    <Upload size={14} aria-hidden="true" />
                    {t('logoUpload.uploadButton')}
                  </>
                )}
              </button>
            )}

            {showRemoveButton && currentLogoUrl && !selectedFile && (
              <button
                type="button"
                onClick={handleRemove}
                disabled={uploading}
                className="min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-danger-soft text-pp-danger rounded-pp-md hover:opacity-90 transition-colors text-pp-sm font-medium flex items-center gap-2 disabled:opacity-50"
              >
                <X size={14} aria-hidden="true" />
                {t('logoUpload.removeButton')}
              </button>
            )}

            {!selectedFile && (
              <FileInputTrigger
                className="min-h-[44px] xl:min-h-0 px-4 py-2 bg-pp-surface-2 text-pp-fg-soft border border-pp-border rounded-pp-md hover:bg-pp-surface-3 hover:text-pp-fg transition-colors text-pp-sm font-medium flex items-center gap-2"
              >
                <Crop size={14} aria-hidden="true" />
                {t('logoUpload.chooseDifferent')}
              </FileInputTrigger>
            )}
          </div>

          {/* Help Text */}
          <div className="text-pp-xs text-pp-fg-muted">
            <p className="mb-1">{t('logoUpload.helpLine1')}</p>
            <p>{t('logoUpload.helpLine2')}</p>
          </div>
        </FileInput>
      </div>
    </div>
  )
}