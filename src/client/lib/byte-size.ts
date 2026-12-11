import type { I18n } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { GB } from '~/shared/audiobooks/limits'
import { formatNumber } from '~/shared/i18n/intl-format'
import { KB, MB } from '~/shared/import/limits'

/**
 * A size as people read it, in the page's language: whole KB, or MB and GB with one decimal, such as 512 KB, 100 MB
 * or 1.5 GB, as `formatBytes` writes it in English.
 */
export function byteSize(i18n: I18n, bytes: number): string {
  const size = (value: number) => formatNumber(i18n.locale, value, { maximumFractionDigits: 1, useGrouping: false })
  if (bytes <= 0) return i18n._(msg`${size(0)} KB`)
  const kilobytes = Math.max(1, Math.round(bytes / KB))
  if (kilobytes < 1024) return i18n._(msg`${size(kilobytes)} KB`)
  const megabytes = Math.round((bytes / MB) * 10) / 10
  if (megabytes < 1024) return i18n._(msg`${size(megabytes)} MB`)
  return i18n._(msg`${size(Math.round((bytes / GB) * 10) / 10)} GB`)
}
