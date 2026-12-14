// Connectivity is independent of identity, grant validity and snapshot age.
export function monitorService(report: (reachable: boolean) => void, request = fetch) {
  let active: AbortController | undefined
  let timeout: ReturnType<typeof setTimeout>
  function probe() {
    const controller = new AbortController()
    active = controller
    function finish(reachable: boolean) {
      if (active !== controller) return
      active = undefined
      clearTimeout(timeout)
      report(reachable)
    }
    timeout = setTimeout(() => {
      controller.abort()
      finish(false)
    }, 4500)
    request('/api/health', { cache: 'no-store', redirect: 'error', signal: controller.signal })
      .then(async response => {
        if (!response.ok) return finish(false)
        const data = await response.json()
        finish(data?.status === 'ok' && typeof data.timestamp === 'string'
          && Number.isFinite(Date.parse(data.timestamp)) && typeof data.version === 'string' && data.version.length > 0)
      })
      .catch(() => finish(false))
  }

  probe()
  const interval = setInterval(probe, 5000)
  return () => {
    clearInterval(interval)
    clearTimeout(timeout)
    active?.abort()
    active = undefined
  }
}
