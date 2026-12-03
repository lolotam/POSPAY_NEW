'use client'

import { useWebSocketContext } from '@/components/providers/WebSocketProvider'
import { Wifi, WifiOff, RefreshCw } from 'lucide-react'

interface ConnectionStatusProps {
  /** Show label text (default: false) */
  showLabel?: boolean
  /** Size of the indicator (default: 'sm') */
  size?: 'sm' | 'md' | 'lg'
  /** Custom class name */
  className?: string
}

export function ConnectionStatus({
  showLabel = false,
  size = 'sm',
  className = '',
}: ConnectionStatusProps) {
  const { status } = useWebSocketContext()

  const sizeClasses = {
    sm: 'h-2 w-2',
    md: 'h-3 w-3',
    lg: 'h-4 w-4',
  }

  const iconSizes = {
    sm: 12,
    md: 14,
    lg: 16,
  }

  const dotSize = sizeClasses[size]
  const iconSize = iconSizes[size]

  const getStatusConfig = () => {
    switch (status) {
      case 'connected':
        return {
          color: 'bg-pp-success',
          icon: <Wifi size={iconSize} className="text-pp-success" />,
          label: 'Connected',
          title: 'Real-time updates active',
        }
      case 'connecting':
        return {
          color: 'bg-pp-warning animate-pulse',
          icon: <RefreshCw size={iconSize} className="text-pp-warning animate-spin" />,
          label: 'Connecting...',
          title: 'Connecting to real-time server',
        }
      case 'reconnecting':
        return {
          color: 'bg-pp-warning animate-pulse',
          icon: <RefreshCw size={iconSize} className="text-pp-warning animate-spin" />,
          label: 'Reconnecting...',
          title: 'Reconnecting to real-time server',
        }
      case 'disconnected':
      default:
        return {
          color: 'bg-pp-fg-muted',
          icon: <WifiOff size={iconSize} className="text-pp-fg-muted" />,
          label: 'Offline',
          title: 'Real-time updates unavailable (using polling)',
        }
    }
  }

  const config = getStatusConfig()

  return (
    <div
      className={`inline-flex items-center gap-1.5 ${className}`}
      title={config.title}
    >
      <span className={`${dotSize} rounded-full ${config.color}`} />
      {showLabel && (
        <span className="text-pp-xs text-pp-fg-muted">{config.label}</span>
      )}
    </div>
  )
}

/**
 * Minimal dot indicator for connection status
 */
export function ConnectionDot({
  className = '',
}: {
  className?: string
}) {
  const { status } = useWebSocketContext()

  const getColor = () => {
    switch (status) {
      case 'connected':
        return 'bg-pp-success'
      case 'connecting':
      case 'reconnecting':
        return 'bg-pp-warning animate-pulse'
      case 'disconnected':
      default:
        return 'bg-pp-fg-muted'
    }
  }

  const getTitle = () => {
    switch (status) {
      case 'connected':
        return 'Real-time updates active'
      case 'connecting':
        return 'Connecting...'
      case 'reconnecting':
        return 'Reconnecting...'
      case 'disconnected':
      default:
        return 'Offline (using polling)'
    }
  }

  return (
    <span
      className={`inline-block h-2 w-2 rounded-full ${getColor()} ${className}`}
      title={getTitle()}
    />
  )
}
