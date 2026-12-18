import type { I18n, MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { ImageOff } from 'lucide-react'
import { createElement, Fragment, type ReactNode, useContext } from 'react'
import { AppLink } from '~/client/components/AppLink'
import { type RunCode, RunCodeContext, RunOpenButton } from '~/client/features/run-code/RunButtons'
import { type AlertKind, type FrontMatterField, isMdTag, type MdNode } from '~/shared/github-repos/md-node'
import { codeText } from '~/shared/github-repos/md-text'
import { fenceLang } from '~/shared/run-code/langs'
import type { ChapterListing } from '~/shared/run-code/listings'
import { CodeFence } from './CodeView'
import { PICTURES_OFFLINE_TEXT } from './repo-messages'
import { repoHref, repoRawHref } from './repos-client'

const ALERT_TITLE: Record<AlertKind, MessageDescriptor> = {
  note: msg({ message: 'Note', context: 'a callout in a Markdown file' }),
  tip: msg`Tip`,
  important: msg`Important`,
  warning: msg`Warning`,
  caution: msg`Caution`,
}

/**
 * The parts drawn here that aren't the file's own text are marked `data-highlight-skip`, so `readPage` of the view
 * reads what `mdText` gives: the front matter table, alert titles, picture placeholders and run buttons.
 */
interface Context {
  repoId: string
  showExternal: boolean
  /** Whether a repository picture can show: offline, only the ones the copy kept do, and the rest's place says so. */
  pictureShows: (path: string) => boolean
  run: RunCode | null
  /** The runnable fences drawn so far, in order. Once the file is drawn, all of them. */
  fences: ChapterListing[]
  /** The page's i18n, for the few words drawn here that aren't the file's. */
  i18n: I18n
}

function PicturePlaceholder({ alt, note, testId }: { alt: string; note: string; testId: string }) {
  const { t } = useLingui()
  return (
    <span
      className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-dashed border-line px-2 py-1 align-middle text-[13px] text-muted"
      data-testid={testId}
      data-highlight-skip
    >
      <ImageOff className="size-3.5 shrink-0" aria-hidden />
      <span className="truncate">
        {alt || t`Picture`} <span className="text-subtle">({note})</span>
      </span>
    </span>
  )
}

function render(nodes: readonly MdNode[], context: Context): ReactNode {
  // biome-ignore lint/suspicious/noArrayIndexKey: a rendered file's nodes are fixed for its render; their order is their identity.
  return nodes.map((node, i) => <Fragment key={i}>{renderNode(node, context)}</Fragment>)
}

function renderCode(node: Extract<MdNode, { t: 'code' }>, context: Context): ReactNode {
  const { run } = context
  const lang = run ? fenceLang(node.lang) : null
  if (!run || !lang) return <CodeFence code={node.code} lang={node.lang} />
  const { fences } = context
  const fenceNumber = fences.length + 1
  const code = codeText(node.code)
  const key = `fence-${fenceNumber}`
  fences.push({ key, page: null, number: fenceNumber, lang, code })
  const above =
    fenceNumber > 1
      ? async () => fences.filter((fence) => fence.lang === lang && fence.number < fenceNumber)
      : undefined
  return (
    <div className="relative">
      <CodeFence code={node.code} lang={node.lang} runnable />
      <span data-highlight-skip>
        <RunOpenButton
          lang={lang}
          listingNumber={fenceNumber}
          tone="site"
          onOpen={(opener) => run.open({ lang, code, key, opener, above })}
        />
      </span>
    </div>
  )
}

function renderLink(node: Extract<MdNode, { t: 'link' }>, context: Context): ReactNode {
  const children = render(node.c, context)
  const { to } = node
  if (to.kind === 'external')
    return (
      <a
        href={to.href}
        title={node.title}
        target="_blank"
        rel="noopener noreferrer nofollow"
        data-testid="repo-md-link"
      >
        {children}
      </a>
    )
  if (to.kind === 'anchor')
    return (
      <a href={`#${to.id}`} title={node.title} data-testid="repo-md-link">
        {children}
      </a>
    )
  return (
    <AppLink
      href={repoHref(context.repoId, to.path, 'preview', to.anchor)}
      title={node.title}
      data-testid="repo-md-link"
    >
      {children}
    </AppLink>
  )
}

function renderImage(node: Extract<MdNode, { t: 'img' }>, context: Context): ReactNode {
  const size = { width: node.width, height: node.height, align: node.align }
  if (node.source.kind === 'repo' && !context.pictureShows(node.source.path))
    return (
      <PicturePlaceholder alt={node.alt} note={context.i18n._(PICTURES_OFFLINE_TEXT)} testId="repo-offline-picture" />
    )
  if (node.source.kind === 'repo')
    return (
      <img
        src={repoRawHref(context.repoId, node.source.path)}
        alt={node.alt}
        title={node.title}
        loading="lazy"
        {...size}
      />
    )
  if (context.showExternal)
    return (
      <img
        src={node.source.src}
        alt={node.alt}
        title={node.title}
        loading="lazy"
        referrerPolicy="no-referrer"
        {...size}
      />
    )
  return <PicturePlaceholder alt={node.alt} note={node.source.host} testId="repo-external-image" />
}

function renderElement(node: Extract<MdNode, { t: 'el' }>, context: Context): ReactNode {
  if (!isMdTag(node.tag)) return render(node.c, context)
  const { attrs = {} } = node
  const props: Record<string, unknown> = {
    id: attrs.id,
    title: attrs.title,
    align: attrs.align,
    colSpan: attrs.colSpan,
    rowSpan: attrs.rowSpan,
    open: attrs.open,
    start: attrs.start,
  }
  if (node.tag === 'summary') props['data-testid'] = 'repo-md-summary'
  if (node.tag === 'br' || node.tag === 'hr') return createElement(node.tag, props)
  return createElement(node.tag, props, render(node.c, context))
}

function renderNode(node: MdNode, context: Context): ReactNode {
  switch (node.t) {
    case 'text':
      return node.v
    case 'task':
      return (
        <input
          type="checkbox"
          checked={node.checked}
          disabled
          readOnly
          aria-label={context.i18n._(msg`Task`)}
          data-testid="repo-md-task"
        />
      )
    case 'code':
      return renderCode(node, context)
    case 'alert':
      return (
        <div className="repo-alert" data-kind={node.kind}>
          <p className="repo-alert-title" data-highlight-skip>
            {context.i18n._(ALERT_TITLE[node.kind])}
          </p>
          {render(node.c, context)}
        </div>
      )
    case 'link':
      return renderLink(node, context)
    case 'img':
      return renderImage(node, context)
    case 'el':
      return renderElement(node, context)
  }
}

function FrontMatter({ fields }: { fields: readonly FrontMatterField[] }) {
  return (
    <table data-testid="repo-front-matter" data-highlight-skip>
      <tbody>
        {fields.map((field) => (
          <tr key={field.key}>
            <th scope="row">{field.key}</th>
            <td>{field.yaml ? <pre>{field.value}</pre> : field.value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function MdView({
  repoId,
  nodes,
  frontMatter,
  showExternal,
  pictureShows,
}: {
  repoId: string
  nodes: readonly MdNode[]
  frontMatter: readonly FrontMatterField[]
  showExternal: boolean
  pictureShows: (path: string) => boolean
}) {
  const run = useContext(RunCodeContext)
  const { i18n } = useLingui()
  return (
    <div className="repo-md">
      {frontMatter.length > 0 && <FrontMatter fields={frontMatter} />}
      {render(nodes, { repoId, showExternal, pictureShows, run, fences: [], i18n })}
    </div>
  )
}
