export interface WakeupHandlers {
  onWake(): void
  onSleep(): void
}

export function subscribeToWakeups({ onWake, onSleep }: WakeupHandlers): () => void {
  let nativePaused = false
  const isActive = () => !nativePaused && document.visibilityState === 'visible'
  let active = isActive()

  const onVisibilityChange = () => {
    const next = isActive()
    if (next === active) return
    active = next
    if (active) onWake()
    else onSleep()
  }
  const onPause = () => {
    nativePaused = true
    onVisibilityChange()
  }
  const onResume = () => {
    nativePaused = false
    onVisibilityChange()
  }
  const onConnectivityChange = () => {
    if (active && isActive()) onWake()
  }

  // Capacitor forwards scene events on iOS; Android WebView also reports visibility.
  document.addEventListener('pause', onPause)
  document.addEventListener('resume', onResume)
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('online', onConnectivityChange)
  window.addEventListener('offline', onConnectivityChange)
  if (!active) onSleep()

  return () => {
    document.removeEventListener('pause', onPause)
    document.removeEventListener('resume', onResume)
    document.removeEventListener('visibilitychange', onVisibilityChange)
    window.removeEventListener('online', onConnectivityChange)
    window.removeEventListener('offline', onConnectivityChange)
  }
}
