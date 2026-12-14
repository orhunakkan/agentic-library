import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { CardEditor, type CardText } from '~/client/features/flashcards/CardEditor'
import { type FlashcardProblem, saveCard } from '~/client/features/flashcards/flashcards-client'
import type { PagePosition } from '~/shared/content/position'
import type { CardOrigin } from '~/shared/flashcards/limits'

/**
 * Saves a card made in the reader at `position`: null once saved, or the problem that stopped it. A front the book
 * has already is `exists`, as the server answers the card already there rather than a second one.
 */
export async function saveReaderCard(
  book: string,
  position: PagePosition,
  origin: CardOrigin,
  text: CardText,
): Promise<FlashcardProblem | null> {
  const result = await saveCard({ book, ...text, position, origin })
  if (!result.ok) return result.problem
  return result.value.existed ? 'exists' : null
}

/** New card, at the top of the Highlights tab: a card the reader writes, saved at the page being read. */
export function NewReaderCard({ book, position }: { book: string; position: PagePosition }) {
  const { t } = useLingui()
  const [writing, setWriting] = useState(false)
  const [saved, setSaved] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  /** Set when the editor closes, so focus goes back to New card. */
  const refocus = useRef(false)

  useEffect(() => {
    if (writing || !refocus.current) return
    refocus.current = false
    button.current?.focus()
  }, [writing])

  const close = () => {
    refocus.current = true
    setWriting(false)
  }

  if (writing)
    return (
      <div className="rounded-xl border border-r-line bg-r-paper p-3">
        <CardEditor
          initial={{ front: '', back: '' }}
          look="reader"
          saveLabel={t`Save card`}
          onCancel={close}
          onSave={async (text) => {
            const problem = await saveReaderCard(book, position, 'manual', text)
            if (problem) return problem
            setSaved(true)
            close()
            return null
          }}
        />
      </div>
    )
  return (
    <div className="flex flex-wrap items-center gap-3 px-1">
      <button
        ref={button}
        type="button"
        data-testid="highlights-new-card"
        onClick={() => {
          setSaved(false)
          setWriting(true)
        }}
        className="inline-flex min-h-9 items-center rounded-full border border-r-line px-3 text-[13px] font-medium text-r-ink transition hover:bg-r-line/60 eink:hover:bg-transparent"
      >
        {t`New card`}
      </button>
      <p role="status" className="text-[12.5px] text-r-muted">
        {saved ? t`Card saved` : ''}
      </p>
    </div>
  )
}
