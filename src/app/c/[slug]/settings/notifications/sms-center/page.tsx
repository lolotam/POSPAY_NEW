'use client'

import { useState, useEffect } from 'react'
import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import { useRouter, useParams } from 'next/navigation'
import Link from 'next/link'
import { Card } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

interface Receiver {
  mobile: string
  name?: string
}

type SendToType = '' | 'All Customer' | 'All Supplier' | 'All Contact' | 'Manual Entry'

function SmsCenterPageInner() {
  const router = useRouter()
  const params = useParams()
  const basePath = params.slug ? `/c/${params.slug}` : ''
  const [sendTo, setSendTo] = useState<SendToType>('')
  const [mobileNo, setMobileNo] = useState('')
  const [receivers, setReceivers] = useState<Receiver[]>([])
  const [message, setMessage] = useState('')
  const [sending, setSending] = useState(false)
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<{ success: boolean; message: string } | null>(null)
  const [smsEnabled, setSmsEnabled] = useState(false)

  useEffect(() => {
    checkSmsEnabled()
  }, [])

  const checkSmsEnabled = async () => {
    try {
      const res = await fetch('/api/sms-settings')
      if (res.ok) {
        const data = await res.json()
        setSmsEnabled(data.isEnabled && !!data.genericApiUrl)
      }
    } catch (error) {
      console.error('Failed to check SMS status:', error)
    }
  }

  const getReceiverList = async () => {
    if (!sendTo || sendTo === 'Manual Entry') return

    setLoading(true)
    setReceivers([])

    try {
      let endpoint = ''
      if (sendTo === 'All Customer') {
        endpoint = '/api/customers?all=true'
      } else if (sendTo === 'All Supplier') {
        endpoint = '/api/suppliers?all=true'
      } else if (sendTo === 'All Contact') {
        endpoint = '/api/customers?all=true' // Contacts from customers
      }

      const res = await fetch(endpoint)
      if (res.ok) {
        const data = await res.json()
        const items = Array.isArray(data) ? data : data.data || []
        const receiverList: Receiver[] = items
          .filter((item: { phone?: string | null }) => item.phone)
          .map((item: { phone: string; name?: string }) => ({
            mobile: item.phone,
            name: item.name || '',
          }))
        setReceivers(receiverList)
      }
    } catch (error) {
      console.error('Failed to fetch receivers:', error)
    } finally {
      setLoading(false)
    }
  }

  const addManualNumber = () => {
    if (!mobileNo.trim()) return
    const mobile = mobileNo.trim().replace(/\s+/g, '')
    if (!/^[\d+()-]+$/.test(mobile)) return
    if (receivers.some(r => r.mobile === mobile)) return

    setReceivers([...receivers, { mobile }])
    setMobileNo('')
  }

  const removeReceiver = (index: number) => {
    setReceivers(receivers.filter((_, i) => i !== index))
  }

  const handleSend = async () => {
    if (receivers.length === 0 || !message.trim()) return

    setSending(true)
    setResult(null)

    try {
      const res = await fetch('/api/send-notification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel: 'sms',
          recipients: receivers.map(r => ({
            contact: r.mobile,
            name: r.name,
            type: 'manual',
          })),
          smsContent: message,
        }),
      })

      const data = await res.json()
      console.log('Send SMS result:', data)

      if (data.totalSent > 0) {
        setResult({
          success: true,
          message: `Successfully sent ${data.totalSent} SMS${data.totalFailed > 0 ? `, ${data.totalFailed} failed` : ''}`,
        })
        if (data.totalFailed === 0) {
          setReceivers([])
          setMessage('')
        }
      } else {
        // Build error message from results
        const errorDetails = data.results
          ?.filter((r: { success: boolean }) => !r.success)
          ?.map((r: { recipient: string; errorMessage?: string }) => `${r.recipient}: ${r.errorMessage || 'Unknown error'}`)
          ?.join('; ')
        setResult({
          success: false,
          message: errorDetails || data.error || 'Failed to send SMS',
        })
      }
    } catch (error) {
      console.error('Send SMS error:', error)
      setResult({
        success: false,
        message: 'Failed to send notification. Check server logs.',
      })
    } finally {
      setSending(false)
    }
  }

  // Character and SMS count calculations
  const charCount = message.length
  const isUnicode = /[^\x00-\x7F]/.test(message)
  const segmentSize = isUnicode ? 70 : 160
  const multiSegmentSize = isUnicode ? 67 : 153
  const segments = charCount === 0 ? 0 : charCount <= segmentSize ? 1 : Math.ceil(charCount / multiSegmentSize)
  const totalSms = receivers.length * segments

  return (
    <div className="p-4 sm:p-6 max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => router.back()}
            aria-label="Go back"
            className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center rounded text-pp-fg-muted hover:text-pp-fg"
          >
            <svg className="w-6 h-6 rtl:-scale-x-100" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
            </svg>
          </button>
          <h1 className="text-2xl font-semibold text-pp-fg">SMS Center</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href={`${basePath}/settings/notifications/sms`}
            className="min-h-[44px] xl:min-h-0 inline-flex items-center px-4 py-2 text-sm border border-pp-border-strong bg-pp-surface text-pp-fg rounded-md hover:bg-pp-surface-2"
          >
            SMS Settings
          </Link>
          <Link
            href={`${basePath}/settings/notifications/sms-log`}
            className="min-h-[44px] xl:min-h-0 inline-flex items-center px-4 py-2 text-sm border border-pp-border-strong bg-pp-surface text-pp-fg rounded-md hover:bg-pp-surface-2"
          >
            SMS Log
          </Link>
        </div>
      </div>

      {!smsEnabled && (
        <Card className="p-4 mb-6 bg-pp-warning-soft border-pp-warning/30">
          <div className="flex items-center gap-2 text-pp-warning">
            <svg className="w-5 h-5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
            <span>SMS is not configured. Please configure SMS Settings first.</span>
          </div>
        </Card>
      )}

      <Card className="p-4 sm:p-6 space-y-6 bg-pp-surface border-pp-border">
        {/* Send To */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <Label className="text-pp-fg">Send To</Label>
            <select
              className="mt-1 block w-full min-h-[44px] xl:min-h-0 rounded-md border border-pp-border-strong bg-pp-surface text-pp-fg shadow-sm focus:outline-none focus:border-pp-accent focus:ring-1 focus:ring-pp-ring text-sm px-3 py-2"
              value={sendTo}
              onChange={(e) => {
                setSendTo(e.target.value as SendToType)
                setReceivers([])
              }}
            >
              <option value="">Select...</option>
              <option value="All Customer">All Customer</option>
              <option value="All Supplier">All Supplier</option>
              <option value="All Contact">All Contact</option>
              <option value="Manual Entry">Manual Entry</option>
            </select>
          </div>
          <div className="flex items-end gap-2">
            {sendTo && sendTo !== 'Manual Entry' && (
              <Button
                type="button"
                onClick={getReceiverList}
                disabled={loading}
                className="h-auto min-h-[44px] xl:min-h-0 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
              >
                {loading ? 'Loading...' : 'Get Receiver List'}
              </Button>
            )}
          </div>
        </div>

        {/* Mobile No for Manual Entry */}
        {sendTo === 'Manual Entry' && (
          <div>
            <Label className="text-pp-fg">Mobile No</Label>
            <div className="flex gap-2 mt-1">
              <Input
                value={mobileNo}
                onChange={(e) => setMobileNo(e.target.value)}
                placeholder="+965 5000 0000"
                onKeyDown={(e) => e.key === 'Enter' && addManualNumber()}
                className="h-auto min-h-[44px] xl:min-h-0 border-pp-border-strong bg-pp-surface dark:bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted focus-visible:ring-pp-ring focus-visible:border-pp-accent"
              />
              <Button
                type="button"
                onClick={addManualNumber}
                className="h-auto min-h-[44px] xl:min-h-0 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
              >
                Add
              </Button>
            </div>
          </div>
        )}

        {/* Receiver List */}
        <div>
          <Label className="text-pp-fg">Receiver List</Label>
          <div className="mt-1 border border-pp-border rounded-md max-h-[200px] overflow-y-auto overflow-x-auto">
            {receivers.length === 0 ? (
              <div className="p-4 text-center text-pp-fg-muted text-sm">
                {sendTo ? 'No receivers. Click "Get Receiver List" or add manually.' : 'Select "Send To" first'}
              </div>
            ) : (
              <table className="w-full text-xs sm:text-sm">
                <thead className="bg-pp-surface-2 sticky top-0">
                  <tr>
                    <th className="px-3 py-2 text-start font-medium text-pp-fg-muted w-8">#</th>
                    <th className="px-3 py-2 text-start font-medium text-pp-fg-muted">Mobile No</th>
                    <th className="px-3 py-2 text-start font-medium text-pp-fg-muted">Name</th>
                    <th className="px-3 py-2 w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pp-border">
                  {receivers.map((r, i) => (
                    <tr key={i} className="hover:bg-pp-surface-2">
                      <td className="px-3 py-2 text-pp-fg-muted">{i + 1}</td>
                      <td className="px-3 py-2 text-pp-fg"><bdi dir="ltr">{r.mobile}</bdi></td>
                      <td className="px-3 py-2 text-pp-fg-muted">{r.name || '-'}</td>
                      <td className="px-3 py-2">
                        <button
                          type="button"
                          onClick={() => removeReceiver(i)}
                          aria-label="Remove receiver"
                          className="min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0 inline-flex items-center justify-center text-pp-danger hover:text-pp-danger/80"
                        >
                          &times;
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* Message */}
        <div>
          <Label className="text-pp-fg">Message</Label>
          <textarea
            className="mt-1 block w-full rounded-md border border-pp-border-strong bg-pp-surface text-pp-fg placeholder:text-pp-fg-muted shadow-sm focus:outline-none focus:border-pp-accent focus:ring-1 focus:ring-pp-ring text-sm px-3 py-2"
            rows={5}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Enter your message here..."
          />
        </div>

        {/* Stats */}
        <div className="flex flex-wrap gap-4 sm:gap-8 text-sm">
          <div>
            <span className="text-pp-fg-muted">Total Characters: </span>
            <span className="font-medium text-pp-fg">{charCount}</span>
            {isUnicode && <span className="text-pp-warning ms-1">(Unicode)</span>}
          </div>
          <div>
            <span className="text-pp-fg-muted">Total Message(s): </span>
            <span className="font-medium text-pp-fg">{segments}</span>
          </div>
          <div>
            <span className="text-pp-fg-muted">Total SMS: </span>
            <span className="font-medium text-pp-fg">{totalSms}</span>
          </div>
        </div>

        {/* Result */}
        {result && (
          <div className={`p-3 rounded-md ${result.success ? 'bg-pp-success-soft text-pp-success' : 'bg-pp-danger-soft text-pp-danger'}`}>
            {result.message}
          </div>
        )}

        {/* Send Button */}
        <div className="flex justify-end">
          <Button
            type="button"
            onClick={handleSend}
            disabled={sending || !smsEnabled || receivers.length === 0 || !message.trim()}
            className="h-auto min-h-[44px] xl:min-h-0 py-2 bg-pp-primary text-pp-primary-fg hover:bg-pp-primary-hover active:bg-pp-primary-hover"
          >
            {sending ? 'Sending...' : 'Send'}
          </Button>
        </div>
      </Card>
    </div>
  )
}

export default function SmsCenterPage() {
  return (
    <CompanyScopeGuard>
      <SmsCenterPageInner />
    </CompanyScopeGuard>
  )
}
