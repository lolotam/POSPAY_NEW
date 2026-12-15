'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@ui-sdk/react/button'
import { useTranslations } from 'next-intl'
import { button, primary } from './presentation'

type Detector = {
  new(options: { formats: string[] }): { detect(video: HTMLVideoElement): Promise<{ rawValue: string }[]> }
  getSupportedFormats(): Promise<string[]>
}
type Problem = 'denied' | 'unavailable' | 'decoder' | 'offline'
type Props = { onScan: (token: string) => void; onCancel: () => void; onRefresh: () => void }

export function AttendanceScanner({ onScan, onCancel, onRefresh }: Props) {
  const t = useTranslations('staff.attendance')
  const video = useRef<HTMLVideoElement>(null)
  const [attempt, setAttempt] = useState(0)
  const [problem, setProblem] = useState<Problem>()
  useEffect(() => {
    const element = video.current
    let stopped = false
    let stream: MediaStream | undefined
    let frame = 0
    function stop() {
      stopped = true
      cancelAnimationFrame(frame)
      stream?.getTracks().forEach(track => track.stop())
      stream = undefined
      if (element) element.srcObject = null
    }
    function fail(reason: Problem) {
      if (stopped) return
      stop()
      setProblem(reason)
    }
    const cancel = () => {
      if (stopped) return
      stop()
      onCancel()
    }
    const visibility = () => { if (document.hidden) cancel() }
    const offline = () => fail('offline')
    async function start() {
      if (document.hidden) return cancel()
      if (!navigator.onLine) return offline()
      if (!element || !navigator.mediaDevices?.getUserMedia) return fail('unavailable')
      try {
        const media = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' } } })
        if (stopped) return media.getTracks().forEach(track => track.stop())
        stream = media
        element.srcObject = media
        await element.play()
      } catch (error) {
        return fail(error instanceof DOMException && error.name === 'NotAllowedError' ? 'denied' : 'unavailable')
      }
      try {
        const Native = (window as Window & { BarcodeDetector?: Detector }).BarcodeDetector
        let reader: InstanceType<Detector> | undefined
        try {
          if (Native && (await Native.getSupportedFormats()).includes('qr_code')) {
            reader = new Native({ formats: ['qr_code'] })
          }
        } catch { reader = undefined }
        if (stopped) return
        let fallback: (() => string | undefined) | undefined
        const decode = async () => {
          if (reader) {
            try { return (await reader.detect(element))[0]?.rawValue }
            catch { reader = undefined }
          }
          if (stopped) return
          if (!fallback) {
            const { default: jsQR } = await import('jsqr')
            if (stopped) return
            const canvas = document.createElement('canvas')
            const context = canvas.getContext('2d', { willReadFrequently: true })
            if (!context) throw new Error('decoder')
            fallback = () => {
              const { videoWidth: width, videoHeight: height } = element
              if (!width || !height) return
              if (canvas.width !== width) canvas.width = width
              if (canvas.height !== height) canvas.height = height
              context.drawImage(element, 0, 0, width, height)
              return jsQR(context.getImageData(0, 0, width, height).data, width, height)?.data
            }
          }
          return fallback()
        }
        const read = async () => {
          if (stopped) return
          try {
            const code = await decode()
            if (stopped) return
            if (!navigator.onLine) return offline()
            if (code) {
              stop()
              onScan(code)
            } else frame = requestAnimationFrame(read)
          } catch { fail('decoder') }
        }
        frame = requestAnimationFrame(read)
      } catch { fail('decoder') }
    }
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', cancel)
    window.addEventListener('offline', offline)
    void start()
    return () => {
      stop()
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('pagehide', cancel)
      window.removeEventListener('offline', offline)
    }
  }, [attempt, onCancel, onScan])

  return <section className="space-y-4">
    <video ref={video} muted playsInline hidden={!!problem} aria-label={t('scan')}
      className="aspect-square w-full rounded-xl bg-black object-cover" />
    {problem ? <>
      <p role="alert">{t(problem)}</p>
      {problem === 'decoder' && <p>{t('help')}</p>}
      <div className="flex flex-wrap gap-2">
        <Button className={primary} onClick={() => { setProblem(undefined); setAttempt(n => n + 1) }}>{t('retry')}</Button>
        <Button className={button} onClick={onRefresh}>{t('refresh')}</Button>
      </div>
    </> : <p>{t('scan')}</p>}
    <Button className={button} onClick={onCancel}>{t('cancel')}</Button>
  </section>
}
