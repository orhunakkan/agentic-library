import { Plus } from 'lucide-react'
import type { ReactNode } from 'react'

const link = 'font-medium text-accent hover:text-accent-strong hover:underline'

/** The questions, in order. `sourceUrl` is null when the code isn't linked, as in `HomeFooter`. */
function questions(sourceUrl: string | null): { question: string; answer: ReactNode }[] {
  return [
    {
      question: 'Do I need an account to read?',
      answer:
        'Yes. Folio doesn’t come with books: you bring your own, and they’re kept in your account. An account is free, and it also gives you Ask the AI and X-Ray, audiobooks and articles, highlights, notes and flashcards, a reading journal, word lookup and a vocabulary list, running code, GitHub repositories, reading goals, shelves, offline reading and listening, sync across devices and passkeys. The Sign in page says how to get one.',
    },
    {
      question: 'What do the AI features cost?',
      answer:
        'Folio doesn’t charge for them. You add your own Anthropic or OpenAI API key, and they bill you for what you use: a question to Ask costs from about a cent to a few dollars, depending on the model and how much of the book it reads, and an X-Ray of a whole novel about ten cents. Or save your own OpenAI-compatible endpoint, such as OpenRouter: your text then goes to that address, under its terms, and costs what it charges. Translating on this device, in browsers that offer it, is free and needs no key.',
    },
    {
      question: 'Are my own books private?',
      answer:
        'Yes. Only you can open them. Other readers never see them in their library, in search or in share links, and deleting one removes it at once.',
    },
    {
      question: 'Which voices does Read aloud use?',
      answer:
        'Your device’s own voices, which are free and speak any language your device does. Or the Folio voice, a natural voice in many languages that’s downloaded once, sounds the same on every device and works offline. With your own ElevenLabs or OpenAI key, their voices can read too, and so can a speech server of your own, such as Kokoro, saved as your endpoint. Online voices are labelled, because they send the text to their maker to be spoken.',
    },
    {
      question: 'Does Folio work offline?',
      answer:
        'With an account, download a book, an audiobook, or a GitHub repository you’ve added, to read or listen with no connection. You can highlight, add notes and bookmark in a downloaded book offline too, and the changes are saved to your account once you’re back online. Your account page lists what this device keeps, and how much room it takes. Downloads are removed when you sign out.',
    },
    {
      question: 'Can a script or an AI agent use my library?',
      answer:
        'Yes, through Folio’s API. Make an access token on your account page, and a script, an app or an AI agent can read your books, reading progress, highlights, notes and flashcards with it. An agent such as Claude Code can also connect to Folio’s MCP server at /api/mcp with the token, to search your books and ask about them on your own AI key, only up to your place. A read-only token can’t change anything, and you can revoke a token at any time.',
    },
    {
      question: 'Can my highlights go to Readwise, Obsidian or Notion?',
      answer:
        'Yes, through Readwise. Save your Readwise access token under API keys on your account page, and Folio sends your highlights and their notes to your Readwise account, then each new or edited one shortly after. From Readwise they can go on to Obsidian, Notion and others. Removing the token stops it.',
    },
    {
      question: 'Can KOReader keep my place in step with Folio?',
      answer:
        'Yes, with KOReader’s Progress sync. Make an e-reader key on your account page, then in KOReader choose Progress sync, then Custom sync server, with Folio’s address followed by /koreader, your username, and the key as the password. It syncs EPUB or PDF books you imported from the same file KOReader opens. It keeps your place, not highlights.',
    },
    {
      question: 'Is Folio open source?',
      answer: sourceUrl ? (
        <>
          Yes, under the MIT licence. Read the{' '}
          <a href={sourceUrl} rel="noopener" className={link} data-testid="faq-source-link">
            source code
          </a>{' '}
          to see how it works, or to run your own copy.
        </>
      ) : (
        'Yes, under the MIT licence, so you can read how it works or run your own copy.'
      ),
    },
  ]
}

export function Faq({ sourceUrl }: { sourceUrl: string | null }) {
  return (
    <section id="faq" aria-labelledby="faq-title" className="mt-24 scroll-mt-20 sm:mt-32">
      <h2
        id="faq-title"
        className="font-display text-[34px] leading-tight font-bold tracking-tight text-ink sm:text-[44px]"
      >
        Questions
      </h2>
      <div className="mt-8 divide-y divide-line-soft border-y border-line-soft">
        {questions(sourceUrl).map(({ question, answer }) => (
          <details key={question} className="group">
            <summary
              data-testid="faq-question"
              data-key={question}
              className="flex cursor-pointer list-none items-center justify-between gap-4 py-5 text-[18px] font-semibold text-ink [&::-webkit-details-marker]:hidden"
            >
              {question}
              <Plus
                aria-hidden="true"
                className="size-5 shrink-0 text-muted group-open:rotate-45 motion-safe:transition-transform"
              />
            </summary>
            <p className="max-w-[720px] pb-6 text-[16px] leading-relaxed text-body">{answer}</p>
          </details>
        ))}
      </div>
    </section>
  )
}
