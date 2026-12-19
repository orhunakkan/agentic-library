import { Popover } from '@base-ui/react/popover'
import { Switch } from '@base-ui/react/switch'
import type { MessageDescriptor } from '@lingui/core'
import { Trans, useLingui } from '@lingui/react/macro'
import { BookOpen, Minus, Plus, ScrollText } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { recapOffersOn, setRecapOffers } from '~/client/features/ask/recap-offer'
import { switchRoot, switchThumb } from '~/client/features/ask-voice/MicButton'
import { cn } from '~/client/lib/cn'
import { browserStorage } from '~/client/lib/storage-keys'
import { useMediaQuery } from '~/client/lib/use-media-query'
import type { Tone } from '~/shared/content/schema'
import { intlLocale } from '~/shared/i18n/intl-locale'
import { contrast, hexRgb, luminance } from '~/shared/lib/contrast'
import { type CustomColors, MIN_CUSTOM_CONTRAST, parseCustomColors, sameCustomColors } from '~/shared/sync/sync'
import { DEFAULT_CUSTOM } from './custom-theme'
import {
  canKeepFont,
  type OwnFontProblem,
  type OwnFontSlot,
  type OwnFontView,
  ownFont as ownFontStore,
} from './own-font'
import {
  FONT_FAMILIES,
  FONT_SIZES,
  FONT_OPTIONS as FONTS,
  LAYOUT_NAMES,
  LAYOUT_OPTIONS as LAYOUTS,
  LEADING_NAMES,
  LEADING_OPTIONS as LEADINGS,
  MARGIN_NAMES,
  MARGIN_OPTIONS,
  MEASURE_NAMES,
  MEASURE_OPTIONS as MEASURES,
  ownFontFamily,
  ownFontInUse,
  PROGRESS_NAMES,
  PROGRESS_OPTIONS,
  type ReaderFont,
  type ReaderPrefs,
  SPACING_NAMES,
  SPACING_OPTIONS,
  shownWeight,
  stepFontSize,
  THEME_NAMES,
  THEME_OPTIONS as THEMES,
  WEIGHT_NAMES,
  WEIGHT_OPTIONS,
  weightChoices,
} from './prefs'
import { MOUSE_QUERY } from './ReadingRuler'

interface Props {
  tone: Tone
  prefs: ReaderPrefs
  update: (patch: Partial<ReaderPrefs>) => void
  showPanel: boolean
  syncs: boolean
  /** Shows the switch for the recap offer, which only a signed-in reader gets. */
  offersRecap: boolean
  /** The reader's own font as it stands on this page, from `useReaderPrefs`. */
  ownFont: OwnFontView
  open: boolean
  onOpenChange: (open: boolean) => void
  onClosed?: () => void
  trigger: React.ReactElement
  /** Whether read aloud or an audiobook plays, while which the reading aids that move the page can't start. */
  playing?: boolean
  /** Whether two columns show, which don't scroll, so auto-scroll can't start. */
  twoColumns?: boolean
  /** Whether the book is a vertical one, which can be set vertically or not on this device. */
  verticalBook?: boolean
  /** Starts auto-scroll; the button shows only when given. */
  onAutoScroll?: () => void
  /** Opens speed reading; the button shows only when given. */
  onSpeedRead?: () => void
}

