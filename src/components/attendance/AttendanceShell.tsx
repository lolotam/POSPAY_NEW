'use client'

import { useSelectedLayoutSegments } from 'next/navigation'

// The company layout survives client navigation. Decide on each navigation
// so neither shell mounts account controls or chat during QR presentation.
export function AttendanceShell({ children, display }: { children: React.ReactNode; display: React.ReactNode }) {
  const [moduleName, page] = useSelectedLayoutSegments()
  return moduleName === 'attendance' && page === 'display' ? display : children
}
