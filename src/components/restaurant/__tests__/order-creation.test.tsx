import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithIntl } from '@/test-utils/intl'
import { FirstOrderItem } from '../FirstOrderItem'
import { TableSelector } from '@/components/pos/TableSelector'

it('selects a reserved table by keyboard',async()=>{
  const onSelect=jest.fn()
  renderWithIntl(<TableSelector tables={[{id:'reserved',name:'T1',area:null,capacity:4,status:'reserved'}]}
    onSelect={onSelect} selectedTableId="reserved"/>)
  const button=screen.getByRole('button',{name:/T1/})
  expect(button).toHaveAttribute('aria-pressed','true')
  button.focus()
  await userEvent.setup().keyboard('{Enter}')
  expect(onSelect).toHaveBeenCalledWith('reserved')
})

it('collects a first item for Orders and waitstaff without creating an empty bill',async()=>{
  const onChange=jest.fn()
  renderWithIntl(<FirstOrderItem items={[{id:'h',name:'Hummus',sellingPrice:'1.250'}]} onChange={onChange} value={null}/>)
  await userEvent.setup().click(screen.getByRole('button',{name:'Hummus'}))
  expect(onChange).toHaveBeenCalledWith({itemId:'h',quantity:1,unitPrice:'1.250'})
})