export function SettingsPopover({
  tone,
  prefs,
  update,
  showPanel,
  syncs,
  offersRecap,
  ownFont,
  open,
  onOpenChange,
  onClosed,
  trigger,
  playing = false,
  twoColumns = false,
  verticalBook = false,
  onAutoScroll,
  onSpeedRead,
}: Props) {
  const { t } = useLingui()
  const vertical = verticalBook && prefs.vertical
  const inUse = ownFontInUse(prefs, ownFont.font)
  const weights = weightChoices(prefs.font, inUse)

  const marginsFooter = () => {
    if (vertical) return <Note>{t`Vertical text keeps its own margins.`}</Note>
    if (prefs.spread && prefs.layout === 'pages') return <Note>{t`Two columns keep their own margins.`}</Note>
    return null
  }

  return (
    <Popover.Root
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) onClosed?.()
      }}
    >
      <Popover.Trigger render={trigger} />
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={10} collisionPadding={12} className="z-[70]">
          <Popover.Popup
            data-tone={tone}
            data-testid="reader-settings-popover"
            aria-modal="true"
            className="max-h-[var(--available-height)] w-[min(328px,calc(100vw-24px))] origin-[var(--transform-origin)] overflow-y-auto overscroll-contain rounded-2xl border border-r-line bg-r-paper p-5 font-sans text-r-ink shadow-[0_30px_70px_-24px_rgba(9,13,27,.45)] transition duration-150 data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0"
          >
            <Popover.Title className="sr-only">{t`Reading settings`}</Popover.Title>

            <ThemeSection prefs={prefs} update={update} />
            <FontSection prefs={prefs} ownFont={ownFont} inUse={Boolean(inUse)} update={update} />
            <FontSizeSection prefs={prefs} update={update} />

            <NamedRadioGroup
              label={t`Text weight`}
              name="reader-weight"
              testId="reader-settings-weight"
              options={WEIGHT_OPTIONS.filter((option) => weights.includes(option.value))}
              names={WEIGHT_NAMES}
              value={shownWeight(prefs.font, prefs.weight, inUse)}
              onChange={(weight) => update({ weight })}
              columns={2}
            />

            <NamedRadioGroup
              label={t`Line spacing`}
              name="reader-leading"
              testId="reader-settings-line-spacing"
              options={LEADINGS}
              names={LEADING_NAMES}
              value={prefs.leading}
              onChange={(leading) => update({ leading })}
            />

            <NamedRadioGroup
              label={t`Letter spacing`}
              name="reader-letter-spacing"
              testId="reader-settings-letter-spacing"
              options={SPACING_OPTIONS}
              names={SPACING_NAMES}
              value={prefs.letterSpacing}
              onChange={(letterSpacing) => update({ letterSpacing })}
            />

            <NamedRadioGroup
              label={t`Word spacing`}
              name="reader-word-spacing"
              testId="reader-settings-word-spacing"
              options={SPACING_OPTIONS}
              names={SPACING_NAMES}
              value={prefs.wordSpacing}
              onChange={(wordSpacing) => update({ wordSpacing })}
            />

            <Group label={t({ message: 'Text', comment: 'The settings for how the lines of text are set' })}>
              {() => (
                <div className="flex flex-col gap-2">
                  <SettingSwitch
                    label={t`Justify text`}
                    testId="reader-settings-justify"
                    checked={prefs.justify}
                    onChange={(justify) => update({ justify })}
                  />
                  {verticalBook && (
                    <SettingSwitch
                      label={t`Vertical text`}
                      hint={t`In lines from top to bottom, read from right to left.`}
                      testId="reader-settings-vertical"
                      checked={prefs.vertical}
                      onChange={(isVertical) => update({ vertical: isVertical })}
                    />
                  )}
                </div>
              )}
            </Group>

            <NamedRadioGroup
              label={t`Page width`}
              name="reader-measure"
              testId="reader-settings-page-width"
              options={MEASURES}
              names={MEASURE_NAMES}
              value={prefs.measure}
              onChange={(measure) => update({ measure })}
            />

            <NamedRadioGroup
              label={t`Margins`}
              name="reader-margins"
              testId="reader-settings-margins"
              options={MARGIN_OPTIONS}
              names={MARGIN_NAMES}
              value={prefs.margins}
              onChange={(margins) => update({ margins })}
              footer={marginsFooter()}
            />

            <ReadingModeSection prefs={prefs} vertical={vertical} update={update} />

            <NamedRadioGroup
              label={t`Progress`}
              name="reader-progress"
              testId="reader-settings-progress"
              options={PROGRESS_OPTIONS}
              names={PROGRESS_NAMES}
              value={prefs.progress}
              onChange={(progress) => update({ progress })}
              columns={3}
            />

            <ReadingAidsSection
              prefs={prefs}
              vertical={vertical}
              playing={playing}
              twoColumns={twoColumns}
              onOpenChange={onOpenChange}
              onAutoScroll={onAutoScroll}
              onSpeedRead={onSpeedRead}
              update={update}
            />

            <Group
              label={t({ message: 'Display', comment: 'The settings for the kind of screen the book is read on' })}
              last={!showPanel && !offersRecap}
            >
              {() => (
                <SettingSwitch
                  label={t`E-ink display`}
                  hint={t`Black on white, no animation, larger buttons. For Boox and other e-ink tablets.`}
                  testId="reader-settings-eink"
                  checked={prefs.eink}
                  onChange={(eink) => update({ eink })}
                />
              )}
            </Group>

            {showPanel && <PanelToggleSection prefs={prefs} update={update} last={!offersRecap} />}

            {offersRecap && (
              <Group label={t({ message: 'Ask', comment: 'The settings for Ask this book' })} last>
                {() => <RecapSwitch />}
              </Group>
            )}

            {syncs && (
              <p className="mt-5 border-t border-r-line pt-3 text-[13px] leading-snug text-r-muted">
                <Trans>
                  Theme (with its custom colours), font, line spacing and page width follow you to your other devices.
                  Your own font, text weight, spacing and margins stay on this device.
                </Trans>
              </p>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}

function ThemeSection({ prefs, update }: { prefs: ReaderPrefs; update: (patch: Partial<ReaderPrefs>) => void }) {
  const { t } = useLingui()
  const customColors = prefs.custom ?? DEFAULT_CUSTOM
  return (
    <RadioGroup
      label={t`Theme`}
      name="reader-theme"
      testId="reader-settings-theme"
      options={THEMES}
      value={prefs.theme}
      onChange={(theme) => update(theme === 'custom' && !prefs.custom ? { theme, custom: DEFAULT_CUSTOM } : { theme })}
      footer={
        <>
          {prefs.eink && (
            <p data-testid="reader-settings-eink-note" className="mt-2 text-[12.5px] leading-snug text-r-muted">
              {t`E-ink display is on, so pages are black on white.`}
            </p>
          )}
          {prefs.theme === 'custom' && (
            <CustomColorFields colors={customColors} onChange={(custom) => update({ custom })} />
          )}
        </>
      }
    >
      {(theme) => (
        <>
          <span
            className={cn('grid size-9 place-items-center rounded-full border font-serif text-[15px]', theme.swatch)}
            style={
              theme.value === 'custom'
                ? {
                    backgroundColor: customColors.paper,
                    color: customColors.ink,
                    borderColor: customColors.ink,
                  }
                : undefined
            }
            aria-hidden
          >
            {t({ message: 'Aa', comment: 'A sample of a theme’s text: a capital and a small letter' })}
          </span>
          <span className="text-[12.5px]">{t(THEME_NAMES[theme.value])}</span>
        </>
      )}
    </RadioGroup>
  )
}

function FontSection({
  prefs,
  ownFont,
  inUse,
  update,
}: {
  prefs: ReaderPrefs
  ownFont: OwnFontView
  inUse: boolean
  update: (patch: Partial<ReaderPrefs>) => void
}) {
  const { t } = useLingui()
  const fonts: { value: ReaderFont | typeof OWN; label: string }[] = ownFont.font
    ? [...FONTS, { value: OWN, label: ownFont.font.name }]
    : FONTS
  return (
    <RadioGroup
      label={t`Font`}
      name="reader-font"
      testId="reader-settings-font"
      options={fonts}
      value={inUse ? OWN : prefs.font}
      onChange={(font) => update(font === OWN ? { ownFont: true } : { font, ownFont: false })}
      columns={2}
      footer={canKeepFont() && <OwnFontControls ownFont={ownFont} on={prefs.ownFont} update={update} />}
    >
      {(font) => (
        <span
          className={cn('text-center text-[14px] leading-tight', font.value === OWN && '[overflow-wrap:anywhere]')}
          style={{ fontFamily: font.value === OWN ? ownFontFamily(prefs.font) : FONT_FAMILIES[font.value] }}
        >
          {font.label}
        </span>
      )}
    </RadioGroup>
  )
}

function FontSizeSection({ prefs, update }: { prefs: ReaderPrefs; update: (patch: Partial<ReaderPrefs>) => void }) {
  const { t } = useLingui()
  const sizeIndex = FONT_SIZES.indexOf(prefs.fontSize as never)
  const { fontSize } = prefs
  return (
    <Group label={t`Font size`}>
      {() => (
        <div className="flex items-center gap-3">
          <StepButton
            label={t`Decrease font size`}
            testId="reader-settings-font-smaller"
            disabled={sizeIndex <= 0}
            onClick={() => update({ fontSize: stepFontSize(prefs.fontSize, -1) })}
          >
            <Minus className="size-4" />
            <span className="font-serif text-[13px]">
              {t({
                message: 'A',
                comment: 'A capital letter, small, on the button that makes the text smaller',
              })}
            </span>
          </StepButton>
          <div className="flex flex-1 items-center gap-1" aria-hidden>
            {FONT_SIZES.map((size, i) => (
              <span
                key={size}
                className={cn(
                  'h-1 flex-1 rounded-full transition',
                  i <= sizeIndex ? 'bg-r-accent' : 'bg-r-line eink:bg-r-paper eink:ring-1 eink:ring-r-ink',
                )}
              />
            ))}
          </div>
          <StepButton
            label={t`Increase font size`}
            testId="reader-settings-font-larger"
            disabled={sizeIndex >= FONT_SIZES.length - 1}
            onClick={() => update({ fontSize: stepFontSize(prefs.fontSize, 1) })}
          >
            <span className="font-serif text-[17px]">
              {t({
                message: 'A',
                comment: 'A capital letter, large, on the button that makes the text larger',
              })}
            </span>
            <Plus className="size-4" />
          </StepButton>
          <span className="sr-only" aria-live="polite" data-testid="reader-settings-font-size">
            {t`Font size ${fontSize} pixels`}
          </span>
        </div>
      )}
    </Group>
  )
}

function ReadingModeSection({
  prefs,
  vertical,
  update,
}: {
  prefs: ReaderPrefs
  vertical: boolean
  update: (patch: Partial<ReaderPrefs>) => void
}) {
  const { t } = useLingui()
  const readingModeFooter = () => {
    if (vertical) return <Note>{t`This book’s vertical text is always read in pages.`}</Note>
    if (prefs.layout !== 'pages') return null
    return (
      <div className="mt-2">
        <SettingSwitch
          label={t`Two columns on wide screens`}
          hint={t`When the window has room for two.`}
          testId="reader-settings-spread"
          checked={prefs.spread}
          onChange={(spread) => update({ spread })}
        />
      </div>
    )
  }

  return (
    <RadioGroup
      label={t`Reading mode`}
      name="reader-layout"
      testId="reader-settings-mode"
      options={LAYOUTS}
      value={vertical ? 'pages' : prefs.layout}
      disabled={vertical ? ['scroll'] : []}
      onChange={(layout) => update({ layout })}
      columns={2}
      footer={readingModeFooter()}
    >
      {(layout) => (
        <>
          {layout.value === 'pages' ? (
            <BookOpen className="size-5" aria-hidden />
          ) : (
            <ScrollText className="size-5" aria-hidden />
          )}
          <span className="text-[13px]">{t(LAYOUT_NAMES[layout.value])}</span>
        </>
      )}
    </RadioGroup>
  )
}

function ReadingAidsSection({
  prefs,
  vertical,
  playing,
  twoColumns,
  onOpenChange,
  onAutoScroll,
  onSpeedRead,
  update,
}: {
  prefs: ReaderPrefs
  vertical: boolean
  playing: boolean
  twoColumns: boolean
  onOpenChange: (open: boolean) => void
  onAutoScroll?: () => void
  onSpeedRead?: () => void
  update: (patch: Partial<ReaderPrefs>) => void
}) {
  const { t } = useLingui()
  const hasMouse = useMediaQuery(MOUSE_QUERY)

  const rulerHint = () => {
    if (!vertical) return t`Dims the page above and below the line you read.`
    if (hasMouse) return t`Dims the page on both sides of the line you read.`
    return t`Not with vertical text on a touch screen.`
  }

  const autoScrollDisabledReason = () => {
    if (playing) return t`Pause listening first.`
    if (vertical) return t`Not with vertical text.`
    if (twoColumns) return t`Not with two columns.`
    return null
  }

  return (
    <Group label={t({ message: 'Reading aids', comment: 'The settings that help a reader follow the text' })}>
      {() => (
        <div className="flex flex-col gap-2">
          <SettingSwitch
            label={t`Reading ruler`}
            hint={rulerHint()}
            testId="reader-settings-ruler"
            checked={prefs.ruler}
            onChange={(ruler) => update({ ruler })}
          />
          {onAutoScroll && (
            <AidButton
              label={t({ message: 'Auto-scroll', comment: 'Starts moving the page down by itself' })}
              testId="reader-settings-auto-scroll"
              off={autoScrollDisabledReason()}
              onClick={() => {
                onOpenChange(false)
                onAutoScroll()
              }}
            />
          )}
          {onSpeedRead && (
            <AidButton
              label={t({ message: 'Speed read', comment: 'Opens the page shown one word at a time' })}
              testId="reader-settings-speed-read"
              off={playing ? t`Pause listening first.` : null}
              onClick={() => {
                onOpenChange(false)
                onSpeedRead()
              }}
            />
          )}
        </div>
      )}
    </Group>
  )
}

function PanelToggleSection({
  prefs,
  update,
  last,
}: {
  prefs: ReaderPrefs
  update: (patch: Partial<ReaderPrefs>) => void
  last: boolean
}) {
  const { t } = useLingui()
  return (
    <Group label={t`Panel`} last={last}>
      {() => (
        <button
          type="button"
          data-testid="reader-settings-panel"
          aria-pressed={!prefs.sidebarHidden}
          onClick={() => update({ sidebarHidden: !prefs.sidebarHidden })}
          className="flex w-full items-center justify-between rounded-xl border border-r-line px-3.5 py-2.5 text-[13.5px] transition hover:border-r-accent/50"
        >
          {t`Contents panel`}
          <span
            className={cn(
              'rounded-full px-2.5 py-0.5 text-[12px] font-semibold',
              prefs.sidebarHidden
                ? 'bg-r-line text-r-muted eink:bg-r-paper eink:ring-1 eink:ring-r-ink'
                : 'bg-r-accent text-r-paper',
            )}
          >
            {prefs.sidebarHidden ? t`Off` : t`On`}
          </span>
        </button>
      )}
    </Group>
  )
}

/** The choice of the reader's own font, beside the built-in fonts' names. */
const OWN = 'own'

const FONT_FILES = '.ttf,.otf,.woff,.woff2'

/** What each of the own font's controls is called in tests, and where the focus goes when one takes another's place. */
const OWN_FONT_IDS = {
  add: 'reader-settings-own-font-add',
  replace: 'reader-settings-own-font-replace',
  italic: 'reader-settings-own-font-italic',
} as const

/**
 * Adds, replaces and removes the reader's own font and its italic. A control that did its work can leave the page, as
 * "Add your own font" does, so the focus goes on to the one that took its place.
 */
function OwnFontControls({
  ownFont: { font, state },
  on,
  update,
}: {
  ownFont: OwnFontView
  on: boolean
  update: (patch: Partial<ReaderPrefs>) => void
}) {
  const { t } = useLingui()
  const [problem, setProblem] = useState<OwnFontProblem | null>(null)
  const box = useRef<HTMLDivElement>(null)
  /** The control just used, and the one that takes its place when it leaves the page. */
  const used = useRef<{ control: HTMLElement; next: string } | null>(null)
  const hintId = useId()
  /** On the page for its tile, though another font is chosen. */
  useEffect(() => {
    void ownFontStore().load()
  }, [])
  useEffect(() => {
    /** On the very render that takes the control away, before the popover gives the lost focus to something else. */
    if (!used.current || used.current.control.isConnected) return
    const next = box.current?.querySelector<HTMLElement>(`[data-testid="${used.current.next}"]`)
    used.current = null
    /** Only when the focus was lost with it, as the reader may have moved on to another control meanwhile. */
    if (next && document.activeElement?.contains(next)) next.focus()
  })

  const problems: Record<OwnFontProblem, string> = {
    'too-large': t`That file is larger than 20 MB. Choose a smaller one.`,
    collection: t`That file holds several fonts. Choose a single .ttf, .otf, .woff or .woff2 file.`,
    'not-a-font': t`That file isn’t a font this browser can use. Choose a .ttf, .otf, .woff or .woff2 file.`,
    'no-room': t`There isn’t enough room on this device. Remove some downloads and try again.`,
    failed: t`The font couldn’t be saved. Try again.`,
  }
  const save = async (slot: OwnFontSlot, file: File, control: HTMLElement) => {
    setProblem(null)
    used.current = { control, next: slot === 'italic' ? OWN_FONT_IDS.italic : OWN_FONT_IDS.replace }
    const result = await ownFontStore().save(slot, file)
    if (result !== 'ok') return setProblem(result)
    if (slot === 'regular') update({ ownFont: true })
  }
  const remove = async (slot: OwnFontSlot, control: HTMLElement) => {
    setProblem(null)
    used.current = { control, next: slot === 'italic' ? OWN_FONT_IDS.italic : OWN_FONT_IDS.add }
    await ownFontStore().remove(slot)
    if (slot === 'regular' && on) update({ ownFont: false })
  }

  return (
    <div ref={box} className="mt-2 text-[13px]">
      {font ? (
        <InstalledOwnFontControls
          missing={state === 'missing'}
          hasItalic={Boolean(font.italic)}
          onSave={save}
          onRemove={remove}
        />
      ) : (
        <>
          <p id={hintId} className="mb-2 text-[12.5px] leading-snug text-r-muted">
            {t`It stays in this browser and is never sent to Folio.`}
          </p>
          <FontFileButton
            testId={OWN_FONT_IDS.add}
            hintId={hintId}
            onChoose={(file, input) => void save('regular', file, input)}
          >
            {t`Add your own font`}
          </FontFileButton>
        </>
      )}
      {problem && (
        <p role="alert" data-testid="reader-settings-own-font-problem" className="mt-2 leading-snug">
          {problems[problem]}
        </p>
      )}
    </div>
  )
}

function InstalledOwnFontControls({
  missing,
  hasItalic,
  onSave,
  onRemove,
}: {
  missing: boolean
  hasItalic: boolean
  onSave: (slot: OwnFontSlot, file: File, control: HTMLElement) => Promise<void>
  onRemove: (slot: OwnFontSlot, control: HTMLElement) => Promise<void>
}) {
  const { t } = useLingui()
  return (
    <>
      {missing && (
        <p data-testid="reader-settings-own-font-missing" className="mb-2 leading-snug text-r-muted">
          {t`Your font file is no longer on this device. Add it again.`}
        </p>
      )}
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would need a legend shown, and the buttons say enough. */}
      <div role="group" aria-label={t`Your own font`} className="flex flex-wrap gap-2">
        <FontFileButton testId={OWN_FONT_IDS.replace} onChoose={(file, input) => void onSave('regular', file, input)}>
          {t({ message: 'Replace', comment: 'Chooses another file for the reader’s own font' })}
        </FontFileButton>
        {!missing &&
          (hasItalic ? (
            <button
              type="button"
              data-testid={OWN_FONT_IDS.italic}
              onClick={(event) => void onRemove('italic', event.currentTarget)}
              className={fontButton}
            >
              {t`Remove italic`}
            </button>
          ) : (
            <FontFileButton testId={OWN_FONT_IDS.italic} onChoose={(file, input) => void onSave('italic', file, input)}>
              {t`Add italic`}
            </FontFileButton>
          ))}
        <button
          type="button"
          data-testid="reader-settings-own-font-remove"
          onClick={(event) => void onRemove('regular', event.currentTarget)}
          className={fontButton}
        >
          {t({ message: 'Remove', comment: 'Removes the reader’s own font from this browser' })}
        </button>
      </div>
    </>
  )
}

