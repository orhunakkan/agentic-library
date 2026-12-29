import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { decodePath, dirname, joinPath } from '~/shared/import/path'
import { RESERVED_CHAPTER_SLUGS, slugify, titleFileBase, uniqueSlug } from '~/shared/import/slug'
import { assertProperty, unicodeTextArb } from '../../../support/shared/arbitraries'

const URL_SAFE_SLUG = /^(?:[a-z0-9]+(?:-[a-z0-9]+)*)?$/
const NON_EMPTY_URL_SAFE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

const titleWithAlnumArb: fc.Arbitrary<string> = fc
  .tuple(
    unicodeTextArb,
    fc.string({
      unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'),
      minLength: 1,
      maxLength: 8,
    }),
    unicodeTextArb,
  )
  .map(([before, core, after]) => `${before}${core}${after}`)

const slugBaseArb: fc.Arbitrary<string> = fc.oneof(
  { weight: 2, arbitrary: fc.constantFrom(...RESERVED_CHAPTER_SLUGS) },
  {
    weight: 5,
    arbitrary: fc.string({
      unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789-'),
      minLength: 1,
      maxLength: 16,
    }),
  },
  { weight: 3, arbitrary: titleWithAlnumArb.map(slugify) },
)

const malformedPathSegmentArb: fc.Arbitrary<string> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.constantFrom('', '.', '..', '...', '%', '%2', '%ZZ', '%E0%A4%A', '%2e%2e', 'chapter%201'),
  },
  { weight: 3, arbitrary: unicodeTextArb },
  { weight: 2, arbitrary: fc.string({ maxLength: 24 }) },
)

