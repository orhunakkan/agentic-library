import { describe, expect, it } from 'vitest'
import { everyText, healthText, runsText, TASK_TEXT } from '~/client/features/admin/task-text'
import { TASK_NAMES, type TaskHealth } from '~/shared/system/tasks'
import { testI18n, untranslatedWords } from '../../../../support/client/i18n'

const english = testI18n('en')
const pseudo = testI18n('en-XA')

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE

describe('TASK_TEXT', () => {
  it('names each task and says what it does, in English and in the pseudo-locale', () => {
    expect(TASK_NAMES.map((name) => english._(TASK_TEXT[name].title))).toEqual([
      'Clean-up',
      'Feeds',
      'Search index',
      'Webhooks',
      'Transcripts',
    ])
    expect(english._(TASK_TEXT.feeds.about)).toBe('Checks the feeds readers follow for new posts.')
    expect(english._(TASK_TEXT['search index'].about)).toBe(
      'Indexes the text of books imported before full-text search.',
    )
    expect(english._(TASK_TEXT.webhooks.about)).toBe('Sends readers’ webhooks, and tries again those that failed.')
    expect(english._(TASK_TEXT.transcripts.about)).toBe(
      'Goes on transcribing readers’ audiobooks, and tries again what failed.',
    )
    const texts = TASK_NAMES.flatMap((name) => [pseudo._(TASK_TEXT[name].title), pseudo._(TASK_TEXT[name].about)])
    expect(untranslatedWords(texts)).toEqual([])
  })
})

describe('everyText', () => {
  it('says how often a task runs, in whole hours or else in minutes', () => {
    expect(english._(everyText('en', HOUR))).toBe('Runs every hour.')
    expect(english._(everyText('en', 3 * HOUR))).toBe('Runs every 3 hours.')
    expect(english._(everyText('en', MINUTE))).toBe('Runs every minute.')
    expect(english._(everyText('en', 2 * MINUTE))).toBe('Runs every 2 minutes.')
    expect(english._(everyText('en', 90 * MINUTE))).toBe('Runs every 90 minutes.')
    expect(english._(everyText('en', 1001 * MINUTE))).toBe('Runs every 1001 minutes.')
  })

  it('is translated in the pseudo-locale', () => {
    expect(
      untranslatedWords([HOUR, 3 * HOUR, MINUTE, 2 * MINUTE].map((ms) => pseudo._(everyText('en-XA', ms)))),
    ).toEqual([])
  })
})

describe('healthText', () => {
  const task = (health: TaskHealth, everyMs = HOUR) => ({ health, everyMs })

  it('says how a task is doing, and for how long a late one hasn’t succeeded', () => {
    expect(english._(healthText('en', task('ok')))).toBe('Running')
    expect(english._(healthText('en', task('waiting')))).toBe('Not run yet')
    expect(english._(healthText('en', task('failing')))).toBe('Failing, no success yet')
    expect(english._(healthText('en', task('late')))).toBe('No success in 3 hours')
    expect(english._(healthText('en', task('late', 2 * MINUTE)))).toBe('No success in 6 minutes')
    expect(english._(healthText('en', task('late', 20 * MINUTE)))).toBe('No success in an hour')
    expect(english._(healthText('en', task('late', 20 * 1000)))).toBe('No success in a minute')
    expect(english._(healthText('en', task('late', 1001 * HOUR)))).toBe('No success in 3003 hours')
  })

  it('is translated in the pseudo-locale', () => {
    const healths: TaskHealth[] = ['ok', 'waiting', 'failing', 'late']
    const texts = [
      ...healths.map((health) => pseudo._(healthText('en-XA', task(health)))),
      pseudo._(healthText('en-XA', task('late', 2 * MINUTE))),
      pseudo._(healthText('en-XA', task('late', 20 * MINUTE))),
      pseudo._(healthText('en-XA', task('late', 20 * 1000))),
    ]
    expect(untranslatedWords(texts)).toEqual([])
  })
})

describe('runsText', () => {
  it('counts a task’s runs and failures, writing a thousand or more ungrouped as it always has', () => {
    expect(english._(runsText('en', 1, 1))).toBe('1 run, 1 failed')
    expect(english._(runsText('en', 6, 2))).toBe('6 runs, 2 failed')
    expect(english._(runsText('en', 0, 0))).toBe('0 runs, 0 failed')
    expect(english._(runsText('en', 1440, 1200))).toBe('1440 runs, 1200 failed')
    expect(untranslatedWords([pseudo._(runsText('en-XA', 1, 0)), pseudo._(runsText('en-XA', 6, 2))])).toEqual([])
  })
})
