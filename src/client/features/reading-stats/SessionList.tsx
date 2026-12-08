import { AppLink } from '~/client/components/AppLink'
import { DateTime } from '~/client/features/account/ui'
import type { SessionStats } from '~/shared/reading-stats/contract'
import { formatDuration, SESSION_KINDS, SESSIONS_EMPTY, sessionBookTitle, sessionSpeedLine } from './stats-copy'

/** The newest sessions: when each started, in the reader's zone, its book, its kind and time, and its speed. */
export function SessionList({ sessions, zone }: { sessions: SessionStats[]; zone: string }) {
  if (sessions.length === 0) {
    return (
      <p className="text-[15px] text-muted" data-testid="stats-sessions-empty">
        {SESSIONS_EMPTY}
      </p>
    )
  }
  return (
    <ul className="divide-y divide-line">
      {sessions.map((session) => {
        const title = sessionBookTitle(session.title)
        return (
          <li
            key={session.startedAt}
            data-testid="stats-session"
            className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0"
          >
            <div className="min-w-0 flex-[1_1_200px]">
              <p className="text-[15px] font-medium [overflow-wrap:anywhere]" data-testid="stats-session-book">
                {session.href ? (
                  <AppLink
                    href={session.href}
                    data-testid="stats-session-link"
                    className="text-ink transition hover:text-accent"
                  >
                    {title}
                  </AppLink>
                ) : (
                  <span className="text-ink">{title}</span>
                )}
              </p>
              <p className="text-[13px] text-muted">
                <DateTime iso={session.startedAt} timeZone={zone} />
              </p>
            </div>
            <div className="text-right text-[13.5px]">
              <p className="font-medium text-ink tabular" data-testid="stats-session-kind">
                {`${SESSION_KINDS[session.kind]} · ${formatDuration(session.seconds)}`}
              </p>
              {session.wordsPerMinute !== null && (
                <p className="text-muted" data-testid="stats-session-speed">
                  {sessionSpeedLine(session.wordsPerMinute)}
                </p>
              )}
            </div>
          </li>
        )
      })}
    </ul>
  )
}
