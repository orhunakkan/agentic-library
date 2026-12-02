import { LoaderCircle } from 'lucide-react'
import type { ReactNode } from 'react'

/** A spinning loader beside what an import is busy with, announced to screen readers as it changes. */
export function StatusLine({ testId, children }: { testId: string; children: ReactNode }) {
  return (
    <p role="status" className="flex items-center gap-2 text-[15px] text-ink" data-testid={testId}>
      <LoaderCircle className="size-5 animate-spin" aria-hidden />
      {children}
    </p>
  )
}
