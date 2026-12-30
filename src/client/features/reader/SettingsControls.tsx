import { Switch } from '@base-ui/react/switch'
import type { MessageDescriptor } from '@lingui/core'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useId, useRef } from 'react'
import { switchRoot, switchThumb } from '~/client/features/ask-voice/MicButton'
import { cn } from '~/client/lib/cn'

const FONT_FILES = '.ttf,.otf,.woff,.woff2'

export const fontButton =
  'inline-flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-r-line px-3.5 py-2 text-[13.5px] transition hover:border-r-accent/50 eink:min-h-12'

/** A file input that looks like the buttons beside it, its label. */
export function FontFileButton({
  testId,
  hintId,
  onChoose,
  children,
}: {
  testId: string
  hintId?: string
  onChoose: (file: File, input: HTMLInputElement) => void
  children: React.ReactNode
}) {
  return (
    <label
      className={cn(
        fontButton,
        'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-r-accent forced-colors:has-[:focus-visible]:outline-2 forced-colors:has-[:focus-visible]:outline-[Highlight]',
      )}
    >
      {children}
      <input
        type="file"
        accept={FONT_FILES}
        data-testid={testId}
        aria-describedby={hintId}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          if (file) onChoose(file, event.currentTarget)
          /** So choosing the same file again, after a problem, is a change too. */
          event.currentTarget.value = ''
        }}
        className="sr-only"
      />
    </label>
  )
}

/**
 * A native colour picker with its label. React's `onChange` on an input is the DOM's `input`, which fires at each step
 * of a drag, so the `change` the picker fires once a colour is chosen is listened for on the element itself.
 */
export function ColorField({
  label,
  testId,
  value,
  onInput,
  onCommit,
}: {
  label: string
  testId: string
  value: string
  onInput: (value: string) => void
  onCommit: (value: string) => void
}) {
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const input = field.current
    if (!input) return
    const committed = () => onCommit(input.value.toLowerCase())
    input.addEventListener('change', committed)
    return () => input.removeEventListener('change', committed)
  }, [onCommit])
  return (
    <label className="flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded-xl border border-r-line px-3 py-1.5 text-[13.5px] eink:min-h-12">
      {label}
      <input
        ref={field}
        type="color"
        data-testid={testId}
        value={value}
        onChange={(event) => onInput(event.target.value.toLowerCase())}
        className="h-8 w-10 cursor-pointer rounded-md border border-r-line bg-transparent"
      />
    </label>
  )
}

/** An on/off setting: its name, with the switch at the end of the row, and a line on what it does if it needs one. */
export function SettingSwitch({
  label,
  hint,
  testId,
  checked,
  onChange,
}: {
  label: string
  hint?: string
  testId: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  const hintId = useId()
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: Switch.Root renders the switch button this label wraps
    <label className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl border border-r-line px-3.5 py-2.5 text-[13.5px]">
      <span className="flex flex-col gap-0.5">
        {label}
        {hint && (
          <span id={hintId} className="text-[12.5px] leading-snug text-r-muted">
            {hint}
          </span>
        )}
      </span>
      <Switch.Root
        checked={checked}
        onCheckedChange={onChange}
        aria-label={label}
        aria-describedby={hint ? hintId : undefined}
        data-testid={testId}
        className={switchRoot}
      >
        <Switch.Thumb className={switchThumb} />
      </Switch.Root>
    </label>
  )
}

/** A line below a group of choices that says what doesn't follow them. */
export function Note({ children }: { children: React.ReactNode }) {
  return <p className="mt-2 text-[12.5px] leading-snug text-r-muted">{children}</p>
}

/**
 * A reading aid that starts from the settings, as a button; while it can't start, it is disabled, with why below it.
 */
