'use client'

import { useTranslations } from 'next-intl'
import { useState, useRef, useCallback, useEffect } from 'react'
import { Modal, ModalBody, ModalFooter } from '@/components/ui/modal'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/toast'
import { Upload, X, File, Loader2, CheckCircle2, AlertCircle, ImageIcon, FileText, FileSpreadsheet, Camera, Video, Square, Circle } from 'lucide-react'
import { useIsTouchDevice } from '@/hooks/useResponsive'

interface FileUploadModalProps {
  isOpen: boolean
  onClose: () => void
  folderId?: string | null
  onUploaded?: () => void
}

interface UploadEntry {
  file: File
  progress: number
  status: 'pending' | 'uploading' | 'done' | 'error'
  errorMessage?: string
}

const MAX_FILE_SIZE = 100 * 1024 * 1024 // 100MB
const MAX_FILE_SIZE_LABEL = '100MB'

function uploadFileWithProgress(
  file: File,
  options: { isPrivate: boolean; folderId?: string | null; category?: string; description?: string },
  onProgress: (percent: number) => void,
  messages: { uploadFailed: string; networkError: string },
): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest()
    const formData = new FormData()
    formData.append('file', file)
    if (options.isPrivate) formData.append('isPrivate', 'true')
    if (options.folderId) formData.append('folderId', options.folderId)
    if (options.category) formData.append('category', options.category)
    if (options.description) formData.append('description', options.description)

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        onProgress(Math.round((e.loaded / e.total) * 100))
      }
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve({ ok: true })
      } else {
        try {
          const err = JSON.parse(xhr.responseText)
          resolve({ ok: false, error: err.error || messages.uploadFailed })
        } catch {
          resolve({ ok: false, error: messages.uploadFailed })
        }
      }
    }
    xhr.onerror = () => resolve({ ok: false, error: messages.networkError })
    xhr.open('POST', '/api/files')
    xhr.send(formData)
  })
}

function getFileTypeIcon(file: File) {
  const type = file.type
  if (type.startsWith('image/')) return <ImageIcon size={16} className="text-pp-info" />
  if (type.startsWith('video/')) return <Video size={16} className="text-pp-accent" />
  if (type === 'application/pdf') return <FileText size={16} className="text-pp-danger" />
  if (type.includes('spreadsheet') || type.includes('excel') || type.includes('csv'))
    return <FileSpreadsheet size={16} className="text-pp-success" />
  return <File size={16} className="text-pp-fg-muted" />
}

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return `${m}:${s.toString().padStart(2, '0')}`
}

