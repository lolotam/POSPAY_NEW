/**
 * The shape of the ScrollCraft adapter in `scrollcraft.mjs`.
 *
 * The adapter mounts the vendored engine on a root element and hands back
 * the two things the page needs: a way to measure again, and a way to let go.
 */
export declare function mountScrollCraft(root: HTMLElement): {
  layout: () => void
  dispose: () => void
}
