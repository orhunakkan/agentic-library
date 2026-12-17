import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import {
  BookA,
  BookUser,
  Bot,
  Fingerprint,
  Flame,
  FolderGit2,
  Library,
  type LucideIcon,
  MonitorDown,
  MonitorSmartphone,
  Send,
  SquareTerminal,
  WifiOff,
} from 'lucide-react'
import { cn } from '~/client/lib/cn'
import { HUE_CLASSES } from '~/client/lib/hue-classes'
import type { Hue } from '~/shared/content/hues'

interface Tile {
  icon: LucideIcon
  hue: Hue
  title: MessageDescriptor
  text: MessageDescriptor
}

/** The smaller features, each in one line. Every one needs an account except installing the app. */
const TILES: readonly Tile[] = [
  {
    icon: BookA,
    hue: 'violet',
    title: msg`Look up any word`,
    text: msg`See it in Wiktionary and Wikipedia, or have the AI translate it or explain it in context.`,
  },
  {
    icon: BookUser,
    hue: 'coral',
    title: msg`X-Ray: who’s who so far`,
    text: msg`The people, places and terms in the chapters you’ve read, with the pages that name them, built on your own AI key.`,
  },
  {
    icon: SquareTerminal,
    hue: 'cyan',
    title: msg`Run the code in a book`,
    text: msg`JavaScript, TypeScript, Python (with numpy, pandas, sympy and matplotlib) and SQL code blocks run in your browser.`,
  },
  {
    icon: FolderGit2,
    hue: 'lime',
    title: msg`Read GitHub repositories`,
    text: msg`Browse public repositories as they were at the last refresh. Folio never changes anything on GitHub.`,
  },
  {
    icon: Bot,
    hue: 'pink',
    title: msg`Connect an AI agent`,
    text: msg`Claude can sign in to Folio, and another agent can use an access token. It searches your library over MCP, asks about a book only up to your place, and saves highlights if you let it.`,
  },
  {
    icon: Send,
    hue: 'lime',
    title: msg`Send highlights to Readwise`,
    text: msg`Save your Readwise token, and your highlights and notes go to Readwise, and from there to Obsidian, Notion and others.`,
  },
  {
    icon: Flame,
    hue: 'amber',
    title: msg`Reading goals and streaks`,
    text: msg`Set a daily goal, keep your streak going, and see the books you finished this year.`,
  },
  {
    icon: Library,
    hue: 'pink',
    title: msg`Shelves and ratings`,
    text: msg`Sort your books onto shelves of your own, and rate them.`,
  },
  {
    icon: WifiOff,
    hue: 'coral',
    title: msg`Read and listen offline`,
    text: msg`Download a book, an audiobook, or a GitHub repository you’ve added, to read or listen without a connection.`,
  },
  {
    icon: MonitorDown,
    hue: 'cyan',
    title: msg`Install it as an app`,
    text: msg`Add Folio to your home screen or desktop. On Android, the installed app is in the share menu, for links and book files.`,
  },
  {
    icon: MonitorSmartphone,
    hue: 'violet',
    title: msg`Pick up on any device`,
    text: msg`Open a book on another device, and Folio offers the place you reached.`,
  },
  {
    icon: Fingerprint,
    hue: 'amber',
    title: msg`Sign in with a passkey`,
    text: msg`Use your fingerprint, face or device PIN, with no password to type.`,
  },
]

export function MoreFeatures() {
  const { t } = useLingui()
  return (
    <section aria-labelledby="more-features-title" className="mt-20">
      <h2
        id="more-features-title"
        className="font-display text-[30px] leading-tight font-bold tracking-tight text-ink sm:text-[40px]"
      >
        {t`And everything around the reading.`}
      </h2>
      <p className="mt-3 text-[17px] leading-relaxed text-body">{t`With your account.`}</p>
      <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {TILES.map(({ icon: Icon, hue, title, text }) => (
          <li key={title.id} className="rounded-2xl border border-line bg-surface p-5 sm:p-6">
            <span
              aria-hidden="true"
              className={cn('grid size-10 place-items-center rounded-xl border', HUE_CLASSES[hue].tint)}
            >
              <Icon className={cn('size-5', HUE_CLASSES[hue].ink)} />
            </span>
            <h3 className="mt-4 font-display text-[19px] leading-snug font-bold text-ink">{t(title)}</h3>
            <p className="mt-1.5 text-[15.5px] leading-relaxed text-body">{t(text)}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}
