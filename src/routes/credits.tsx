import { createFileRoute, Link } from '@tanstack/react-router'
import { LegalPage, legalHead, legalLink, Part } from '~/client/components/LegalPage'
import {
  BASES,
  ENGINE_SOFTWARE,
  FOLIO_VOICES,
  type FolioVoice,
  LICENCES,
  voiceUrl,
} from '~/shared/read-aloud/folio-voices'

const DESCRIPTION = 'Who made the Folio voice: each voice’s dataset and licence, and the software it runs on.'

export const Route = createFileRoute('/credits')({
  head: () => legalHead('Credits', '/credits', DESCRIPTION),
  component: CreditsPage,
})

const languageOf = (lang: string) => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(lang) ?? lang
  } catch {
    return lang
  }
}

function Licence({ id, testId, dataKey }: { id: FolioVoice['licence']; testId: string; dataKey: string }) {
  const licence = LICENCES[id]
  return licence.url ? (
    <a href={licence.url} className={legalLink} rel="license noreferrer" data-testid={testId} data-key={dataKey}>
      {licence.name}
    </a>
  ) : (
    licence.name.toLowerCase()
  )
}

function VoiceCredit({ voice }: { voice: FolioVoice }) {
  const base = voice.base ? BASES[voice.base] : null
  return (
    <li>
      <strong>{voice.name}</strong>, {languageOf(voice.lang)}
      {voice.dataset.by ? `, by ${voice.dataset.by}` : ''}, from the{' '}
      <a
        href={voice.dataset.url}
        className={legalLink}
        rel="noreferrer"
        data-testid="credits-voice-dataset"
        data-key={voice.id}
      >
        {voice.dataset.name}
      </a>{' '}
      dataset, <Licence id={voice.licence} testId="credits-voice-licence" dataKey={voice.id} />.
      {base?.credit && base.url && (
        <>
          {' '}
          Fine-tuned from Piper’s {base.name} voice, trained on{' '}
          <a
            href={base.url}
            className={legalLink}
            rel="noreferrer"
            data-testid="credits-voice-base"
            data-key={voice.id}
          >
            {base.credit}
          </a>
          , <Licence id={base.licence} testId="credits-base-licence" dataKey={voice.id} />.
        </>
      )}
      {base && !base.credit && <> Fine-tuned from Piper’s {base.name} voice (CC0).</>}{' '}
      <a
        href={voiceUrl(voice.files.card, voice.id)}
        className={legalLink}
        data-testid="credits-voice-card"
        data-key={voice.id}
      >
        Model card
      </a>
    </li>
  )
}

function CreditsPage() {
  return (
    <LegalPage
      title="Credits"
      titleTestId="credits-title"
      lead={
        <>
          The Folio voice reads books aloud on your device with Piper neural voices. These are the people and projects
          behind it. See also{' '}
          <Link to="/privacy" className={legalLink} data-testid="credits-privacy-link">
            Privacy
          </Link>
          .
        </>
      }
    >
      <Part id="voices" title="Voices">
        <p>
          Each voice’s licence allows commercial use along its whole training chain. Our copy of each model card is
          linked beside it.
        </p>
        <ul className="list-disc space-y-2 pl-5">
          {FOLIO_VOICES.map((voice) => (
            <VoiceCredit key={voice.id} voice={voice} />
          ))}
        </ul>
      </Part>

      <Part id="free-books" title="Free books">
        <p>
          The free public-domain books you can search for on My books come from{' '}
          <a href="https://www.gutenberg.org" className={legalLink} rel="noreferrer" data-testid="credits-gutenberg">
            Project Gutenberg
          </a>
          , which has offered free ebooks since 1971. Folio fetches the book you choose from it, and you import it into
          your own library.
        </p>
      </Part>

      <Part id="software" title="Software Folio is built on">
        <p>
          Folio’s own code is open source under the MIT licence. The open source packages in the code your browser
          downloads, with their licences, are listed in{' '}
          <a href="/third-party-licenses.txt" className={legalLink} data-testid="credits-third-party-licences">
            third-party-licenses.txt
          </a>
          . It includes the GPL-3.0 parts of the Folio voice below, and where their source is.
        </p>
        <p>The Folio voice runs on:</p>
        <ul className="list-disc space-y-2 pl-5">
          {ENGINE_SOFTWARE.map((software) => (
            <li key={software.name}>
              <strong>{software.name}</strong>
              {software.version ? ` ${software.version}` : ''}: {software.what}.{' '}
              <a
                href={software.licence.url}
                className={legalLink}
                rel="license noreferrer"
                data-testid="credits-software-licence"
                data-key={software.name}
              >
                {software.licence.name}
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
          ))}
        </ul>
      </Part>
    </LegalPage>
  )
}
