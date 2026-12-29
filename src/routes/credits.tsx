import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { createFileRoute, Link } from '@tanstack/react-router'
import { LegalPage, legalLink, Part } from '~/client/components/LegalPage'
import { pageI18n } from '~/shared/i18n/catalogs'
import { intlLocale } from '~/shared/i18n/intl-locale'
import { SOURCE_LOCALE } from '~/shared/i18n/locales'
import { legalHead } from '~/shared/lib/site'
import {
  BASES,
  ENGINE_SOFTWARE,
  FOLIO_VOICES,
  type FolioVoice,
  LICENCES,
  voiceUrl,
} from '~/shared/read-aloud/folio-voices'

const DESCRIPTION = msg`Who made the Folio voice: each voice’s dataset and licence, and the software it runs on.`

export const Route = createFileRoute('/credits')({
  head: ({ match }) => {
    const i18n = pageI18n(match.context)
    return legalHead(i18n._(msg`Credits`), '/credits', i18n._(DESCRIPTION), match.context.appOrigin)
  },
  component: CreditsPage,
})

/**
 * What each piece of the voice's software does. `ENGINE_SOFTWARE` says it in English for `pnpm voices:fetch`, which
 * Node runs without Lingui, so the page says it here.
 */
const SOFTWARE_WHAT: Record<(typeof ENGINE_SOFTWARE)[number]['name'], MessageDescriptor> = {
  'piper-wasm': msg`piper-phonemize and espeak-ng, compiled to WebAssembly by Diffusion Studio`,
  Piper: msg`the voices’ model format and the way their phonemes become ids, from the Open Home Foundation`,
  'onnxruntime-web': msg`runs the voice’s model, by Microsoft`,
  'kokoro.js': msg`the phoneme rules Kokoro’s voices need, ported from kokoro.js by hexgrad`,
}

/** The file that lists the open source packages' licences, named as it is in every language. */
const LICENCES_FILE = 'third-party-licenses.txt'

/** A voice's language, named in English as the rest of the page is: the legal pages stay English. */
const languageOf = (lang: string) => {
  try {
    return new Intl.DisplayNames([intlLocale(SOURCE_LOCALE)], { type: 'language' }).of(lang) ?? lang
  } catch {
    return lang
  }
}

function Licence({ id, testId, dataKey }: { id: FolioVoice['licence']; testId: string; dataKey: string }) {
  const licence = LICENCES[id]
  const { t } = useLingui()
  if (licence.url) {
    return (
      <a href={licence.url} className={legalLink} rel="license noreferrer" data-testid={testId} data-key={dataKey}>
        {licence.name}
      </a>
    )
  }
  return id === 'public-domain' ? t`public domain` : licence.name
}

function VoiceOrigin({ voice }: { voice: FolioVoice }) {
  const name = voice.name
  const language = languageOf(voice.lang)
  const by = voice.dataset.by
  const datasetLink = (
    <a
      href={voice.dataset.url}
      className={legalLink}
      rel="noreferrer"
      data-testid="credits-voice-dataset"
      data-key={voice.id}
    >
      {voice.dataset.name}
    </a>
  )
  const licence = <Licence id={voice.licence} testId="credits-voice-licence" dataKey={voice.id} />
  if (voice.engine === 'kokoro') {
    return (
      <Trans>
        <strong>{name}</strong>, {language}, from {datasetLink}, {licence}.
      </Trans>
    )
  }
  if (by) {
    return (
      <Trans>
        <strong>{name}</strong>, {language}, by {by}, from the {datasetLink} dataset, {licence}.
      </Trans>
    )
  }
  return (
    <Trans>
      <strong>{name}</strong>, {language}, from the {datasetLink} dataset, {licence}.
    </Trans>
  )
}

function VoiceBaseCredit({ voiceId, baseId }: { voiceId: string; baseId: keyof typeof BASES }) {
  const base = BASES[baseId]
  const baseName = base.name
  if (base.credit && base.url) {
    return (
      <>
        {' '}
        <Trans>
          Fine-tuned from Piper’s {baseName} voice, trained on{' '}
          <a href={base.url} className={legalLink} rel="noreferrer" data-testid="credits-voice-base" data-key={voiceId}>
            {base.credit}
          </a>
          , <Licence id={base.licence} testId="credits-base-licence" dataKey={voiceId} />.
        </Trans>
      </>
    )
  }
  return !base.credit ? (
    <>
      {' '}
      <Trans>Fine-tuned from Piper’s {baseName} voice (CC0).</Trans>
    </>
  ) : null
}

