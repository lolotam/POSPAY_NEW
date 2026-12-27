# ui-sdk trial: Button, Input, Label
> Scoped source for [LANG](../../modules/localization/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
## Goal and scope

Replace the native roots inside PosPay’s `Button`, `Input`, and `Label` wrappers with the corresponding `@ui-sdk/react` parts. The owner’s 2026-12-02 decision makes the existing PosPay rendering the visual baseline, including focus, hover, disabled, and loading states. Every current caller must compile and work without edits.

This station covers the three wrappers, their scoped styling, their unit tests, and the Jest configuration needed to load the real SDK. Other components, caller migrations, translation infrastructure, SDK upgrades, and global theme changes are out of scope. No caller change is expected.

## Files and public contracts

| File | Required change |
|---|---|
| `src/components/ui/button.tsx` | Use the named `Button` from `@ui-sdk/react/button` as the native button root, imported under a local alias. Preserve `Button`, `ButtonProps`, `buttonVariants`, and `Button.displayName`. |
| `src/components/ui/input.tsx` | Use the named `Input` from `@ui-sdk/react/input` as a standalone native input. Preserve `Input`, `InputProps`, and `Input.displayName`. |
| `src/components/ui/label.tsx` | Use the named `Label` from `@ui-sdk/react/label` as the native label. Preserve `Label` and `Label.displayName`. |
| `src/app/globals.css` | Add wrapper-scoped corrections for SDK stylesheet declarations that would change the baseline. Keep the existing imports, layer order, and `.dark` variant. |
| `jest.config.js` | Transform the installed React and core SDK packages for the existing CommonJS Jest runtime. |
| `src/components/ui/__tests__/{button,input,label}.test.tsx` | Add Testing Library coverage against the real wrappers and installed SDK parts. |
| `docs/pospay/specs/ui-sdk-trial-button-input-label.md` | The orchestrator saves this specification with the station. |

`src/components/ui/index.ts` already re-exports `Button`, `buttonVariants`, `Input`, and `Label`. Preserve those exports and the existing direct-import paths. Keep `buttonVariants` usable as a standalone class generator, including on elements outside the wrapper.

## Behaviour that must stay identical

### Button

- Keep `ButtonProps` as `React.ButtonHTMLAttributes<HTMLButtonElement>` plus `VariantProps<typeof buttonVariants>`, `loading?: boolean`, `leftIcon?: React.ReactNode`, and `rightIcon?: React.ReactNode`. Keep the current CVA definitions and `cn` merge order, including caller `className` overrides.
- Support all nine variants: `default`, `destructive`, `outline`, `secondary`, `ghost`, `link`, `success`, `warning`, and `brand`. Support all eight sizes: `xs`, `sm`, `default`, `lg`, `xl`, `icon`, `mobile-lg`, and `mobile-sm`. Defaults remain `variant="default"`, `size="default"`, and `fullWidth={false}`.
- Pass `type="submit"` to the SDK when the caller omits `type` or supplies `undefined`. Honour explicit `button`, `submit`, and `reset`. The SDK otherwise defaults to `button`, which would silently break form submission. Preserve `form`, `name`, `value`, and the caller’s ability to cancel submission with `event.preventDefault()`.
- Compute native disabled state from `disabled || loading`, retaining the existing `aria-disabled` behaviour and caller-supplied ARIA attributes. Leave `focusableWhenDisabled` off. A disabled or loading button cannot activate or submit and is skipped by Tab.
- Keep the existing loading presentation. The root becomes `relative`, the centred absolute overlay contains the `h-4 w-4 animate-spin` `Loader2`, and the original content stays mounted with `invisible` so the button keeps its dimensions. Preserve the leading icon, children, and trailing icon order and their existing spans.
- **Async click decision:** keep loading under caller control. Invoke the caller’s `onClick` synchronously with the original React mouse event and return `undefined` to the SDK, even when the handler returns a Promise. Do not await, return, catch, or otherwise take ownership of that Promise. This preserves repeat presses, caller error handling, and native form behaviour. Set the internal `pendingAnnouncement` to `""`. Neither Arabic nor English pages should acquire a delayed “Loading” announcement for a state this wrapper does not enter. The root layout currently declares `lang="en"`, so document language would also be an unsuitable basis for choosing Arabic copy.

### Input

- Keep `InputProps` as `Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'>` plus `size?: 'default' | 'sm' | 'lg' | 'mobile'`. Consume `size` in the wrapper. It must never become a native numeric `size` attribute.
- Keep the current base classes, responsive `sm:text-sm`, file-button and placeholder styles, and caller `className` precedence. The size classes remain:

  | Size | Classes |
  |---|---|
  | `default` or omitted | `h-8 px-2.5 py-1 text-sm` |
  | `sm` | `h-7 px-2 py-0.5 text-xs` |
  | `lg` | `h-9 px-3 py-1.5 text-sm` |
  | `mobile` | `h-11 px-4 py-2.5 text-base min-h-[44px]` |

- Forward `type` unchanged. An omitted type retains native text-input behaviour. Preserve controlled and uncontrolled input, form reset, `checked`/`defaultChecked` where applicable, and native `onChange` delivery exactly once with the React event. Preserve `id`, `name`, validation attributes, file input behaviour, and caller keyboard and selection handlers.
- The installed SDK types narrow `value` and `defaultValue` to strings and omit native `onSelect` from the part’s `Native` type. Keep the broader PosPay API. Adapt these at the native element boundary using the documented `render` composition where necessary. Preserve React DOM semantics for numbers and readonly string arrays, including `0`, empty strings, and absence of a value. Do not initialise a file input to a non-empty value or replace `onChange` with the SDK’s string-valued `onValueChange`.
- Render the input alone. The SDK documents Escape-to-clear as `InputGroup` behaviour. A standalone text input must retain its text on Escape and allow the caller or enclosing dialog to receive the key.

### Label and refs

- Keep `React.LabelHTMLAttributes<HTMLLabelElement>`, including `htmlFor`, children, `className`, and native events. Preserve `text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70` and merge caller classes last. The root remains a real `<label>` supporting explicit and wrapping associations. Clicking an associated native input label focuses or activates the input once.
- Retain the existing `React.forwardRef` wrappers. React 19 SDK parts accept `ref` as a prop. Pass the forwarded ref to the corresponding part so its own ref and the caller’s ref reach the same `HTMLButtonElement`, `HTMLInputElement`, or `HTMLLabelElement`. Any `render` adaptation must preserve the SDK’s merged handlers, attributes, and ref. No extra DOM parent is needed.

## Behaviour that intentionally changes

- The roots expose SDK `data-slot` and applicable state attributes. The SDK may maintain accessibility metadata, such as filled or invalid state on an input. These attributes must not introduce a visual difference.
- SDK Label can name and activate supported non-native controls and suppress text selection on double-click. Native label associations and activation counts remain part of the compatibility contract.
- An omitted Button `type` may now appear in the DOM as the explicit attribute `type="submit"`. Its effective form action stays the same.

## CSS parity

Capture the baseline **before** switching the roots. `web.css` is imported into `components` and declares its own `ui-sdk` sublayer. Tailwind utilities win where they declare a property. They leave gaps elsewhere, including borders on solid buttons, backgrounds and inherited colours on ghost/link buttons, and padding on icon buttons.

Give the migrated roots private wrapper markers. Add narrowly scoped corrections in the `components` layer after the SDK import, below Tailwind utilities. Set affected properties to their measured pre-migration values. Preserve inheritance where the original inherits, transparent fills where it is transparent, and zero border width where it has no visible border. Keep the markers out of the exported `buttonVariants` output.

Cover resting and interactive rules, including SDK hover fills, cursor, user selection, gap, padding, font shorthand, focus outline and offset, disabled opacity, input minimum width, placeholder, and invalid border. Inspect Label in its actual markup; the SDK’s grouped-control label selector can already match native labels. Change only properties for which the new root introduces a difference. Preserve SDK slot/state attributes, caller utilities, and inline styles. A global slot reset or a change to root `color-scheme` would affect unrelated components.

## Unit tests and Jest

Keep the existing `ts-jest` preset, jsdom, setup file, module mappings, and test discovery. Widen the existing transform from TypeScript-only to `^.+\\.[tj]sx?$` using `ts-jest` in its CommonJS mode. The project `tsconfig.json` already enables `allowJs`. Set `transformIgnorePatterns` to `['/node_modules/(?!@ui-sdk/(?:react|core)/)']` so both packages’ distributed `.js` files reach the transformer. The allowlist alone would still leave JavaScript untransformed. Exercise real package entry points without SDK mocks.

| Suite | Required assertions |
|---|---|
| Button appearance and API | Parameterise all nine variants and eight sizes against representative **existing** class tokens. Cover omitted defaults, `fullWidth`, caller class overrides, standalone `buttonVariants`, and the barrel export. Verify icon order and loading overlay, hidden-but-mounted content, and restoration after loading. |
| Button interaction | Mount inside a form. Assert one submit for omitted and explicit `submit`, no submit for `button`, restoration for `reset`, and cancellation by the original click event. Exercise Enter and Space on an enabled button. Assert that disabled and loading buttons block activation and are skipped by Tab. Verify the ref is the actual focusable button. |
| Button async compatibility | Return a deferred Promise from `onClick`. Activate twice before it settles and assert two calls, no automatic disabled/busy/pending state, and no SDK announcement after one second. Settle the Promise and restore timers. Exercise explicit `loading` separately. |
| Input | Parameterise all four sizes, omitted size, caller overrides, and absence of a DOM `size` attribute. Test a controlled change with the original React event and one callback per edit, uncontrolled editing and reset, numeric zero, native `onSelect`, explicit and omitted `type`, checkbox checked state, and file selection. Verify disabled/read-only behaviour, ref identity and focus, and Escape retaining a standalone text value while bubbling. |
| Label | Assert native element and ref identity, default and caller classes, `htmlFor`, accessible name via `getByRole` or `getByLabelText`, and focus after a label click. A wrapping-label checkbox test must show exactly one toggle. |

## Definition of done

1. Compare old and new roots in the same browser with identical data, parent styles, viewport, fonts, and interaction state. Record computed styles and bounding boxes for every Button variant and size, every Input size, and Label. Compare resting, hover, keyboard focus-visible, active, disabled, loading, placeholder, invalid, and peer-disabled states where applicable. Include inherited text colour and backgrounds, border widths and colours, dimensions, padding, gap, font, shadow, outline, opacity, and cursor. A class assertion alone cannot establish parity.
2. Repeat with PosPay `.dark` both absent and present. Include a system colour preference opposite to the app theme in each direction. `web.css` uses `light-dark()` and `color-scheme`, while PosPay’s `dark:` utilities follow `.dark`. Neither system preference may introduce a new difference.
3. Compare before/after screenshots on `/invite/[token]` with a valid test invite and `/settings/notifications/sms` with the SMS form visible, each in light and dark mode. Use identical fixtures and viewports, including a narrow viewport for responsive sizing. Check label alignment, input edges and focus rings, button dimensions, and the invite submit/loading transition. Use a test response for submission. Record the routes, states, and results for review. Acceptance requires no unexplained computed-style, geometry, or screenshot difference.
4. The orchestrator runs all four gates against the implementation and records a successful exit from each:

   ```sh
   npx tsc --noEmit --incremental false -p .
   npx eslint .
   npm run validate:migrations
   npx jest --ci
   ```

5. Confirm the diff contains no caller edits and that direct and barrel imports still resolve. The visual comparisons and gate results are implementation-stage evidence. This read-only specification does not claim they have run.
