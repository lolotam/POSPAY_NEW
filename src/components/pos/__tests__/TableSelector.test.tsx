import {screen,fireEvent} from '@testing-library/react'
import {renderWithIntl} from '@/test-utils/intl'
import {TableSelector} from '../TableSelector'
it('opens an occupied bill separately from reserved selection',()=>{
 const onSelect=jest.fn(),onOccupied=jest.fn()
 renderWithIntl(<TableSelector tables={['occupied','reserved'].map(status=>({id:status,name:status,status,capacity:2,area:null}))}
 selectedTableId={null} onSelect={onSelect} onOccupied={onOccupied}/>,{locale:'en'})
 fireEvent.click(screen.getByText('occupied'))
 fireEvent.click(screen.getByText('reserved'))
 expect(onOccupied).toHaveBeenCalledWith('occupied')
 expect(onSelect).toHaveBeenCalledTimes(1)
 expect(onSelect).toHaveBeenCalledWith('reserved')
})
