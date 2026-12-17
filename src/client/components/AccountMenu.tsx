import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { Link, useRouterState } from '@tanstack/react-router'
import {
  BookA,
  BookMarked,
  ChartNoAxesColumn,
  ChevronDown,
  FolderGit2,
  FolderTree,
  Highlighter,
  KeyRound,
  Layers,
  LogIn,
  LogOut,
  Newspaper,
  Rss,
  Sparkles,
  UserRound,
  Webhook,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { signOutSubmit } from '~/client/features/account/sign-out'
import { cn } from '~/client/lib/cn'
import type { Viewer } from '~/server/auth'

export function SignInLink({ className, onClick }: { className?: string; onClick?: () => void }) {
  const location = useRouterState({ select: (s) => s.location })
  const next = ['/login', '/login-code'].includes(location.pathname) ? undefined : location.href
  return (
    <Link
      to="/login"
      search={next && next !== '/library' ? { next } : {}}
      onClick={onClick}
      data-testid="sign-in-link"
      className={cn('flex h-11 items-center justify-center gap-1.5 text-[15px] font-semibold transition', className)}
    >
      <LogIn className="size-4" aria-hidden />
      <Trans>Sign in</Trans>
    </Link>
  )
}

const MENU_LINKS = [
  { to: '/account', label: msg`Account`, icon: UserRound, key: 'account' },
  { to: '/account/books', label: msg`My books`, icon: BookMarked, key: 'books' },
  { to: '/account/articles', label: msg`Articles`, icon: Newspaper, key: 'articles' },
  { to: '/account/feed', label: msg`Feed`, icon: Rss, key: 'feed' },
  { to: '/account/highlights', label: msg`Highlights`, icon: Highlighter, key: 'highlights' },
  { to: '/account/organise', label: msg`Organise`, icon: FolderTree, key: 'organise' },
  { to: '/account/stats', label: msg`Stats`, icon: ChartNoAxesColumn, key: 'stats' },
  { to: '/account/repos', label: msg`Repositories`, icon: FolderGit2, key: 'repos' },
  { to: '/account/flashcards', label: msg`Flashcards`, icon: Layers, key: 'flashcards' },
  { to: '/account/vocabulary', label: msg`Words`, icon: BookA, key: 'vocabulary' },
  { to: '/account/prompts', label: msg`Prompts`, icon: Sparkles, key: 'prompts' },
  { to: '/account/api-keys', label: msg`API keys`, icon: KeyRound, key: 'api-keys' },
  { to: '/account/webhooks', label: msg`Webhooks`, icon: Webhook, key: 'webhooks' },
] as const

export function AccountMenu({
  viewer,
  placement,
  className,
}: {
  viewer: Viewer
  placement: 'up' | 'down'
  className?: string
}) {
  const { t } = useLingui()
  const { username } = viewer
  const ref = useRef<HTMLDetailsElement>(null)
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const [open, setOpen] = useState(false)

  // biome-ignore lint/correctness/useExhaustiveDependencies: pathname is the trigger, not a value used inside.
  useEffect(() => {
    if (ref.current) ref.current.open = false
  }, [pathname])

  useEffect(() => {
    if (!open) return
    const close = (e: Event) => {
      const isKey = e instanceof KeyboardEvent
      if (isKey ? e.key !== 'Escape' : ref.current?.contains(e.target as Node)) return
      if (ref.current) ref.current.open = false
      if (isKey) ref.current?.querySelector('summary')?.focus()
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', close)
    }
  }, [open])

  const up = placement === 'up'
  const itemClass =
    'flex h-11 w-full items-center gap-2.5 rounded-xl px-3 text-left text-[15px] text-body transition hover:bg-panel hover:text-ink'
  return (
    <details ref={ref} className={cn('relative', className)} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary
        aria-label={t`Account menu, signed in as ${username}`}
        data-testid="account-menu"
        className={cn(
          'flex h-11 cursor-pointer list-none items-center gap-2 text-[15px] font-medium text-body transition hover:bg-panel hover:text-ink [&::-webkit-details-marker]:hidden',
          up ? 'w-full rounded-xl px-3' : 'rounded-full px-3',
        )}
      >
        <UserRound className="size-[18px] shrink-0" aria-hidden />
        <span className={cn('truncate', up ? 'flex-1 text-left' : 'hidden max-w-[12ch] md:inline')}>{username}</span>
        <ChevronDown className={cn('size-4 shrink-0 transition-transform', open !== up && 'rotate-180')} aria-hidden />
      </summary>
      <div
        className={cn(
          'absolute z-10 rounded-2xl border border-line bg-surface p-2 shadow-[0_30px_60px_-30px_rgb(0_0_0/0.6)]',
          up
            ? 'bottom-full left-0 mb-2 w-full min-w-56'
            : 'top-[calc(100%+10px)] right-0 max-h-[calc(100dvh-var(--site-nav-h)-20px)] w-60 overflow-y-auto',
        )}
      >
        <p className="px-3 pt-1 pb-2 text-[13px] text-subtle">
          <Trans>
            Signed in as <span className="font-medium text-ink">{username}</span>
          </Trans>
        </p>
        {MENU_LINKS.map(({ to, label, icon: Icon, key }) => (
          <Link key={to} to={to} className={itemClass} data-testid="account-menu-link" data-key={key}>
            <Icon className="size-4" aria-hidden />
            {t(label)}
          </Link>
        ))}
        <form method="post" action="/logout" className="mt-1 border-t border-line pt-1" onSubmit={signOutSubmit}>
          <button type="submit" className={itemClass} data-testid="account-sign-out">
            <LogOut className="size-4" aria-hidden />
            <Trans>Sign out</Trans>
          </button>
        </form>
      </div>
    </details>
  )
}
