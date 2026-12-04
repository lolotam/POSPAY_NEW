'use client'

import {
  Children,
  cloneElement,
  isValidElement,
  useEffect,
  useRef,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from 'react'
import { cn } from '@/lib/utils'

/**
 * How far inside the viewport a block has to be before it is revealed.
 *
 * Every side needs a unit: the browser rejects a bare `0` here and throws,
 * which would take the whole page down with it.
 */
export const REVEAL_ROOT_MARGIN = '0px 0px -18% 0px'

interface RevealProps {
  children: ReactNode
  className?: string
  style?: CSSProperties
  /** The element the block is drawn as. */
  as?: 'div' | 'section' | 'li' | 'article'
}

/**
 * The reveal of a block of content.
 *
 * One IntersectionObserver marks the block the first time it comes into view;
 * the stylesheet does the rest, so nothing animates that the browser cannot
 * draw. The block keeps its box, so the page never shifts.
 *
 * The hidden state is armed by the observer itself and only for a block below
 * the fold, so content that is already on the screen never flashes, and a
 * script that never loads leaves the whole page visible.
 *
 * The mark is written on the element itself rather than held in state: the
 * observer is the only thing that decides, and the markup that reaches the
 * browser is the same on the server and on the client.
 */
export function Reveal({ children, className, style, as = 'div' }: RevealProps) {
  const ref = useRef<HTMLElement>(null)

  useEffect(() => {
    const element = ref.current
    if (!element) return

    if (typeof IntersectionObserver === 'undefined') {
      element.setAttribute('data-shown', '')
      return
    }

    // A block that is already on the screen, or above it, is shown at once:
    // arming it would make visible content vanish and animate in again.
    if (element.getBoundingClientRect().top < window.innerHeight) {
      element.setAttribute('data-shown', '')
      return
    }

    element.setAttribute('data-armed', '')

    // `show` is hoisted, so it reads a name that is never null rather than the
    // narrowed one.
    const node: HTMLElement = element

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          show()
          break
        }
      },
      { rootMargin: REVEAL_ROOT_MARGIN },
    )

    // A control the visitor reaches with the keyboard before the observer
    // reveals the block shows the block at once, and the observer stops: the
    // stylesheet alone cannot keep a revealed block revealed once the focus
    // leaves it.
    function show() {
      node.setAttribute('data-shown', '')
      observer.disconnect()
      node.removeEventListener('focusin', show)
    }

    element.addEventListener('focusin', show)
    observer.observe(element)

    return () => {
      observer.disconnect()
      element.removeEventListener('focusin', show)
      element.removeAttribute('data-armed')
    }
  }, [])

  const Tag = as as 'div'

  return (
    <Tag
      ref={ref as React.Ref<HTMLDivElement>}
      data-lp-reveal=""
      className={cn(className)}
      style={style}
    >
      {children}
    </Tag>
  )
}

/**
 * A group of reveals that come in one after the other.
 *
 * Every child gets `--lp-i`, its place in the group, and the stylesheet turns
 * that into an 80ms step.
 */
interface RevealGroupProps {
  children: ReactNode
  className?: string
  /** The step between two children; the default is one step of 80ms. */
  step?: number
}

export function RevealGroup({ children, className, step = 1 }: RevealGroupProps) {
  const items = Children.toArray(children)

  return (
    <div className={cn(className)}>
      {items.map((child, index) => {
        if (!isValidElement(child)) return child

        const props = child.props as { style?: CSSProperties }
        return cloneElement(child as ReactElement<{ style?: CSSProperties }>, {
          style: { ...props.style, '--lp-i': index * step } as CSSProperties,
        })
      })}
    </div>
  )
}
