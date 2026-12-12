import { hierarchyStyles } from '@/components/settings/hierarchy-shared'

/**
 * The header the setup screen sends with the language of its own screen.
 *
 * The product sentences of the setup routes (the assistant, the fallbacks of
 * the model) are written in the language of the person who reads them. An
 * absent or unsupported value selects the product default, Arabic.
 */
export const SETUP_LOCALE_HEADER = 'x-pospay-locale'

/**
 * The styles of the setup screens.
 *
 * The screens use the primitives of ui-sdk directly, so they carry the same
 * classes the wrappers of the project carry: the look of the wizard does not
 * change with the migration.
 */
export const setupStyles = {
  buttonBase:
    'inline-flex items-center justify-center whitespace-nowrap rounded text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pp-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-60',
  buttonVariants: {
    primary:
      'bg-pp-primary text-pp-primary-fg shadow-sm hover:bg-pp-primary-hover active:brightness-90',
    outline:
      'border border-pp-border-strong bg-pp-surface text-pp-fg shadow-sm hover:bg-pp-surface-2 active:bg-pp-surface-3 active:border-pp-fg-soft',
    ghost: 'hover:bg-pp-surface-2 hover:text-pp-fg active:bg-pp-surface-3',
    success: 'bg-pp-success text-pp-primary-fg shadow-sm hover:brightness-95 active:brightness-90',
  },
  buttonSizes: {
    default: 'h-8 px-3 py-1.5 gap-1.5',
    icon: 'h-8 w-8',
  },
  field: hierarchyStyles.field,
  fieldLabel: hierarchyStyles.fieldLabel,
  fieldDescription: hierarchyStyles.fieldDescription,
  fieldError: hierarchyStyles.fieldError,
  input: hierarchyStyles.input,
  selectTrigger: hierarchyStyles.selectTrigger,
  selectContent: hierarchyStyles.selectContent,
  selectItem: hierarchyStyles.selectItem,
  checkbox: hierarchyStyles.checkbox,
} as const

export type SetupButtonVariant = keyof typeof setupStyles.buttonVariants
export type SetupButtonSize = keyof typeof setupStyles.buttonSizes

/** The classes of a button of the setup screens. */
export function setupButtonClass(
  variant: SetupButtonVariant = 'primary',
  size: SetupButtonSize = 'default',
  className?: string
): string {
  return [
    setupStyles.buttonBase,
    setupStyles.buttonVariants[variant],
    setupStyles.buttonSizes[size],
    className,
  ]
    .filter(Boolean)
    .join(' ')
}
