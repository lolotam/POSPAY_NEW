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
