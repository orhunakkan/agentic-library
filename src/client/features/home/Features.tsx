import { Trans, useLingui } from '@lingui/react/macro'
import { FeatureRow } from './FeatureRow'
import { AskPreview, ReadAloudPreview } from './previews'
import { HighlightsPreview, ImportPreview, SettingsPreview } from './previews-shelf'

export function Features() {
  const { t } = useLingui()
  return (
    <section
      id="features"
      tabIndex={-1}
      aria-labelledby="features-title"
      className="mt-24 scroll-mt-20 outline-none sm:mt-32"
    >
      <p className="text-[14px] font-semibold tracking-[0.14em] text-accent uppercase">{t`What it does`}</p>
      <h2
        id="features-title"
        className="mt-3 max-w-[720px] font-display text-[34px] leading-tight font-bold tracking-tight text-ink sm:text-[44px]"
      >
        {t`One app for reading, listening and remembering.`}
      </h2>
      <div className="mt-10">
        <FeatureRow
          hue="violet"
          label={t`Ask the AI`}
          title={t`Questions that can’t spoil the ending.`}
          preview={<AskPreview />}
        >
          <p>
            <Trans>
              With an account, ask the AI about what you’re reading and get answers from the book itself, each with a
              link to the page it came from. It only sees the pages you’ve read, unless you ask it to use the whole
              book. Select a passage to have it explained, or ask for a recap of the story so far.
            </Trans>
          </p>
          <p>
            <Trans>
              Ask out loud and hear the answer spoken. Have it quiz you, or make flashcards from the book, and save the
              prompts you use often.
            </Trans>
          </p>
          <p className="text-[15px] text-muted">
            <Trans>
              Uses your own Anthropic, OpenAI or Gemini key, or your own OpenAI-compatible endpoint, and they bill you
              directly; Folio adds nothing. Answers link to pages with a Claude model.
            </Trans>
          </p>
        </FeatureRow>
        <FeatureRow
          hue="cyan"
          label={t`Listen`}
          title={t`Press play on any page, or any audiobook.`}
          preview={<ReadAloudPreview />}
        >
          <p>
            <Trans>
              Any book can be read aloud by your device’s own voices, or by the Folio voice, which sounds the same on
              every device and works offline. Each sentence is marked as it’s spoken, the page turns by itself, and the
              reading carries on while you browse the library.
            </Trans>
          </p>
          <p>
            <Trans>
              With an account, import an M4B or MP3 audiobook and play it in the same player, with chapters, a sleep
              timer and listening bookmarks. Ask the AI a question out loud while you listen: the reading pauses, and
              you hear the answer.
            </Trans>
          </p>
        </FeatureRow>
        <FeatureRow
          hue="amber"
          label={t`Remember`}
          title={t`Mark it once. Find it anywhere.`}
          preview={<HighlightsPreview />}
        >
          <p>
            <Trans>
              With an account, highlight a passage in one of four colours, as a fill, an underline or a line through,
              and add a note to it. Your highlights follow you to every device and gather on one page across your books.
              Bookmark a page to come back to, and export your highlights as Markdown, CSV or JSON, with a citation
              under each if you want one.
            </Trans>
          </p>
          <p>
            <Trans>
              Flashcards come back for review when they’re due. Ask makes the cards from the book, so you don’t have to
              write them.
            </Trans>
          </p>
        </FeatureRow>
        <FeatureRow
          hue="pink"
          label={t`Your own books`}
          title={t`Bring the books you already own.`}
          preview={<ImportPreview />}
        >
          <p>
            <Trans>
              With an account, import an EPUB, a PDF, a Markdown file or a ZIP of Markdown, a plain text file, a saved
              web page, a Word document, a FictionBook file or a DRM-free Kindle book. Your browser reads the file, so
              the file itself is never uploaded, and the book is yours alone: no one else can open it.
            </Trans>
          </p>
          <p>
            <Trans>
              Add an audiobook as one M4B file or the MP3 files of one book; its audio is uploaded to your account. Save
              web articles to read later, with highlights, Ask and read aloud.
            </Trans>
          </p>
        </FeatureRow>
        <FeatureRow
          hue="coral"
          label={t`Read your way`}
          title={t`Light, sepia, dark or high contrast. Your font, your size, your spacing.`}
          preview={<SettingsPreview />}
        >
          <p>
            <Trans>
              Pick the page’s colours, one of five reading fonts, the size of the type, the line spacing, the width of
              the column, and whether pages turn or scroll. Folio remembers them, and your theme, font, spacing and
              width follow you to every device.
            </Trans>
          </p>
        </FeatureRow>
      </div>
    </section>
  )
}