export function AidButton({
  label,
  testId,
  off,
  onClick,
}: {
  label: string
  testId: string
  off: string | null
  onClick: () => void
}) {
  const offId = useId()
  return (
    <div>
      <button
        type="button"
        data-testid={testId}
        disabled={off !== null}
        aria-describedby={off ? offId : undefined}
        onClick={onClick}
        className="flex min-h-11 w-full items-center rounded-xl border border-r-line px-3.5 py-2.5 text-start text-[13.5px] transition hover:border-r-accent/50 disabled:cursor-default disabled:opacity-50 disabled:hover:border-r-line eink:min-h-12"
      >
        {label}
      </button>
      {off && (
        <p id={offId} className="mt-1 px-1 text-[12.5px] leading-snug text-r-muted">
          {off}
        </p>
      )}
    </div>
  )
}

export function Group({
  label,
  children,
  last,
}: {
  label: string
  children: React.ReactNode | ((labelId: string) => React.ReactNode)
  last?: boolean
}) {
  const id = useId()
  return (
    <div className={cn(!last && 'mb-5')}>
      <p id={id} className="mb-2 text-[11px] font-bold tracking-[0.12em] text-r-muted uppercase">
        {label}
      </p>
      {typeof children === 'function' ? children(id) : children}
    </div>
  )
}

export function NamedRadioGroup<V extends string, Option extends { value: V; label: string }>({
  names,
  ...props
}: Omit<Parameters<typeof RadioGroup<V, Option>>[0], 'children'> & {
  names: Record<V, MessageDescriptor>
}) {
  const { t } = useLingui()
  return <RadioGroup {...props}>{(option) => <span className="text-[13px]">{t(names[option.value])}</span>}</RadioGroup>
}

export function RadioGroup<V extends string, Option extends { value: V; label: string }>({
  label,
  name,
  testId,
  options,
  value,
  disabled = [],
  onChange,
  columns = 3,
  last,
  footer,
  children,
}: {
  label: string
  name: string
  testId: string
  options: readonly Option[]
  value: V
  /** The choices that can't be made now; the footer says why. */
  disabled?: readonly V[]
  onChange: (value: V) => void
  columns?: 2 | 3
  last?: boolean
  /** What shows below the choices, such as the fields for the chosen one. */
  footer?: React.ReactNode
  children: (option: Option) => React.ReactNode
}) {
  return (
    <Group label={label} last={last}>
      {(labelId) => (
        <>
          <div
            role="radiogroup"
            data-testid={testId}
            aria-labelledby={labelId}
            className={cn('grid gap-2', columns === 2 ? 'grid-cols-2' : 'grid-cols-3')}
          >
            {options.map((option) => (
              <RadioTile
                key={option.value}
                name={name}
                testId={`${testId}-option`}
                value={option.value}
                checked={value === option.value}
                disabled={disabled.includes(option.value)}
                onChange={() => onChange(option.value)}
              >
                {children(option)}
              </RadioTile>
            ))}
          </div>
          {footer}
        </>
      )}
    </Group>
  )
}

export function RadioTile({
  name,
  testId,
  value,
  checked,
  disabled = false,
  onChange,
  children,
}: {
  name: string
  testId: string
  value: string
  checked: boolean
  disabled?: boolean
  onChange: () => void
  children: React.ReactNode
}) {
  return (
    <label
      className={cn(
        'flex min-h-11 flex-col items-center justify-center gap-1.5 rounded-xl border px-2 py-2.5 transition eink:min-h-12 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-r-accent forced-colors:has-[:focus-visible]:outline-2 forced-colors:has-[:focus-visible]:outline-[Highlight]',
        checked
          ? 'border-r-accent bg-r-accent text-r-paper forced-colors:bg-[SelectedItem] forced-colors:text-[SelectedItemText] forced-colors:forced-color-adjust-none'
          : cn('border-r-line', !disabled && 'hover:border-r-accent/50'),
        disabled ? 'cursor-default opacity-50' : 'cursor-pointer',
      )}
    >
      <input
        type="radio"
        name={name}
        data-testid={testId}
        data-key={value}
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        className="sr-only"
      />
      {children}
    </label>
  )
}

export function StepButton({
  label,
  testId,
  disabled,
  onClick,
  children,
}: {
  label: string
  testId: string
  disabled: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="flex h-11 items-center gap-0.5 rounded-xl border border-r-line px-2.5 transition hover:border-r-accent/50 disabled:opacity-35 eink:h-12"
    >
      {children}
    </button>
  )
}
