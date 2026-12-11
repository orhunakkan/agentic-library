import { Trans, useLingui } from '@lingui/react/macro'
import type { AccountStorage } from '~/shared/limits/limits'
import { OVER_LIMIT, STORAGE_INTRO, storageLines } from './storage-text'
import { mutedText, Section } from './ui'

export function StorageSection({ storage }: { storage: AccountStorage }) {
  const { t, i18n } = useLingui()
  return (
    <Section id="storage" title={t`Storage`}>
      <p className={mutedText}>{t(STORAGE_INTRO)}</p>
      <ul className="mt-5 space-y-5">
        {storageLines(storage, i18n).map(({ key, label, text, value, max, over }) => (
          <li key={key} className="space-y-1.5" data-testid={`account-storage-${key}`}>
            <p id={`storage-${key}`} className="text-[14.5px] text-ink">
              <Trans>
                <span className="font-medium">{label}:</span> {text}
              </Trans>
            </p>
            <meter
              aria-labelledby={`storage-${key}`}
              min={0}
              max={max}
              value={value}
              className="h-2 w-full max-w-[360px]"
            />
            {over && <p className="text-[13.5px] font-medium text-ink">{t(OVER_LIMIT)}</p>}
          </li>
        ))}
      </ul>
    </Section>
  )
}
