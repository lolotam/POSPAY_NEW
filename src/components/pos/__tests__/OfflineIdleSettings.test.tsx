import { fireEvent, screen, waitFor } from '@testing-library/react'
import { renderWithIntl } from '@/test-utils/intl'
import { OfflineIdleSettings } from '../OfflineIdleSettings'

it.each(['ar','en'] as const)('labels the form and preserves the key after transport loss in %s', async locale => {
  const original = global.fetch
  const mock = jest.fn()
    .mockResolvedValueOnce({ok:true,json:async()=>({currency:'KWD',revision:'0',idleMinutes:5})})
    .mockRejectedValueOnce(Error('offline'))
    .mockResolvedValueOnce({ok:true,json:async()=>({currency:'KWD',revision:'1',idleMinutes:6})})
  global.fetch = mock
  try {
    renderWithIntl(<OfflineIdleSettings/>,{locale})
    const minutes = await screen.findByDisplayValue('5')
    expect(minutes).toHaveAccessibleName()
    fireEvent.input(minutes,{target:{value:'6'}})
    fireEvent.input(screen.getByRole('textbox'),{target:{value:'Policy'}})
    const save = screen.getByRole('button')
    fireEvent.click(save)
    await waitFor(()=>expect(mock).toHaveBeenCalledTimes(2))
    await waitFor(()=>expect(save).toBeEnabled())
    fireEvent.click(save)
    await waitFor(()=>expect(mock).toHaveBeenCalledTimes(3))
    expect(mock.mock.calls[1][1].headers['Idempotency-Key']).toBeTruthy()
    expect(mock.mock.calls[2][1]).toEqual(mock.mock.calls[1][1])
    expect(JSON.parse(mock.mock.calls[2][1].body)).toEqual({expectedRevision:'0',currency:'KWD',idleMinutes:6,reason:'Policy'})
  } finally { global.fetch=original }
})

it.each(['ar','en'] as const)('allows a credit manager to freeze credit without submitting idle settings in %s',async locale=>{
 const original=global.fetch
 const credit={customerCap:'10.000',deviceCap:'50.000',source:'currency_default'}
 const mock=jest.fn().mockResolvedValueOnce({ok:true,json:async()=>({currency:'KWD',revision:'3',credit})})
   .mockResolvedValueOnce({ok:true,json:async()=>({revision:'4',currency:'KWD',credit:{customerCap:'0.000',deviceCap:'50.000'}})})
 global.fetch=mock
 try{
   renderWithIntl(<OfflineIdleSettings/>,{locale})
   const cap=await screen.findByDisplayValue('10.000')
   expect(cap).toHaveAccessibleName()
   expect(screen.queryByRole('spinbutton')).toBeNull()
   fireEvent.input(screen.getByDisplayValue(''),{target:{value:'Policy'}})
   fireEvent.input(cap,{target:{value:'0.0001'}})
   expect(screen.getByRole('button')).toBeDisabled()
   fireEvent.input(cap,{target:{value:'0.000'}})
   fireEvent.click(screen.getByRole('button'))
   await waitFor(()=>expect(mock).toHaveBeenCalledTimes(2))
   expect(JSON.parse(mock.mock.calls[1][1].body)).toEqual({reason:'Policy',currency:'KWD',expectedRevision:'3',
     credit:{customerCap:'0.000',deviceCap:'50.000'}})
 }finally{global.fetch=original}
})
