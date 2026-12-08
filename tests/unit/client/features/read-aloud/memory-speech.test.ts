import { describe, expect, it } from 'vitest'
import { isMemorySpeechKey } from '~/client/features/read-aloud/memory-speech'
import { repoSpeechKey } from '~/client/features/read-aloud/repo-speech'
import { reviewSpeechKey } from '~/client/features/read-aloud/review-speech'
import { privateBookSlug } from '~/shared/content/book-slug'

describe('isMemorySpeechKey', () => {
  it('is true for a repository file and a daily review, read from memory, and false for any book', () => {
    expect(isMemorySpeechKey(repoSpeechKey('7d4c1e2a-3b5f-4a6d-8e9f-0a1b2c3d4e5f', 'README.md'))).toBe(true)
    expect(isMemorySpeechKey(reviewSpeechKey('2026-12-08'))).toBe(true)
    expect(isMemorySpeechKey('pride-and-prejudice')).toBe(false)
    expect(isMemorySpeechKey('review')).toBe(false)
    expect(isMemorySpeechKey(privateBookSlug('6f1c0000-0000-4000-8000-000000000000'))).toBe(false)
  })
})