function VoiceCredit({ voice }: { voice: FolioVoice }) {
  const { t } = useLingui()
  return (
    <li>
      <VoiceOrigin voice={voice} />
      {voice.base && <VoiceBaseCredit voiceId={voice.id} baseId={voice.base} />}{' '}
      <a
        href={voiceUrl(voice.files.card, voice.id)}
        className={legalLink}
        data-testid="credits-voice-card"
        data-key={voice.id}
      >
        {t`Model card`}
      </a>
    </li>
  )
}

function SoftwareCredit({ software }: { software: (typeof ENGINE_SOFTWARE)[number] }) {
  const { t } = useLingui()
  const name = software.name
  const version = software.version ? ` ${software.version}` : ''
  const what = t(SOFTWARE_WHAT[software.name])
  const licence = software.licence.name
  return (
    <li>
      <Trans>
        <strong>{name}</strong>
        {version}: {what}.{' '}
        <a
          href={software.licence.url}
          className={legalLink}
          rel="license noreferrer"
          data-testid="credits-software-licence"
          data-key={software.name}
        >
          {licence}
        </a>
        ,{' '}
        <a
          href={software.source}
          className={legalLink}
          rel="noreferrer"
          data-testid="credits-software-source"
          data-key={software.name}
        >
          source
        </a>
      </Trans>
      {software.parts.map((part) => (
        <span key={part.name}>
          ,{' '}
          <a
            href={part.source}
            className={legalLink}
            rel="noreferrer"
            data-testid="credits-software-part"
            data-key={part.name}
          >
            {part.name}
          </a>
        </span>
      ))}
      .
    </li>
  )
}

function CreditsPage() {
  const { t } = useLingui()
  const file = LICENCES_FILE
  return (
    <LegalPage
      title={t`Credits`}
      titleTestId="credits-title"
      lead={
        <Trans>
          The Folio voice reads books aloud on your device with Piper and Kokoro neural voices. These are the people and
          projects behind it. See also{' '}
          <Link to="/privacy" className={legalLink} data-testid="credits-privacy-link">
            Privacy
          </Link>
          .
        </Trans>
      }
    >
      <Part id="voices" title={t({ message: 'Voices', context: 'legal page' })}>
        <p>
          <Trans>
            Each voice’s licence allows commercial use along its whole training chain. Our copy of each model card is
            linked beside it.
          </Trans>
        </p>
        <ul className="list-disc space-y-2 pl-5">
          {FOLIO_VOICES.map((voice) => (
            <VoiceCredit key={voice.id} voice={voice} />
          ))}
        </ul>
      </Part>

      <Part id="free-books" title={t`Free books`}>
        <p>
          <Trans>
            The free public-domain books you can search for on My books come from{' '}
            <a href="https://www.gutenberg.org" className={legalLink} rel="noreferrer" data-testid="credits-gutenberg">
              Project Gutenberg
            </a>
            , which has offered free ebooks since 1971. Folio fetches the book you choose from it, and you import it
            into your own library.
          </Trans>
        </p>
      </Part>

      <Part id="software" title={t`Software Folio is built on`}>
        <p>
          <Trans>
            Folio’s own code is open source under the MIT licence. The open source packages in the code your browser
            downloads, with their licences, are listed in{' '}
            <a href={`/${file}`} className={legalLink} data-testid="credits-third-party-licences">
              {file}
            </a>
            . It includes the GPL-3.0 parts of the Folio voice below, and where their source is.
          </Trans>
        </p>
        <p>{t`The Folio voice runs on:`}</p>
        <ul className="list-disc space-y-2 pl-5">
          {ENGINE_SOFTWARE.map((software) => (
            <SoftwareCredit key={software.name} software={software} />
          ))}
        </ul>
      </Part>
    </LegalPage>
  )
}