const fontButton =
  'inline-flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-r-line px-3.5 py-2 text-[13.5px] transition hover:border-r-accent/50 eink:min-h-12'

/** A file input that looks like the buttons beside it, its label. */
function FontFileButton({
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
 * The custom theme's paper and text colours, with how far apart they are. A colour applies when the picker commits it
 * (its `change`), not at every step of a drag (each `input`), so dragging repaints only these fields. A pair under
 * MIN_CUSTOM_CONTRAST stays in the fields with a note on which way to move, but isn't applied, so the page keeps the
 * last pair that was.
 */
function CustomColorFields({ colors, onChange }: { colors: CustomColors; onChange: (colors: CustomColors) => void }) {
  const { t, i18n } = useLingui()
  const [draft, setDraft] = useState(colors)
  const [applied, setApplied] = useState(colors)
  if (!sameCustomColors(colors, applied)) {
    /** New colours from elsewhere, such as another device through sync, replace whatever is in the fields. */
    setApplied(colors)
    setDraft(colors)
  }
  const numbers = new Intl.NumberFormat(intlLocale(i18n.locale), { maximumFractionDigits: 1 })
  const paper = hexRgb(draft.paper)
  const ink = hexRgb(draft.ink)
  const ratio = numbers.format(Math.floor(contrast(paper, ink) * 10) / 10)
  const least = numbers.format(MIN_CUSTOM_CONTRAST)
  const edit = (patch: Partial<CustomColors>) => setDraft((current) => ({ ...current, ...patch }))
  /** The other colour is the draft's: a reader commits one picker at a time, after its own input events. */
  const commit = (patch: Partial<CustomColors>) => {
    const next = { ...draft, ...patch }
    setDraft(next)
    const readable = parseCustomColors(next)
    if (readable && !sameCustomColors(readable, colors)) onChange(readable)
  }
  let status = t({ message: `Contrast ${ratio}:1`, comment: 'How far apart the custom paper and text are, as 12.3:1' })
  if (!parseCustomColors(draft))
    status =
      luminance(paper) >= luminance(ink)
        ? t`Contrast ${ratio}:1. Custom colours need at least ${least}:1. Choose a darker text or a lighter paper.`
        : t`Contrast ${ratio}:1. Custom colours need at least ${least}:1. Choose a lighter text or a darker paper.`
  return (
    <div className="mt-3">
      <div className="grid grid-cols-2 gap-2">
        <ColorField
          label={t({ message: 'Paper colour', comment: 'The custom theme’s background colour' })}
          testId="reader-settings-custom-paper"
          value={draft.paper}
          onInput={(value) => edit({ paper: value })}
          onCommit={(value) => commit({ paper: value })}
        />
        <ColorField
          label={t({ message: 'Text colour', comment: 'The custom theme’s text colour' })}
          testId="reader-settings-custom-ink"
          value={draft.ink}
          onInput={(value) => edit({ ink: value })}
          onCommit={(value) => commit({ ink: value })}
        />
      </div>
      <p
        role="status"
        data-testid="reader-settings-custom-contrast"
        className="mt-2 text-[13px] leading-snug text-r-muted"
      >
        {status}
      </p>
    </div>
  )
}

/**
 * A native colour picker with its label. React's `onChange` on an input is the DOM's `input`, which fires at each step
 * of a drag, so the `change` the picker fires once a colour is chosen is listened for on the element itself.
 */
function ColorField({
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

/** The recap offer's on/off switch, kept in this browser like the Ask panel's place. */
function RecapSwitch() {
  const { t } = useLingui()
  const [on, setOn] = useState(() => recapOffersOn(browserStorage()))
  return (
    <SettingSwitch
      label={t`Offer a recap after a week away`}
      testId="reader-settings-recap"
      checked={on}
      onChange={(next) => {
        setOn(next)
        setRecapOffers(browserStorage(), next)
      }}
    />
  )
}

/** An on/off setting: its name, with the switch at the end of the row, and a line on what it does if it needs one. */
function SettingSwitch({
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
function Note({ children }: { children: React.ReactNode }) {
  return <p className="mt-2 text-[12.5px] leading-snug text-r-muted">{children}</p>
}

/**
 * A reading aid that starts from the settings, as a button; while it can't start, it is disabled, with why below it.
 */
function AidButton({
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

function Group({
  label,
  children,
  last,
}: {
  label: string
  children: (labelId: string) => React.ReactNode
  last?: boolean
}) {
  const id = useId()
  return (
    <div className={cn(!last && 'mb-5')}>
      <p id={id} className="mb-2 text-[11px] font-bold tracking-[0.12em] text-r-muted uppercase">
        {label}
      </p>
      {children(id)}
    </div>
  )
}

function NamedRadioGroup<V extends string, Option extends { value: V; label: string }>({
  names,
  ...props
}: Omit<Parameters<typeof RadioGroup<V, Option>>[0], 'children'> & {
  names: Record<V, MessageDescriptor>
}) {
  const { t } = useLingui()
  return <RadioGroup {...props}>{(option) => <span className="text-[13px]">{t(names[option.value])}</span>}</RadioGroup>
}

function RadioGroup<V extends string, O extends { value: V; label: string }>({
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
  options: readonly O[]
  value: V
  /** The choices that can't be made now; the footer says why. */
  disabled?: readonly V[]
  onChange: (value: V) => void
  columns?: 2 | 3
  last?: boolean
  /** What shows below the choices, such as the fields for the chosen one. */
  footer?: React.ReactNode
  children: (option: O) => React.ReactNode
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

function RadioTile({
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

function StepButton({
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