export function FileUploadModal({ isOpen, onClose, folderId, onUploaded }: FileUploadModalProps) {
  const t = useTranslations('workspace')
  const [uploadQueue, setUploadQueue] = useState<UploadEntry[]>([])
  const [isPrivate, setIsPrivate] = useState(false)
  const [category, setCategory] = useState('')
  const [description, setDescription] = useState('')
  const [uploading, setUploading] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [dragOver, setDragOver] = useState(false)

  // Camera state
  const isTouch = useIsTouchDevice()
  const cameraPhotoRef = useRef<HTMLInputElement>(null)
  const cameraVideoRef = useRef<HTMLInputElement>(null)
  const [showWebcam, setShowWebcam] = useState(false)
  const [webcamMode, setWebcamMode] = useState<'photo' | 'video'>('photo')
  const [isRecording, setIsRecording] = useState(false)
  const [recordingTime, setRecordingTime] = useState(0)
  const [recordingSize, setRecordingSize] = useState(0)
  const videoPreviewRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  // Clean up webcam on close
  useEffect(() => {
    if (!isOpen) {
      stopWebcam()
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen])

  const handleFiles = useCallback((fileList: FileList) => {
    const newEntries: UploadEntry[] = []
    for (const file of Array.from(fileList)) {
      if (file.size > MAX_FILE_SIZE) {
        toast.error(t('fileUploadModal.fileTooLarge', { name: file.name, limit: MAX_FILE_SIZE_LABEL }))
      } else {
        newEntries.push({ file, progress: 0, status: 'pending' })
      }
    }
    if (newEntries.length > 0) {
      setUploadQueue(prev => [...prev, ...newEntries])
    }
  }, [t])

  function removeFile(index: number) {
    setUploadQueue(prev => prev.filter((_, i) => i !== index))
  }

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    if (e.dataTransfer.files.length > 0) {
      handleFiles(e.dataTransfer.files)
    }
  }, [handleFiles])

  // --- Webcam functions (desktop) ---

  async function startWebcam() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: webcamMode === 'video',
      })
      streamRef.current = stream
      if (videoPreviewRef.current) {
        videoPreviewRef.current.srcObject = stream
        videoPreviewRef.current.play()
      }
      setShowWebcam(true)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (err: any) {
      if (err.name === 'NotAllowedError') {
        toast.error(t('fileUploadModal.cameraDenied'))
      } else if (err.name === 'NotFoundError') {
        toast.error(t('fileUploadModal.cameraMissing'))
      } else {
        toast.error(t('fileUploadModal.cameraFailed'))
      }
    }
  }

  function stopWebcam() {
    if (isRecording) {
      stopRecording()
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop())
      streamRef.current = null
    }
    if (timerRef.current) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
    setShowWebcam(false)
    setIsRecording(false)
    setRecordingTime(0)
    setRecordingSize(0)
  }

  function capturePhoto() {
    if (!videoPreviewRef.current || !streamRef.current) return
    const video = videoPreviewRef.current
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(video, 0, 0)
    canvas.toBlob((blob) => {
      if (!blob) return
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
      const file = new window.File([blob], `photo-${timestamp}.jpg`, { type: 'image/jpeg' })
      handleFiles(createFileList([file]))
      toast.success(t('fileUploadModal.photoCaptured'))
    }, 'image/jpeg', 0.92)
  }

  function startRecording() {
    if (!streamRef.current) return
    // Need audio for video recording — restart stream if audio wasn't requested
    const hasAudio = streamRef.current.getAudioTracks().length > 0
    if (!hasAudio) {
      // Restart with audio
      streamRef.current.getTracks().forEach(t => t.stop())
      navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: true,
      }).then((stream) => {
        streamRef.current = stream
        if (videoPreviewRef.current) {
          videoPreviewRef.current.srcObject = stream
          videoPreviewRef.current.play()
        }
        beginRecording(stream)
      }).catch(() => {
        // Try without audio
        if (streamRef.current) beginRecording(streamRef.current)
      })
      return
    }
    beginRecording(streamRef.current)
  }

  function beginRecording(stream: MediaStream) {
    chunksRef.current = []
    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
      ? 'video/webm;codecs=vp9'
      : MediaRecorder.isTypeSupported('video/webm')
        ? 'video/webm'
        : 'video/mp4'

    const recorder = new MediaRecorder(stream, { mimeType })
    recorderRef.current = recorder

    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) {
        chunksRef.current.push(e.data)
        const totalSize = chunksRef.current.reduce((sum, c) => sum + c.size, 0)
        setRecordingSize(totalSize)
        // Auto-stop if approaching 100MB
        if (totalSize >= MAX_FILE_SIZE * 0.95) {
          toast.warning(t('fileUploadModal.recordingLimit', { limit: MAX_FILE_SIZE_LABEL }))
          stopRecording()
        }
      }
    }

    recorder.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: mimeType })
      const ext = mimeType.includes('webm') ? 'webm' : 'mp4'
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
      const file = new window.File([blob], `video-${timestamp}.${ext}`, { type: mimeType })
      if (file.size > MAX_FILE_SIZE) {
        toast.error(t('fileUploadModal.videoTooLarge', { limit: MAX_FILE_SIZE_LABEL }))
      } else {
        handleFiles(createFileList([file]))
        toast.success(t('fileUploadModal.videoRecorded', { size: formatSize(file.size) }))
      }
      chunksRef.current = []
    }

    recorder.start(1000) // Collect data every second for size tracking
    setIsRecording(true)
    setRecordingTime(0)
    setRecordingSize(0)

    timerRef.current = setInterval(() => {
      setRecordingTime(prev => prev + 1)
    }, 1000)
  }

  function stopRecording() {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop()
    }
    if (timerRef.current) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
    setIsRecording(false)
  }

  // Helper to create a FileList-like from File array
  function createFileList(files: File[]): FileList {
    const dt = new DataTransfer()
    files.forEach(f => dt.items.add(f))
    return dt.files
  }

  async function handleUpload() {
    if (uploadQueue.length === 0) return

    setUploading(true)
    let successCount = 0

    for (let i = 0; i < uploadQueue.length; i++) {
      if (uploadQueue[i].status === 'done') {
        successCount++
        continue
      }

      setUploadQueue(prev => prev.map((entry, idx) =>
        idx === i ? { ...entry, status: 'uploading', progress: 0 } : entry
      ))

      const result = await uploadFileWithProgress(
        uploadQueue[i].file,
        { isPrivate, folderId: folderId || undefined, category: category || undefined, description: description || undefined },
        (percent) => {
          setUploadQueue(prev => prev.map((entry, idx) =>
            idx === i ? { ...entry, progress: percent } : entry
          ))
        },
        {
          uploadFailed: t('fileUploadModal.uploadFailed'),
          networkError: t('fileUploadModal.networkError'),
        },
      )

      setUploadQueue(prev => prev.map((entry, idx) =>
        idx === i ? {
          ...entry,
          status: result.ok ? 'done' : 'error',
          progress: result.ok ? 100 : entry.progress,
          errorMessage: result.error,
        } : entry
      ))

      if (result.ok) {
        successCount++
      } else {
        toast.error(t('fileUploadModal.namedFailure', { name: uploadQueue[i].file.name }))
      }
    }

    if (successCount > 0) {
      toast.success(t('fileUploadModal.uploadedCount', { count: successCount }))
      onUploaded?.()
      if (successCount === uploadQueue.length) {
        handleClose()
      }
    }
    setUploading(false)
  }

  function handleClose() {
    if (uploading) return
    stopWebcam()
    setUploadQueue([])
    setIsPrivate(false)
    setCategory('')
    setDescription('')
    onClose()
  }

  function formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }

  const totalSize = uploadQueue.reduce((sum, e) => sum + e.file.size, 0)
  const overallProgress = uploadQueue.length === 0 ? 0 :
    Math.round(uploadQueue.reduce((sum, e) => sum + e.progress, 0) / uploadQueue.length)
  const doneCount = uploadQueue.filter(e => e.status === 'done').length
  const errorCount = uploadQueue.filter(e => e.status === 'error').length

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title={t('fileUploadModal.title')} size="xl">
      <ModalBody>
        {/* Drop zone */}
        <div
          className={`border-2 border-dashed rounded-md p-8 text-center transition-colors cursor-pointer ${
            dragOver
              ? 'border-pp-accent bg-pp-accent-soft'
              : 'border-pp-border-strong hover:border-pp-fg-muted'
          }`}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
          onDragLeave={() => setDragOver(false)}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
        >
          <div className="w-14 h-14 bg-pp-accent-soft rounded-md flex items-center justify-center mx-auto mb-3">
            <Upload size={24} className="text-pp-accent" />
          </div>
          <p className="text-sm font-medium text-pp-fg-soft">
            {t('fileUploadModal.dropPrompt')}
          </p>
          <p className="text-xs text-pp-fg-muted mt-1">{t('fileUploadModal.maxSize', { limit: MAX_FILE_SIZE_LABEL })}</p>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) handleFiles(e.target.files)
              e.target.value = ''
            }}
          />
        </div>

        {/* Camera capture buttons */}
        {!showWebcam && (
          <div className="flex flex-col sm:flex-row gap-2">
            {isTouch ? (
              <>
                {/* Mobile/Tablet: native camera via capture attribute */}
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); cameraPhotoRef.current?.click() }}
                  disabled={uploading}
                  className="min-h-[44px] xl:min-h-0 flex-1 flex items-center justify-center gap-2 px-3 py-2.5 text-sm font-medium border border-pp-border-strong rounded text-pp-fg-soft bg-pp-surface hover:bg-pp-surface-2 disabled:opacity-50 transition-colors"
                >
                  <Camera size={16} />
                  {t('fileUploadModal.takePhoto')}
                </button>
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); cameraVideoRef.current?.click() }}
                  disabled={uploading}
                  className="min-h-[44px] xl:min-h-0 flex-1 flex items-center justify-center gap-2 px-3 py-2.5 text-sm font-medium border border-pp-border-strong rounded text-pp-fg-soft bg-pp-surface hover:bg-pp-surface-2 disabled:opacity-50 transition-colors"
                >
                  <Video size={16} />
                  {t('fileUploadModal.recordVideo')}
                  <span className="text-xs text-pp-fg-muted">{t('fileUploadModal.maxVideoSize', { limit: MAX_FILE_SIZE_LABEL })}</span>
                </button>
                {/* Hidden native camera inputs */}
                <input
                  ref={cameraPhotoRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) handleFiles(e.target.files)
                    e.target.value = ''
                  }}
                />
                <input
                  ref={cameraVideoRef}
                  type="file"
                  accept="video/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) handleFiles(e.target.files)
                    e.target.value = ''
                  }}
                />
              </>
            ) : (
              <>
                {/* Desktop: webcam via getUserMedia */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    setWebcamMode('photo')
                    startWebcam()
                  }}
                  disabled={uploading}
                  className="min-h-[44px] xl:min-h-0 flex-1 flex items-center justify-center gap-2 px-3 py-2.5 text-sm font-medium border border-pp-border-strong rounded text-pp-fg-soft bg-pp-surface hover:bg-pp-surface-2 disabled:opacity-50 transition-colors"
                >
                  <Camera size={16} />
                  {t('fileUploadModal.takePhoto')}
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    setWebcamMode('video')
                    startWebcam()
                  }}
                  disabled={uploading}
                  className="min-h-[44px] xl:min-h-0 flex-1 flex items-center justify-center gap-2 px-3 py-2.5 text-sm font-medium border border-pp-border-strong rounded text-pp-fg-soft bg-pp-surface hover:bg-pp-surface-2 disabled:opacity-50 transition-colors"
                >
                  <Video size={16} />
                  {t('fileUploadModal.recordVideo')}
                  <span className="text-xs text-pp-fg-muted">{t('fileUploadModal.maxVideoSize', { limit: MAX_FILE_SIZE_LABEL })}</span>
                </button>
              </>
            )}
          </div>
        )}

        {/* Desktop webcam preview */}
        {showWebcam && (
          <div className="border border-pp-border rounded overflow-hidden bg-pp-bg">
            <div className="relative">
              <video
                ref={videoPreviewRef}
                autoPlay
                playsInline
                muted
                className="w-full max-h-64 object-contain bg-pp-bg"
              />
              {/* Recording indicator */}
              {isRecording && (
                <div className="absolute top-3 start-3 flex items-center gap-2 bg-pp-surface/90 text-pp-fg border border-pp-border px-3 py-1.5 rounded-full text-xs">
                  <span className="w-2 h-2 bg-pp-danger rounded-full animate-pulse" />
                  {t('fileUploadModal.recordingTime', { duration: formatDuration(recordingTime) })}
                  <span className="text-pp-fg-muted">({formatSize(recordingSize)} / {MAX_FILE_SIZE_LABEL})</span>
                </div>
              )}
            </div>

            {/* Webcam controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-pp-surface-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (webcamMode !== 'photo') {
                      setWebcamMode('photo')
                    }
                  }}
                  className={`min-h-[44px] xl:min-h-0 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    webcamMode === 'photo'
                      ? 'bg-pp-accent-soft text-pp-accent-soft-fg'
                      : 'text-pp-fg-muted hover:bg-pp-surface-3'
                  }`}
                >
                  {t('fileUploadModal.photo')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (webcamMode !== 'video') {
                      setWebcamMode('video')
                    }
                  }}
                  className={`min-h-[44px] xl:min-h-0 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    webcamMode === 'video'
                      ? 'bg-pp-accent-soft text-pp-accent-soft-fg'
                      : 'text-pp-fg-muted hover:bg-pp-surface-3'
                  }`}
                >
                  {t('fileUploadModal.video')}
                </button>
              </div>

              <div className="flex items-center gap-2">
                {webcamMode === 'photo' ? (
                  <button
                    type="button"
                    onClick={capturePhoto}
                    className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-1.5 text-sm font-medium bg-pp-primary text-pp-primary-fg rounded-md hover:bg-pp-primary-hover transition-colors"
                  >
                    <Circle size={14} />
                    {t('fileUploadModal.capture')}
                  </button>
                ) : isRecording ? (
                  <button
                    type="button"
                    onClick={stopRecording}
                    className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-1.5 text-sm font-medium bg-pp-danger text-pp-primary-fg rounded-md hover:opacity-90 transition-colors"
                  >
                    <Square size={14} />
                    {t('fileUploadModal.stop')}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={startRecording}
                    className="min-h-[44px] xl:min-h-0 flex items-center gap-1.5 px-4 py-1.5 text-sm font-medium bg-pp-danger text-pp-primary-fg rounded-md hover:opacity-90 transition-colors"
                  >
                    <Circle size={14} className="fill-current" />
                    {t('fileUploadModal.record')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={stopWebcam}
                  className="min-h-[44px] xl:min-h-0 px-3 py-1.5 text-sm text-pp-fg-soft hover:text-pp-fg transition-colors"
                >
                  {t('fileUploadModal.close')}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Upload queue */}
        {uploadQueue.length > 0 && (
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-sm font-medium text-pp-fg-soft">
                {t('fileUploadModal.queueSize', { count: uploadQueue.length, size: formatSize(totalSize) })}
              </span>
              {uploading && (
                <span className="text-xs text-pp-fg-muted">
                  {errorCount > 0
                    ? t('fileUploadModal.completedWithErrors', { done: doneCount, total: uploadQueue.length, failed: errorCount })
                    : t('fileUploadModal.completed', { done: doneCount, total: uploadQueue.length })}
                </span>
              )}
            </div>

            <div className="space-y-1 max-h-80 overflow-y-auto border border-pp-border rounded">
              {uploadQueue.map((entry, i) => (
                <div
                  key={`${entry.file.name}-${i}`}
                  className={`flex items-center gap-3 px-3 py-2.5 ${
                    i > 0 ? 'border-t border-pp-border' : ''
                  } ${entry.status === 'error' ? 'bg-pp-danger-soft/50' : ''}`}
                >
                  {/* File type icon */}
                  <span className="flex-shrink-0">{getFileTypeIcon(entry.file)}</span>

                  {/* Name + progress */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-pp-fg truncate">{entry.file.name}</span>
                      <span className="text-xs text-pp-fg-muted flex-shrink-0">
                        {formatSize(entry.file.size)}
                      </span>
                    </div>

                    {/* Per-file progress bar */}
                    {(entry.status === 'uploading' || entry.status === 'done' || entry.status === 'error') && (
                      <div className="mt-1.5 flex items-center gap-2">
                        <div className="flex-1 h-1.5 bg-pp-surface-3 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${
                              entry.status === 'error'
                                ? 'bg-pp-danger'
                                : entry.status === 'done'
                                  ? 'bg-pp-success'
                                  : 'bg-pp-accent'
                            }`}
                            style={{ width: `${entry.progress}%` }}
                          />
                        </div>
                        <span className="text-xs text-pp-fg-muted w-8 text-end flex-shrink-0">
                          {entry.progress}%
                        </span>
                      </div>
                    )}

                    {/* Error message */}
                    {entry.status === 'error' && entry.errorMessage && (
                      <p className="text-xs text-pp-danger mt-0.5">{entry.errorMessage}</p>
                    )}
                  </div>

                  {/* Status / remove button */}
                  <div className="flex-shrink-0">
                    {entry.status === 'done' ? (
                      <CheckCircle2 size={18} className="text-pp-success" />
                    ) : entry.status === 'error' ? (
                      <AlertCircle size={18} className="text-pp-danger" />
                    ) : entry.status === 'uploading' ? (
                      <Loader2 size={18} className="text-pp-accent animate-spin" />
                    ) : (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); removeFile(i) }}
                        className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center p-0.5 text-pp-fg-muted hover:text-pp-danger transition-colors"
                        title={t('fileUploadModal.remove')}
                      >
                        <X size={16} />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Options */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-pp-fg-soft mb-1">{t('fileDetailPanel.category')}</label>
            <Input
              type="text"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder={t('fileUploadModal.categoryPlaceholder')}
              className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-1.5 text-sm border-pp-border-strong rounded-md bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-accent"
              disabled={uploading}
            />
          </div>
          <div className="flex items-end">
            <label className="min-h-[44px] xl:min-h-0 flex items-center gap-2 text-sm text-pp-fg-soft">
              <input
                type="checkbox"
                checked={isPrivate}
                onChange={(e) => setIsPrivate(e.target.checked)}
                className="max-xl:size-5 rounded border-pp-border-strong accent-pp-accent"
                disabled={uploading}
              />
              {t('fileUploadModal.privateFile')}
            </label>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-pp-fg-soft mb-1">{t('fileDetailPanel.description')}</label>
          <Input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t('fileUploadModal.descriptionPlaceholder')}
            className="h-auto min-h-[44px] xl:min-h-0 w-full px-3 py-1.5 text-sm border-pp-border-strong rounded-md bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-accent"
            disabled={uploading}
          />
        </div>

        {/* Overall progress bar */}
        {uploading && (
          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-medium text-pp-fg-soft">{t('fileUploadModal.overallProgress')}</span>
              <span className="text-xs text-pp-fg-muted">{overallProgress}%</span>
            </div>
            <div className="w-full bg-pp-surface-3 rounded-full h-2">
              <div
                className="bg-pp-accent h-2 rounded-full transition-all duration-300"
                style={{ width: `${overallProgress}%` }}
              />
            </div>
          </div>
        )}
      </ModalBody>

      <ModalFooter>
        <Button
          type="button"
          variant="outline"
          onClick={handleClose}
          disabled={uploading}
          className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-fg bg-pp-surface border-pp-border-strong rounded-md hover:bg-pp-surface-2 shadow-none active:bg-pp-surface-3 dark:bg-pp-surface dark:text-pp-fg dark:border-pp-border-strong dark:hover:bg-pp-surface-2 disabled:opacity-50"
        >
          {t('collectionSidebar.cancel')}
        </Button>
        <Button
          type="button"
          onClick={handleUpload}
          disabled={uploading || uploadQueue.length === 0}
          className="h-auto min-h-[44px] xl:min-h-0 px-4 py-2 text-sm text-pp-primary-fg bg-pp-primary rounded-md hover:bg-pp-primary-hover active:bg-pp-primary-hover disabled:opacity-50 flex items-center gap-2"
        >
          {uploading && <Loader2 size={14} className="animate-spin" />}
          {uploading
            ? t('fileUploadModal.uploadingProgress', { progress: overallProgress })
            : uploadQueue.length > 0
              ? t('fileUploadModal.uploadCount', { count: uploadQueue.length })
              : t('fileUploadModal.upload')
          }
        </Button>
      </ModalFooter>
    </Modal>
  )
}
