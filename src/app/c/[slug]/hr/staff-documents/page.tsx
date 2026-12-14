import { CompanyScopeGuard } from '@/components/pospay/CompanyScopeGuard'
import StaffFile from './StaffFile'

/**
 * The staff file of a salon (station 4.13, T035).
 *
 * The screen is a company screen: it reads the whole company, so it is
 * reserved for company-wide users. The guard refuses a person who is limited
 * to some branches before the screen is rendered.
 */
export default function StaffDocumentsPage() {
  return (
    <CompanyScopeGuard>
      <StaffFile />
    </CompanyScopeGuard>
  )
}
