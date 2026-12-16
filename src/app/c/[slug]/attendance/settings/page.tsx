'use client'

import { useMyScope } from '@/hooks/useMyScope'
import { AttendanceArea } from '@/components/attendance/AttendanceArea'
import { AttendancePolicy } from '@/components/attendance/AttendancePolicy'
import { useCompany } from '@/components/providers/CompanyContextProvider'

export default function AttendanceSettingsPage() {
  const company = useCompany()
  const { scope, loading } = useMyScope()
  if (!scope || loading) return null
  const key = [company.tenantId, company.userId, scope.mode, ...(scope.mode === 'scoped' ? scope.branchIds : [])].join(':')
  return <div key={key}>
    {scope.mode === 'company' && <AttendancePolicy />}
    <AttendanceArea />
  </div>
}