describe('slugify and uniqueSlug properties', () => {
  it('always produces a lowercase URL-safe slug with no leading, trailing or repeated hyphens', async () => {
    await assertProperty(
      fc.property(unicodeTextArb, (title) => {
        const slug = slugify(title)
        expect(slug).toMatch(URL_SAFE_SLUG)
        expect(slugify(slug)).toBe(slug)
        const fileBase = titleFileBase(title)
        expect(fileBase).toMatch(NON_EMPTY_URL_SAFE_SLUG)
        expect(fileBase.length).toBeLessThanOrEqual(80)
      }),
    )
  })

  it('always produces a non-empty slug when the title contains at least one ASCII letter or digit', async () => {
    await assertProperty(
      fc.property(titleWithAlnumArb, (title) => {
        const slug = slugify(title)
        expect(slug).toMatch(NON_EMPTY_URL_SAFE_SLUG)
        expect(slug.length).toBeGreaterThan(0)
      }),
    )
  })

  it('preserves ASCII alphanumerics in order, folds case, distinguishes different characters, and pins titleFileBase', async () => {
    const asciiArb = fc.string({
      unit: fc.integer({ min: 0x20, max: 0x7e }).map((code) => String.fromCharCode(code)),
      maxLength: 100,
    })
    const asciiAlnumArb = fc.constantFrom(...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789')

    await assertProperty(
      fc.property(asciiArb, (text) => {
        const slug = slugify(text)
        expect(slug.replaceAll('-', '')).toBe(text.toLowerCase().replace(/[^a-z0-9]/g, ''))
        expect(slugify(text.toUpperCase())).toBe(slugify(text.toLowerCase()))

        const fileBase = titleFileBase(text)
        if (slug === '') {
          expect(fileBase).toBe('book')
        } else {
          if (slug.length <= 80) expect(fileBase).toBe(slug)
          if (slug !== 'book') expect(fileBase === 'book').toBe(false)
        }
      }),
    )

    await assertProperty(
      fc.property(asciiArb, asciiArb, asciiAlnumArb, asciiAlnumArb, (prefix, suffix, firstChar, secondChar) => {
        fc.pre(firstChar.toLowerCase() !== secondChar.toLowerCase())
        expect(slugify(`${prefix}${firstChar}${suffix}`)).not.toBe(slugify(`${prefix}${secondChar}${suffix}`))
      }),
    )

    await assertProperty(
      fc.property(unicodeTextArb, (title) => {
        const slug = slugify(title)
        const fileBase = titleFileBase(title)
        if (slug.length >= 1 && slug.length <= 80) {
          expect(fileBase).toBe(slug)
        }
        if (slug === '') {
          expect(fileBase).toBe('book')
        }
      }),
    )
  })

  it('uniqueSlug never collides with used slugs or RESERVED_CHAPTER_SLUGS and records each result', async () => {
    await assertProperty(
      fc.property(slugBaseArb, fc.array(slugBaseArb, { maxLength: 20 }), (base, existing) => {
        const used = new Set(existing)
        const before = new Set(used)
        const slug = uniqueSlug(base, used)
        expect(before.has(slug)).toBe(false)
        expect(RESERVED_CHAPTER_SLUGS.has(slug)).toBe(false)
        expect(used.has(slug)).toBe(true)
        expect(used.size).toBe(before.size + 1)
      }),
    )
  })

  it('uniqueSlug assigns pairwise distinct, non-reserved slugs across arbitrary sequences', async () => {
    await assertProperty(
      fc.property(fc.array(slugBaseArb, { minLength: 1, maxLength: 25 }), (bases) => {
        const used = new Set<string>()
        const assigned = bases.map((base) => uniqueSlug(base, used))
        expect(new Set(assigned).size).toBe(bases.length)
        for (const slug of assigned) {
          expect(RESERVED_CHAPTER_SLUGS.has(slug)).toBe(false)
        }
      }),
    )
  })
})

describe('joinPath, dirname and decodePath properties', () => {
  it('decodePath round-trips encodeURIComponent for surrogate-free strings and returns malformed escapes verbatim', async () => {
    const malformedPercentArb = fc
      .tuple(
        fc.string({ unit: fc.constantFrom(...'ghijklmnopqrstuvwxyz/_-'), maxLength: 16 }),
        fc.constantFrom('%', '%2', '%ZZ', '%G0', '%E0%A4%A', '%C0%AF'),
        fc.string({ unit: fc.constantFrom(...'ghijklmnopqrstuvwxyz/_-'), maxLength: 16 }),
      )
      .map(([prefix, broken, suffix]) => `${prefix}${broken}${suffix}`)

    await assertProperty(
      fc.property(unicodeTextArb, (text) => {
        expect(decodePath(encodeURIComponent(text))).toBe(text)
      }),
    )

    await assertProperty(
      fc.property(malformedPercentArb, (malformed) => {
        expect(decodePath(malformed)).toBe(malformed)
      }),
    )

    await assertProperty(
      fc.property(fc.array(malformedPathSegmentArb, { maxLength: 8 }), (segments) => {
        const rawPath = segments.join('/')
        const decoded = decodePath(rawPath)
        expect(typeof decoded).toBe('string')
      }),
    )
  })

  it('joinPath never resolves above root or leaves dot or empty segments', async () => {
    await assertProperty(
      fc.property(fc.array(malformedPathSegmentArb, { maxLength: 12 }), (parts) => {
        const joined = joinPath(...parts)
        expect(joined.startsWith('/')).toBe(false)
        expect(joined.endsWith('/')).toBe(false)
        if (joined.length > 0) {
          const segments = joined.split('/')
          for (const segment of segments) {
            expect(segment).not.toBe('')
            expect(segment).not.toBe('.')
            expect(segment).not.toBe('..')
          }
        }
        /** Appending more `..` segments than depth still clamps at root (`""`). */
        const depth = joined ? joined.split('/').length : 0
        const climbing = Array.from({ length: depth + 3 }, () => '..')
        expect(joinPath(joined, ...climbing)).toBe('')
      }),
    )
  })

  it('dirname never throws and yields a strict prefix whose join with the basename restores clean paths', async () => {
    const cleanSegmentArb = fc
      .string({ unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789._-'), minLength: 1, maxLength: 12 })
      .filter((segment) => segment !== '.' && segment !== '..')

    await assertProperty(
      fc.property(fc.array(cleanSegmentArb, { minLength: 1, maxLength: 8 }), (segments) => {
        const joined = joinPath(...segments)
        const parent = dirname(joined)
        const last = segments.at(-1) as string
        expect(joinPath(parent, last)).toBe(joined)
        if (segments.length === 1) expect(parent).toBe('')
        else expect(parent.length).toBeLessThan(joined.length)
      }),
    )
  })
})
