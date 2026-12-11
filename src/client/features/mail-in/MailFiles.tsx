import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { Trans, useLingui } from '@lingui/react/macro'
import { useRouter } from '@tanstack/react-router'
import { useState } from 'react'
import { Button, DateTime, Notice, Section } from '~/client/features/account/ui'
import { byteSize } from '~/client/lib/byte-size'
import type { MailItemView } from '~/shared/mail-in/contract'
import { discardMailItem, fetchMailFile } from './mail-client'

export const FILE_GONE = msg`That file couldn’t be fetched. It may have been imported or discarded already.`
const DISCARD_FAILED = msg`That file couldn’t be discarded. Try again.`

/**
 * The book files emailed to the reader's Folio address, on My books above the importer. Import fetches one and hands
 * it to the importer as a picked file; Discard deletes it. Both wait while the importer is busy with another book. A
 * file whose sender wasn't verified is marked, as anyone may have sent it.
 */
export function MailFiles({
  items,
  importBlocked,
  onFile,
}: {
  items: readonly MailItemView[]
  /** Why Import is off just now, such as another import running; undefined when it is on. */
  importBlocked?: string
  onFile: (file: File, id: string) => void
}) {
  const { t, i18n } = useLingui()
  const router = useRouter()
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set())
  const [working, setWorking] = useState<string | null>(null)
  const [problem, setProblem] = useState<MessageDescriptor | null>(null)
  const shown = items.filter((item) => !gone.has(item.id))
  if (!shown.length) return null

  const take = async (id: string) => {
    setWorking(id)
    setProblem(null)
    const file = await fetchMailFile(id)
    setWorking(null)
    if (file) onFile(file, id)
    else setProblem(FILE_GONE)
  }

  const discard = async (id: string) => {
    setWorking(id)
    setProblem(null)
    const done = await discardMailItem(id)
    setWorking(null)
    if (!done) return setProblem(DISCARD_FAILED)
    setGone((now) => new Set([...now, id]))
    void router.invalidate()
  }

  return (
    <Section id="mail-files" title={t`From your email`}>
      <ul className="divide-y divide-line">
        {shown.map((item) => {
          const name = item.fileName ?? t`Book file`
          const size = byteSize(i18n, item.bytes)
          const sender = item.sender.name || item.sender.address
          return (
            <li
              key={item.id}
              className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
              data-testid="mail-file"
              data-key={item.id}
            >
              <div className="min-w-0">
                <p className="font-semibold text-ink [overflow-wrap:anywhere]">{name}</p>
                <p className="mt-0.5 text-[13.5px] text-muted">
                  {sender ? (
                    <Trans>
                      {size} · from {sender} · <DateTime iso={item.receivedAt} />
                    </Trans>
                  ) : (
                    <Trans>
                      {size} · from an unknown sender · <DateTime iso={item.receivedAt} />
                    </Trans>
                  )}
                </p>
                {!item.senderVerified && (
                  <p className="mt-0.5 font-semibold text-[13.5px] text-ink" data-testid="mail-unverified">
                    <Trans>Sender not verified</Trans>
                  </p>
                )}
              </div>
              <div className="flex shrink-0 gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={working !== null || importBlocked !== undefined}
                  title={importBlocked}
                  aria-label={t`Import ${name}`}
                  onClick={() => void take(item.id)}
                  data-testid="mail-file-import"
                >
                  <Trans>Import</Trans>
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  disabled={working !== null}
                  aria-label={t`Discard ${name}`}
                  onClick={() => void discard(item.id)}
                  data-testid="mail-file-discard"
                >
                  <Trans>Discard</Trans>
                </Button>
              </div>
            </li>
          )
        })}
      </ul>
      {problem && (
        <Notice kind="error" data-testid="mail-file-error">
          {t(problem)}
        </Notice>
      )}
    </Section>
  )
}
