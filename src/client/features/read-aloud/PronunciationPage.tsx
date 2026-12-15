import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect } from 'react'
import { FAILED_MESSAGE } from '~/client/features/account/account-messages'
import { AccountPage, Button, mutedText, Notice, Section, TextField } from '~/client/features/account/ui'
import { browserStorage } from '~/client/lib/storage-keys'
import { formatNumber } from '~/shared/i18n/intl-format'
import { MAX_REPLACEMENTS, REPLACEMENT_MAX, type SpeechReplacementView } from '~/shared/read-aloud/replacements'
import { writeReplacements } from './position-store'

export const PRONUNCIATION_NOTICES = [
  'added',
  'deleted',
  'exists',
  'quota',
  'invalid',
  'missing',
  'unavailable',
] as const

export type PronunciationNotice = (typeof PRONUNCIATION_NOTICES)[number]

const FULL_MESSAGE = msg`Your list is full. Delete a word to add another.`

const NOTICE_MESSAGES: Record<PronunciationNotice, MessageDescriptor> = {
  added: msg`Added. Voices say it from the next chapter you listen to.`,
  deleted: msg`Deleted. Voices say the word as written from the next chapter you listen to.`,
  exists: msg`That word is already in your list. Delete it first to change how it’s said.`,
  quota: FULL_MESSAGE,
  invalid: msg`Give a word or phrase, and what to say, each of up to 100 characters on one line.`,
  missing: msg`That word wasn’t found. It may have been deleted already.`,
  unavailable: FAILED_MESSAGE,
}

const SUCCESS: readonly PronunciationNotice[] = ['added', 'deleted']

const PAGE = '/account/pronunciation'

function AddForm() {
  const { t } = useLingui()
  return (
    <form method="post" action={PAGE} className="mt-5 grid items-end gap-4 sm:grid-cols-[1fr_1fr_auto]">
      <input type="hidden" name="intent" value="add" />
      <TextField
        label={t`Word or phrase`}
        name="phrase"
        required
        maxLength={REPLACEMENT_MAX}
        autoComplete="off"
        data-testid="pronunciation-phrase"
      />
      <TextField
        label={t`Say it as`}
        hint={t`Leave it empty to skip the word.`}
        name="say"
        maxLength={REPLACEMENT_MAX}
        autoComplete="off"
        data-testid="pronunciation-say"
      />
      <Button data-testid="pronunciation-add">
        <Trans>Add</Trans>
      </Button>
    </form>
  )
}

function ReplacementRow({ replacement }: { replacement: SpeechReplacementView }) {
  const { id, phrase, say } = replacement
  return (
    <li className="flex items-center gap-3 py-3 first:pt-0 last:pb-0" data-testid="pronunciation-row" data-key={phrase}>
      <div className="min-w-0 flex-1 text-[14.5px] [overflow-wrap:anywhere]">
        <p className="font-medium text-ink">{phrase}</p>
        <p className="text-muted">{say ? <Trans>Said as “{say}”</Trans> : <Trans>Skipped</Trans>}</p>
      </div>
      <form method="post" action={PAGE} className="shrink-0">
        <input type="hidden" name="intent" value="delete" />
        <input type="hidden" name="id" value={id} />
        <Button variant="danger" data-testid="pronunciation-delete" data-key={phrase}>
          <Trans>
            Delete<span className="sr-only"> {phrase}</span>
          </Trans>
        </Button>
      </form>
    </li>
  )
}

/** The words a reader wants read aloud differently: plain forms, so it works without JavaScript. */
export function PronunciationPage({
  replacements,
  notice,
}: {
  replacements: SpeechReplacementView[]
  notice?: PronunciationNotice
}) {
  const { t, i18n } = useLingui()
  /** Speech the server sends no list with, such as a daily review, then follows a change made here at once. */
  useEffect(() => {
    writeReplacements(
      browserStorage(),
      replacements.map(({ phrase, say }) => ({ phrase, say })),
    )
  }, [replacements])
  const success = notice !== undefined && SUCCESS.includes(notice)
  const kept = formatNumber(i18n.locale, replacements.length)
  const most = formatNumber(i18n.locale, MAX_REPLACEMENTS)
  return (
    <AccountPage
      eyebrow={t`Account`}
      title={t`Pronunciation`}
      titleTestId="pronunciation-title"
      lead={t`Names and words you want read aloud differently, by every voice and in every book.`}
      nav
    >
      {notice && (
        <Notice
          kind={success ? 'success' : 'error'}
          data-testid={success ? 'pronunciation-notice' : 'pronunciation-error'}
        >
          {t(NOTICE_MESSAGES[notice])}
        </Notice>
      )}
      <Section id="add" title={t`Add a word`}>
        <p className={mutedText}>
          <Trans>
            Write a word or phrase as the book does, then how it sounds, such as “win” for “Nguyen”. Only whole words
            match, in capitals or not.
          </Trans>
        </p>
        {replacements.length < MAX_REPLACEMENTS ? (
          <AddForm />
        ) : (
          <p className="mt-4 text-[14.5px] font-medium text-ink" data-testid="pronunciation-full">
            {t(FULL_MESSAGE)}
          </p>
        )}
      </Section>
      <Section id="words" title={t`Your words`}>
        <p className="mb-4 text-[14.5px] text-muted" data-testid="pronunciation-count">
          {replacements.length ? t`${kept} of ${most}` : t`No words yet.`}
        </p>
        {replacements.length > 0 && (
          <ul className="divide-y divide-line">
            {replacements.map((replacement) => (
              <ReplacementRow key={replacement.id} replacement={replacement} />
            ))}
          </ul>
        )}
      </Section>
    </AccountPage>
  )
}
