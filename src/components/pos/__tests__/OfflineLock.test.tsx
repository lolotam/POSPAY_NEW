import {render,screen,fireEvent,act} from '@testing-library/react'
import {OfflineLock} from '../OfflineLock'

it('starts locked, drops private content on inactivity and invalidates a pending unlock when scope changes',async()=>{
 jest.useFakeTimers()
 const release=jest.fn()
 const unlock=jest.fn(async()=>({title:'Private menu',entryNumber:'A1-1',release}))
 const props={locale:'en' as const,identity:'A',idleMinutes:1,unlock}
 try{
   const page=render(<OfflineLock {...props}/>)
   expect(screen.queryByText('Private menu')).toBeNull()
   expect(document.querySelector('input')).toBeNull()
   await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Unlock'}))})
   expect(screen.getByText('Private menu')).toBeVisible()
   expect(screen.getByText('A1-1')).toBeVisible()
   act(()=>{jest.advanceTimersByTime(59000);fireEvent.keyDown(window);jest.advanceTimersByTime(1000)})
   expect(release).toHaveBeenCalledTimes(1)
   expect(screen.queryByText('A1-1')).toBeNull()
   expect(screen.queryByText('Private menu')).toBeNull()
   await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'Unlock'}));page.rerender(<OfflineLock {...props} identity="B"/>)})
   expect(screen.queryByText('Private menu')).toBeNull()
 }finally{jest.useRealTimers()}
})
