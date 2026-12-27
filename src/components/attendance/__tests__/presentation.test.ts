import { button, primary, touchTarget } from '../presentation'

const presets = Object.entries({ touchTarget, button, primary })
const minimumSizeClasses = ['min-h-[44px]', 'min-w-[44px]']
const minimumSizeUtility = /(?:^|:)!?(?:min-[hw]-|\[min-(?:height|width|block-size|inline-size):)/

test.each(presets)('%s has both 44px pointer target classes', (_name, classes) => {
  expect(classes.trim().split(/\s+/)).toEqual(expect.arrayContaining(minimumSizeClasses))
})

test.each(presets)('%s has no overriding minimum-size classes', (_name, classes) => {
  const overrides = classes.trim().split(/\s+/).filter(
    token => minimumSizeUtility.test(token) && !minimumSizeClasses.includes(token),
  )

  expect(overrides).toEqual([])
})
