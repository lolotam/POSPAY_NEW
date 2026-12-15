import { render,screen } from '@testing-library/react'
import { OfflineStatus } from '../OfflineStatus'

it.each(['ar','en'] as const)('keeps zero waiting actions visible in %s',locale=>{
 render(<OfflineStatus locale={locale}/>)
 expect(screen.getByText(locale==='ar'?/عمليات منتظرة.*0/:/Waiting actions.*0/)).toBeVisible()
})

it('preserves waiting work through a health change and only counts distinct non-final IDs',()=>{
 const pending={actionId:'one',state:'unknown'}
 const page=render(<OfflineStatus locale="en" actions={[pending,pending,{actionId:'two',state:'blocked'}]}/>)
 expect(screen.getByText('Waiting actions 2')).toBeVisible()
 page.rerender(<OfflineStatus locale="en" actions={[pending,{actionId:'two',state:'confirmed'}]}/>)
 expect(screen.getByText('Waiting actions 1')).toBeVisible()
})
