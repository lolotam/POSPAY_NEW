/** @jest-environment node */
import { monitorService } from '../offline/sync'

it('reports a hanging service within ten seconds and checks uncached hosted health every five seconds', async () => {
  jest.useFakeTimers()
  const status = jest.fn()
  const request = jest.fn()
    .mockResolvedValueOnce(Response.json({status:'ok',timestamp:new Date().toISOString(),version:'test'}))
    .mockImplementationOnce(()=>new Promise(()=>{}))
    .mockResolvedValueOnce(Response.json({status:'ok'}))
    .mockResolvedValueOnce(Response.json({status:'ok',timestamp:new Date().toISOString(),version:'test'}))
  try {
    const stop = monitorService(status,request)
    await jest.advanceTimersByTimeAsync(0)
    expect(status).toHaveBeenLastCalledWith(true)
    expect(request).toHaveBeenCalledWith('/api/health',expect.objectContaining({cache:'no-store'}))
    await jest.advanceTimersByTimeAsync(5000)
    expect(request).toHaveBeenCalledTimes(2)
    await jest.advanceTimersByTimeAsync(5000)
    expect(request.mock.calls[1][1].signal.aborted).toBe(true)
    expect(request).toHaveBeenCalledTimes(3)
    expect(status.mock.calls).toEqual([[true],[false],[false]])
    await jest.advanceTimersByTimeAsync(5000)
    expect(status).toHaveBeenLastCalledWith(true)
    stop()
    await jest.advanceTimersByTimeAsync(10000)
    expect(request).toHaveBeenCalledTimes(4)
  } finally { jest.useRealTimers() }
})
