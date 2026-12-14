'use client'

import { useTranslations } from 'next-intl'
import { useRef, useState, useEffect } from 'react'
import { Eraser, Check } from 'lucide-react'

interface Props {
  onSave: (base64Image: string) => void
  onClear?: () => void
  existingSignature?: string | null
  readonly?: boolean
  width?: number
  height?: number
}

export function SignaturePad({
  onSave,
  onClear,
  existingSignature,
  readonly = false,
  width = 400,
  height = 200,
}: Props) {
  const t = useTranslations('autoService')
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [isDrawing, setIsDrawing] = useState(false)
  const [hasSignature, setHasSignature] = useState(false)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const ctx = canvas.getContext('2d')
    if (!ctx) return

    // Set up canvas
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, width, height)
    ctx.strokeStyle = '#000000'
    ctx.lineWidth = 2
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    // Load existing signature if present
    if (existingSignature) {
      const img = new Image()
      img.onload = () => {
        ctx.drawImage(img, 0, 0)
        setHasSignature(true)
      }
      img.src = existingSignature
    }
  }, [existingSignature, width, height])

  const getCoordinates = (e: React.MouseEvent | React.TouchEvent) => {
    const canvas = canvasRef.current
    if (!canvas) return { x: 0, y: 0 }

    const rect = canvas.getBoundingClientRect()
    const scaleX = canvas.width / rect.width
    const scaleY = canvas.height / rect.height

    if ('touches' in e) {
      const touch = e.touches[0]
      return {
        x: (touch.clientX - rect.left) * scaleX,
        y: (touch.clientY - rect.top) * scaleY,
      }
    }

    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    }
  }

  const startDrawing = (e: React.MouseEvent | React.TouchEvent) => {
    if (readonly) return

    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!ctx) return

    const { x, y } = getCoordinates(e)
    ctx.beginPath()
    ctx.moveTo(x, y)
    setIsDrawing(true)
    setHasSignature(true)
  }

  const draw = (e: React.MouseEvent | React.TouchEvent) => {
    if (!isDrawing || readonly) return

    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!ctx) return

    const { x, y } = getCoordinates(e)
    ctx.lineTo(x, y)
    ctx.stroke()
  }

  const stopDrawing = () => {
    setIsDrawing(false)
  }

  const handleClear = () => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!ctx) return

    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, width, height)
    setHasSignature(false)
    onClear?.()
  }

  const handleSave = () => {
    const canvas = canvasRef.current
    if (!canvas || !hasSignature) return

    const dataUrl = canvas.toDataURL('image/png')
    onSave(dataUrl)
  }

  return (
    <div className="space-y-2">
      <div className="relative border-2 border-dashed border-pp-border-strong rounded overflow-hidden bg-pp-surface">
        <canvas
          ref={canvasRef}
          width={width}
          height={height}
          className={`w-full touch-none ${readonly ? 'cursor-default' : 'cursor-crosshair'}`}
          onMouseDown={startDrawing}
          onMouseMove={draw}
          onMouseUp={stopDrawing}
          onMouseLeave={stopDrawing}
          onTouchStart={startDrawing}
          onTouchMove={draw}
          onTouchEnd={stopDrawing}
        />

        {!hasSignature && !readonly && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <span className="text-pp-fg-muted text-sm">{t('inspection.signHere')}</span>
          </div>
        )}
      </div>

      {!readonly && (
        <div className="flex gap-2">
          <button
            type="button"
            onClick={handleClear}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-2 px-3 py-2 text-sm border border-pp-border-strong bg-pp-surface text-pp-fg-soft rounded hover:bg-pp-surface-2"
          >
            <Eraser size={16} />
            {t('inspection.clearSignature')}
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={!hasSignature}
            className="min-h-[44px] xl:min-h-0 flex items-center gap-2 px-3 py-2 text-sm bg-pp-primary text-pp-primary-fg rounded hover:bg-pp-primary-hover disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Check size={16} />
            {t('inspection.saveSignature')}
          </button>
        </div>
      )}
    </div>
  )
}
