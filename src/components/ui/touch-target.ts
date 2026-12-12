/**
 * The hit area of the controls (the design system, "Responsive").
 *
 * On a phone and on a tablet every control the user can touch is at least
 * 44px tall, and an icon-only control is at least 44px wide as well. The
 * control keeps the look it has; only the area the finger lands on grows.
 * Above 1280px the controls take the size of the desktop grid again.
 */

/** The height every control keeps below 1280px. */
export const touchHeight = 'min-h-[44px] xl:min-h-0'

/** The height and the width of an icon-only control below 1280px. */
export const touchBox = 'min-h-[44px] min-w-[44px] xl:min-h-0 xl:min-w-0'

/**
 * A checkbox of the theme of the application: the box of the control is the
 * size of the rule below 1280px and the small square is drawn inside it, so
 * the look of the control never changes.
 */
export const touchCheckbox =
  'relative inline-flex size-[44px] xl:size-5 shrink-0 items-center justify-center rounded border-0 bg-transparent p-0 text-pp-primary-fg transition-colors ' +
  'before:absolute before:inset-0 before:m-auto before:size-5 before:rounded before:border before:border-pp-border-strong before:bg-pp-surface ' +
  'data-checked:before:border-pp-primary data-checked:before:bg-pp-primary data-disabled:opacity-50 ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pp-ring'

/**
 * The same checkbox on the dark theme of the pages of the account.
 */
export const touchCheckboxDark =
  'relative inline-flex size-[44px] xl:size-5 shrink-0 items-center justify-center rounded border-0 bg-transparent p-0 text-emerald-500 cursor-pointer transition-colors ' +
  'before:absolute before:inset-0 before:m-auto before:size-3.5 before:rounded before:border before:border-white/20 before:bg-white/5 ' +
  'data-checked:before:border-emerald-500 data-checked:before:bg-emerald-500 data-checked:text-white ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500/60'

/**
 * The smaller checkbox of the theme of the application: the same hit area and
 * a square of fourteen pixels.
 */
export const touchCheckboxSmall =
  'relative inline-flex size-[44px] xl:size-5 shrink-0 items-center justify-center rounded border-0 bg-transparent p-0 text-pp-primary-fg transition-colors ' +
  'before:absolute before:inset-0 before:m-auto before:size-3.5 before:rounded before:border before:border-pp-border before:bg-pp-surface ' +
  'data-checked:before:border-pp-primary data-checked:before:bg-pp-primary data-disabled:opacity-50 ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pp-ring'

/**
 * The mark of a checked box of the touch size: it sits on the small square
 * the control draws.
 */
export const touchCheckboxMark = 'relative z-10 flex size-5 items-center justify-center'

/** The mark of the smaller square. */
export const touchCheckboxMarkSmall = 'relative z-10 flex size-3.5 items-center justify-center'

/** The mark of the dark theme, whose square is the smaller one. */
export const touchCheckboxMarkDark = 'relative z-10 flex size-3.5 items-center justify-center'
