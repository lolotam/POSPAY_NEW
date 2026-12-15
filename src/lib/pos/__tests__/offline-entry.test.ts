import {screen} from '@testing-library/react'
import ar from '../../../../messages/ar/errors.json'
import en from '../../../../messages/en/errors.json'

jest.mock('../offline/store',()=>({
  openStore:async()=>{throw new DOMException('Storage unavailable','InvalidStateError')},
}))

afterEach(()=>{
  localStorage.removeItem('pospay-register-language')
  document.body.replaceChildren()
})

it.each(['ar','en'])('announces storage initialization failure and keeps locked recovery in %s',async locale=>{
  localStorage.setItem('pospay-register-language',locale)
  document.body.innerHTML='<main id="register"><h1>Register locked</h1><a href="/login">Recover online</a></main>'
  await jest.isolateModulesAsync(async()=>{await import('../offline/entry')})
  expect(await screen.findByRole('alert')).toHaveTextContent((locale==='ar'?ar:en).codes.OFFLINE_STORAGE)
  expect(screen.getByRole('heading')).toHaveTextContent('Register locked')
  expect(screen.getByRole('link')).toHaveAttribute('href','/login')
  expect(screen.queryByRole('button')).toBeNull()
})
