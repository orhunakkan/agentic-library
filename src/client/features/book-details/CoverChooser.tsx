import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { ImagePlus, LoaderCircle, type LucideIcon, X } from 'lucide-react'
import { type ReactNode, useId } from 'react'
import { BookCover } from '~/client/components/BookCover'
import { cn } from '~/client/lib/cn'
import type { CoverImage } from '~/shared/content/library'
import type { CoverSource } from '~/shared/content/private-book'
import type { CoverStyle } from '~/shared/content/schema'

export const chooserButton =
  'inline-flex h-11 items-center gap-2 rounded-xl border border-line bg-surface px-4 text-[14.5px] font-semibold text-ink transition hover:border-accent-line hover:bg-panel disabled:cursor-not-allowed disabled:opacity-60'

export const IMAGE_PROBLEMS = {
  unreadable: msg`That image couldn’t be read. Choose a JPEG, PNG or WebP image.`,
  small: msg`That image is too small. Choose one at least 64 pixels wide.`,
} as const

/**
 * The English twins of IMAGE_PROBLEMS and coverSource, for the import page until it is translated (#166's imports
 * half); a unit test keeps each equal to its message. Remove them once nothing imports them.
 */
export const IMAGE_PROBLEM_TEXT = {
  unreadable: 'That image couldn’t be read. Choose a JPEG, PNG or WebP image.',
  small: 'That image is too small. Choose one at least 64 pixels wide.',
} as const

export function coverSourceText(source: CoverSource | null): string {
  switch (source) {
    case 'epub':
    case 'zip':
    case 'pdf':
    case 'audio':
    case 'fb2':
      return 'From the book’s file'
    case 'upload':
      return 'Your image'
    case 'open-library':
      return 'Cover from Open Library'
    default:
      return 'Generated from the title'
  }
}

/** Where a book's cover came from; a book with none has the cover generated from its title. */
export function coverSource(source: CoverSource | null): MessageDescriptor {
  switch (source) {
    case 'epub':
    case 'zip':
    case 'pdf':
    case 'audio':
    case 'fb2':
      return msg`From the book’s file`
    case 'upload':
      return msg`Your image`
    case 'open-library':
      return msg`Cover from Open Library`
    default:
      return msg`Generated from the title`
  }
}

/** A button that opens the file picker: a hidden file input, and its label styled as the button. */
export function ChooseFileButton({
  accept,
  icon: Icon,
  busy,
  onChoose,
  testId,
  children,
}: {
  accept: string
  icon: LucideIcon
  /** Shows a spinner in place of the icon and turns the button off. */
  busy: boolean
  onChoose: (file: File) => void
  testId: string
  children: ReactNode
}) {
  const id = useId()
  return (
    <span>
      <input
        id={id}
        type="file"
        accept={accept}
        className="peer sr-only"
        disabled={busy}
        data-testid={testId}
        onChange={(e) => {
          const file = e.currentTarget.files?.[0]
          e.currentTarget.value = ''
          if (file) onChoose(file)
        }}
      />
      <label
        htmlFor={id}
        className={cn(
          chooserButton,
          'cursor-pointer peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-surface',
          busy && 'pointer-events-none opacity-60',
        )}
      >
        {busy ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : <Icon className="size-4" aria-hidden />}
        {children}
      </label>
    </span>
  )
}

export function ChooseImageButton({ onChoose, busy }: { onChoose: (file: File) => void; busy?: string | null }) {
  const { t } = useLingui()
  return (
    <ChooseFileButton
      accept="image/jpeg,image/png,image/webp"
      icon={ImagePlus}
      busy={Boolean(busy)}
      onChoose={onChoose}
      testId="cover-choose-image"
    >
      {busy ?? t`Choose an image…`}
    </ChooseFileButton>
  )
}

export function CoverChooser({
  title,
  author,
  style,
  cover,
  sourceText,
  onChoose,
  onGenerated,
  busy,
  error,
  children,
}: {
  title: string
  author: string
  style: CoverStyle
  cover: CoverImage | null
  sourceText: ReactNode
  onChoose?: (file: File) => void
  onGenerated?: () => void
  busy?: string | null
  error?: string | null
  children?: ReactNode
}) {
  const { t } = useLingui()
  return (
    <div className="flex flex-wrap items-start gap-5">
      <BookCover
        title={title}
        author={author}
        cover={style}
        image={cover}
        className="w-[120px] shrink-0 rounded-lg shadow-[0_12px_28px_-14px_rgb(0_0_0/0.6)]"
      />
      <div className="min-w-0 flex-[1_1_220px]">
        <p className="text-[13px] text-muted">{sourceText}</p>
        <div className="mt-3 flex flex-wrap gap-3">
          {onChoose && <ChooseImageButton onChoose={onChoose} busy={busy} />}
          {onGenerated && cover && (
            <button
              type="button"
              className={chooserButton}
              onClick={onGenerated}
              disabled={Boolean(busy)}
              data-testid="cover-use-generated"
            >
              <X className="size-4" aria-hidden />
              {t`Use the generated cover`}
            </button>
          )}
          {children}
        </div>
        {error && (
          <p role="alert" className="mt-3 text-[14px] text-red-700 dark:text-red-300" data-testid="cover-error">
            {error}
          </p>
        )}
      </div>
    </div>
  )
}
