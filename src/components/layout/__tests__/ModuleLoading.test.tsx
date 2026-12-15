// The language of the screen: the loading state names itself in the
// language of the person, and the test only needs the key back.
jest.mock('next-intl', () => ({
  useTranslations: () => (key: string) => (key === 'loading.default' ? 'Loading...' : key),
}))

import { render, screen } from '@testing-library/react'
import { ModuleLoading } from '@/components/layout/ModuleLoading'

describe('ModuleLoading', () => {
  it('announces the loading in a status region that is not itself busy', () => {
    render(<ModuleLoading />)

    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('Loading...')
    expect(status).not.toHaveAttribute('aria-busy')
  })

  it('draws the skeleton of the layout of the page', () => {
    const { container: list } = render(<ModuleLoading layout="list" />)
    const { container: dashboard } = render(<ModuleLoading layout="dashboard" />)

    expect(list.innerHTML).not.toBe(dashboard.innerHTML)
  })
})
