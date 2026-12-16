import { button, primary, touchTarget } from '../presentation'

test.each([touchTarget,button,primary])('44px pointer target %s',classes=>{
  expect(classes.split(' ')).toEqual(expect.arrayContaining(['min-h-[44px]','min-w-[44px]']))
})
