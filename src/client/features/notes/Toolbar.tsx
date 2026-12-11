import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { Eraser, Highlighter, Lasso, PenLine, Redo2, Undo2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '~/client/lib/cn'
import { STROKE_WIDTHS, type StrokeWidth } from '~/shared/notes/format'
import {
  HIGHLIGHTER_COLORS,
  type Ink,
  inkShade,
  PAGE_COLOR_CHOICES,
  type PageColor,
  type PageColorChoice,
  PEN_COLORS,
} from '~/shared/notes/palette'
import { chooseColor, chooseTool, chooseWidth, type ToolName, type ToolState } from './tools'

/** Each palette id's name, as a swatch is called. */
export const COLOR_NAMES: Record<Ink['color'], MessageDescriptor> = {
  ink: msg`Ink`,
  red: msg`Red`,
  blue: msg`Blue`,
  green: msg`Green`,
  yellow: msg`Yellow`,
  pink: msg`Pink`,
}

const WIDTH_NAMES: Record<StrokeWidth, MessageDescriptor> = { fine: msg`Fine`, medium: msg`Medium`, bold: msg`Bold` }

/** The dot that shows each width, in CSS pixels. */
const WIDTH_DOTS: Record<StrokeWidth, number> = { fine: 4, medium: 7, bold: 11 }

const TOOL_BUTTONS: { tool: ToolName; label: MessageDescriptor; icon: ReactNode }[] = [
  { tool: 'pen', label: msg`Pen`, icon: <PenLine className="size-[18px]" aria-hidden /> },
  { tool: 'highlighter', label: msg`Highlighter`, icon: <Highlighter className="size-[18px]" aria-hidden /> },
  { tool: 'eraser', label: msg`Eraser`, icon: <Eraser className="size-[18px]" aria-hidden /> },
  { tool: 'select', label: msg`Select`, icon: <Lasso className="size-[18px]" aria-hidden /> },
]

/** One toolbar button: a 44 px target, marked pressed while its choice is the one in use. */
export function ToolButton({
  label,
  pressed,
  disabled,
  onClick,
  children,
  testId,
}: {
  label: string
  pressed?: boolean
  disabled?: boolean
  onClick: () => void
  children: ReactNode
  testId: string
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      data-testid={testId}
      className={cn(
        'inline-flex size-11 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-panel hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent',
        pressed && 'bg-panel text-ink ring-2 ring-accent/60',
      )}
    >
      {children}
    </button>
  )
}

export const Divider = () => <span className="mx-1 h-6 w-px shrink-0 bg-line" aria-hidden />

/** Undo and redo, each disabled while there is nothing for it to do. */
export interface HistoryControls {
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
}

/** The swatches of the tool in hand: none for the eraser or the Select tool. */
function swatchesOf(tools: ToolState): Ink[] {
  if (tools.tool === 'pen') return PEN_COLORS.map((color) => ({ tool: 'pen', color }))
  if (tools.tool === 'highlighter') return HIGHLIGHTER_COLORS.map((color) => ({ tool: 'highlighter', color }))
  return []
}

/** The drawing tools: pen, highlighter, eraser or Select, the tool's colours, the pen's widths, and undo and redo. */
export function Toolbar({
  tools,
  pageColor,
  onTools,
  history,
  children,
}: {
  tools: ToolState
  pageColor: PageColor
  onTools: (tools: ToolState) => void
  history: HistoryControls
  /** More controls after undo and redo, such as the page colour. */
  children?: ReactNode
}) {
  const { t } = useLingui()
  const swatches = swatchesOf(tools)
  const current = tools.tool === 'pen' ? tools.pen.color : tools.highlighter.color
  return (
    <fieldset
      aria-label={t`Drawing tools`}
      className="m-0 flex min-w-0 flex-wrap items-center gap-0.5 rounded-[22px] border border-line bg-surface px-2 py-1"
    >
      {TOOL_BUTTONS.map(({ tool, label, icon }) => (
        <ToolButton
          key={tool}
          label={t(label)}
          pressed={tools.tool === tool}
          onClick={() => onTools(chooseTool(tools, tool))}
          testId="note-tool"
        >
          {icon}
        </ToolButton>
      ))}
      {swatches.length > 0 && <Divider />}
      {swatches.map((swatch) => (
        <ToolButton
          key={swatch.color}
          label={t(COLOR_NAMES[swatch.color])}
          pressed={current === swatch.color}
          onClick={() => onTools(chooseColor(tools, swatch.color))}
          testId="note-color"
        >
          <span
            className="size-6 rounded-full border border-line"
            style={{ background: inkShade(swatch, pageColor) }}
            aria-hidden
          />
        </ToolButton>
      ))}
      {tools.tool === 'pen' && (
        <>
          <Divider />
          {STROKE_WIDTHS.map((width) => (
            <ToolButton
              key={width}
              label={t(WIDTH_NAMES[width])}
              pressed={tools.pen.width === width}
              onClick={() => onTools(chooseWidth(tools, width))}
              testId="note-width"
            >
              <span
                className="rounded-full bg-current"
                style={{ width: WIDTH_DOTS[width], height: WIDTH_DOTS[width] }}
                aria-hidden
              />
            </ToolButton>
          ))}
        </>
      )}
      <Divider />
      <ToolButton label={t`Undo`} disabled={!history.canUndo} onClick={history.onUndo} testId="note-undo">
        <Undo2 className="size-[18px]" aria-hidden />
      </ToolButton>
      <ToolButton label={t`Redo`} disabled={!history.canRedo} onClick={history.onRedo} testId="note-redo">
        <Redo2 className="size-[18px]" aria-hidden />
      </ToolButton>
      {children}
    </fieldset>
  )
}

const PAGE_COLOR_NAMES: Record<PageColorChoice, MessageDescriptor> = {
  auto: msg`Auto`,
  light: msg`Light`,
  dark: msg`Dark`,
}

/** The page colour: Auto follows the site theme, or Light or Dark whatever the theme. */
export function PageColorPicker({
  choice,
  onChoose,
}: {
  choice: PageColorChoice
  onChoose: (choice: PageColorChoice) => void
}) {
  const { t } = useLingui()
  return (
    <fieldset aria-label={t`Page colour`} className="m-0 flex min-w-0 items-center gap-0.5 border-0 p-0">
      {PAGE_COLOR_CHOICES.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={choice === option}
          onClick={() => onChoose(option)}
          data-testid="note-page-color"
          className={cn(
            'inline-flex h-11 items-center rounded-full px-3 text-[13.5px] font-semibold text-muted transition hover:bg-panel hover:text-ink',
            choice === option && 'bg-panel text-ink ring-2 ring-accent/60',
          )}
        >
          {t(PAGE_COLOR_NAMES[option])}
        </button>
      ))}
    </fieldset>
  )
}
