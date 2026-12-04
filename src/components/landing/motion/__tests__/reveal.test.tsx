import { render } from '@testing-library/react'
import { Reveal, REVEAL_ROOT_MARGIN } from '@/components/landing/motion/Reveal'

/** One side of a root margin as a browser accepts it: a number with `px` or `%`. */
const MARGIN_SIDE = /^-?\d+(\.\d+)?(px|%)$/

/**
 * An IntersectionObserver that checks its options the way a browser does.
 *
 * jsdom has no IntersectionObserver, and a permissive stand-in would accept a
 * margin a real browser rejects. This one throws on a side without a unit, on
 * more than four sides and on a threshold outside 0..1.
 */
class StrictIntersectionObserver {
  static created: StrictIntersectionObserver[] = []

  readonly observed: Element[] = []
  disconnected = false

  constructor(
    readonly callback: IntersectionObserverCallback,
    readonly options: IntersectionObserverInit = {},
  ) {
    const sides = (options.rootMargin ?? '0px').trim().split(/\s+/)
    if (sides.length > 4 || !sides.every((side) => MARGIN_SIDE.test(side))) {
      throw new SyntaxError(
        "Failed to construct 'IntersectionObserver': rootMargin must be specified in pixels or percent.",
      )
    }

    const thresholds = ([] as number[]).concat(options.threshold ?? 0)
    if (!thresholds.every((value) => value >= 0 && value <= 1)) {
      throw new RangeError("Failed to construct 'IntersectionObserver': threshold must be in 0..1.")
    }

    StrictIntersectionObserver.created.push(this)
  }

  observe(element: Element) {
    this.observed.push(element)
  }

  unobserve() {}

  disconnect() {
    this.disconnected = true
  }

  takeRecords(): IntersectionObserverEntry[] {
    return []
  }

  /** Tells the block it has entered the viewport. */
  enter() {
    const entries = this.observed.map(
      (target) => ({ isIntersecting: true, target }) as IntersectionObserverEntry,
    )
    this.callback(entries, this as unknown as IntersectionObserver)
  }
}

describe('Reveal', () => {
  const originalObserver = window.IntersectionObserver
  const originalRect = Element.prototype.getBoundingClientRect

  /** Places every element at a distance from the top of a 800px viewport. */
  function placeBlocksAt(top: number) {
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 })
    Element.prototype.getBoundingClientRect = () =>
      ({ top, bottom: top + 100, left: 0, right: 100, width: 100, height: 100, x: 0, y: top }) as DOMRect
  }

  beforeEach(() => {
    StrictIntersectionObserver.created = []
    window.IntersectionObserver =
      StrictIntersectionObserver as unknown as typeof IntersectionObserver
  })

  afterEach(() => {
    window.IntersectionObserver = originalObserver
    Element.prototype.getBoundingClientRect = originalRect
  })

  it('gives every side of the root margin a unit, as a browser requires', () => {
    const sides = REVEAL_ROOT_MARGIN.split(' ')

    expect(sides).toHaveLength(4)
    for (const side of sides) {
      expect(side).toMatch(MARGIN_SIDE)
    }
  })

  it('observes a block below the fold without throwing, and hides it until it enters', () => {
    placeBlocksAt(2000)

    const { getByText } = render(<Reveal>Below the fold</Reveal>)
    const block = getByText('Below the fold')

    expect(StrictIntersectionObserver.created).toHaveLength(1)
    const observer = StrictIntersectionObserver.created[0]
    expect(observer.options.rootMargin).toBe(REVEAL_ROOT_MARGIN)
    expect(observer.observed).toEqual([block])
    expect(block).toHaveAttribute('data-armed')
    expect(block).not.toHaveAttribute('data-shown')
  })

  it('shows the block and stops observing once it enters the viewport', () => {
    placeBlocksAt(2000)

    const { getByText } = render(<Reveal>Below the fold</Reveal>)
    const observer = StrictIntersectionObserver.created[0]
    observer.enter()

    expect(getByText('Below the fold')).toHaveAttribute('data-shown')
    expect(observer.disconnected).toBe(true)
  })

  it('shows a block that is already on screen at once, without an observer', () => {
    placeBlocksAt(100)

    const { getByText } = render(<Reveal>Above the fold</Reveal>)

    expect(getByText('Above the fold')).toHaveAttribute('data-shown')
    expect(StrictIntersectionObserver.created).toHaveLength(0)
  })
})
