import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { contrast, hexRgb } from '~/shared/lib/contrast'
import {
  type CustomColors,
  LEADINGS,
  MEASURES,
  MIN_CUSTOM_CONTRAST,
  parseCustomColors,
  parseSyncedSettings,
  READER_FONTS,
  READER_THEMES,
  type SyncedSettings,
} from '~/shared/sync/sync'
import { assertProperty, hexColorArb } from '../../../support/shared/arbitraries'

const validCustomColorsArb: fc.Arbitrary<CustomColors> = fc
  .tuple(hexColorArb, hexColorArb)
  .filter(([paper, ink]) => contrast(hexRgb(paper), hexRgb(ink)) >= MIN_CUSTOM_CONTRAST)
  .map(([paper, ink]) => ({ paper, ink }))

const validSyncedSettingsArb: fc.Arbitrary<SyncedSettings> = fc
  .record({
    theme: fc.constantFrom(...READER_THEMES),
    font: fc.constantFrom(...READER_FONTS),
    leading: fc.constantFrom(...LEADINGS),
    measure: fc.constantFrom(...MEASURES),
    custom: fc.option(validCustomColorsArb, { nil: undefined }),
  })
  .map(({ theme, font, leading, measure, custom }) =>
    custom ? { theme, font, leading, measure, custom } : { theme, font, leading, measure },
  )

const KNOWN_SETTINGS_KEYS = new Set(['theme', 'font', 'leading', 'measure', 'custom', '__proto__'])

const unknownKeyArb: fc.Arbitrary<string> = fc
  .string({ minLength: 1, maxLength: 20 })
  .filter((key) => !KNOWN_SETTINGS_KEYS.has(key))

const invalidThemeArb = fc
  .string({ maxLength: 20 })
  .filter((value) => !(READER_THEMES as readonly string[]).includes(value))

const invalidFontArb = fc
  .string({ maxLength: 20 })
  .filter((value) => !(READER_FONTS as readonly string[]).includes(value))

const invalidLeadingArb = fc
  .string({ maxLength: 20 })
  .filter((value) => !(LEADINGS as readonly string[]).includes(value))

const invalidMeasureArb = fc
  .string({ maxLength: 20 })
  .filter((value) => !(MEASURES as readonly string[]).includes(value))

describe('parseCustomColors properties', () => {
  it('is symmetric and accepts a pair iff its contrast is at least MIN_CUSTOM_CONTRAST', async () => {
    await assertProperty(
      fc.property(hexColorArb, hexColorArb, (a, b) => {
        const forward = parseCustomColors({ paper: a, ink: b })
        const reversed = parseCustomColors({ paper: b, ink: a })
        expect(forward !== null).toBe(reversed !== null)

        const ratio = contrast(hexRgb(a), hexRgb(b))
        if (forward !== null) {
          expect(forward).toEqual({ paper: a, ink: b })
          expect(ratio).toBeGreaterThanOrEqual(MIN_CUSTOM_CONTRAST)
        } else {
          expect(ratio).toBeLessThan(MIN_CUSTOM_CONTRAST)
        }
      }),
    )
  })
})

describe('parseSyncedSettings properties', () => {
  it('round-trips every valid SyncedSettings object including JSON serialization', async () => {
    await assertProperty(
      fc.property(validSyncedSettingsArb, (settings) => {
        expect(parseSyncedSettings(settings)).toEqual(settings)
        const serialized: unknown = JSON.parse(JSON.stringify(settings))
        expect(parseSyncedSettings(serialized)).toEqual(settings)
      }),
    )
  })

  it('rejects any SyncedSettings object with an extra unknown property', async () => {
    await assertProperty(
      fc.property(validSyncedSettingsArb, unknownKeyArb, fc.anything(), (settings, extraKey, extraValue) => {
        const extended = Object.assign({}, settings, { [extraKey]: extraValue })
        expect(parseSyncedSettings(extended)).toBeNull()
      }),
    )
  })

  it('rejects any SyncedSettings object with an invalid enum value', async () => {
    await assertProperty(
      fc.property(
        validSyncedSettingsArb,
        invalidThemeArb,
        invalidFontArb,
        invalidLeadingArb,
        invalidMeasureArb,
        (settings, badTheme, badFont, badLeading, badMeasure) => {
          expect(parseSyncedSettings({ ...settings, theme: badTheme })).toBeNull()
          expect(parseSyncedSettings({ ...settings, font: badFont })).toBeNull()
          expect(parseSyncedSettings({ ...settings, leading: badLeading })).toBeNull()
          expect(parseSyncedSettings({ ...settings, measure: badMeasure })).toBeNull()
        },
      ),
    )
  })
})
