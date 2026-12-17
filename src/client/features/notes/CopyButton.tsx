import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'

/** Copies text, saying in a status line whether it worked. */
export function CopyButton({ text, testId, statusTestId }: { text: string; testId: string; statusTestId: string }) {
  const { t } = useLingui()
  const [said, setSaid] = useState<MessageDescriptor | null>(null)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setSaid(msg`Copied`)
    } catch {
      setSaid(msg`Couldn’t copy. Select the text and copy it instead.`)
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => void copy()}
        className="inline-flex h-9 items-center rounded-full border border-line px-3.5 text-[13.5px] font-medium transition hover:border-accent/60"
        data-testid={testId}
      >
        {t`Copy`}
      </button>
      <p role="status" className="text-[13px] text-muted" data-testid={statusTestId}>
        {said && t(said)}
      </p>
    </div>
  )
}
