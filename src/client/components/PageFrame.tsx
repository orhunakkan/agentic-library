import type { ReactNode } from 'react'

/**
 * A page of reading text, such as an account page or a legal page: a narrow column with an eyebrow, its title and a
 * lead.
 */
export function PageFrame({
  eyebrow,
  title,
  titleTestId,
  lead,
  children,
}: {
  eyebrow: string
  title: string
  titleTestId: string
  /** The paragraph under the title, left out when there's none. */
  lead?: ReactNode
  children: ReactNode
}) {
  return (
    <main
      id="main"
      className="mx-auto w-full max-w-[720px] px-4 pt-12 md:px-8 md:pt-16"
      style={{ paddingBottom: 'calc(96px + var(--player-h))' }}
    >
      <p className="eyebrow text-accent">{eyebrow}</p>
      <h1
        className="mt-3 font-display text-[clamp(34px,4vw,48px)] wrap-anywhere leading-[1.05] font-bold tracking-[-0.03em] text-ink"
        data-testid={titleTestId}
      >
        {title}
      </h1>
      {lead && <p className="mt-3 max-w-[60ch] text-[16px] leading-relaxed text-muted">{lead}</p>}
      {children}
    </main>
  )
}
