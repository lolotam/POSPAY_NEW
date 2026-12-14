import { render,screen } from '@testing-library/react'
import { OfflineStatus } from '../OfflineStatus'

it.each(['ar','en'] as const)('keeps zero waiting actions visible in %s',locale=>{
 render(<OfflineStatus locale={locale}/>)
 expect(screen.getByText(locale==='ar'?/عمليات منتظرة.*0/:/Waiting actions.*0/)).toBeVisible()
})
