import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { useToast } from '~/client/components/Toast'
import { AccountPage, Button, Notice, Section } from '~/client/features/account/ui'
import { DialogTitle, Modal } from '~/client/features/admin/ConfirmDialog'
import { type AskPromptsState, type AskPromptView, MAX_ASK_PROMPTS } from '~/shared/ask-prompts/prompts'
import { STARTER_PROMPTS } from '~/shared/ask-prompts/starters'
import { PromptCard } from './PromptCard'
import { EMPTY_DRAFT, type PromptDraft, PromptForm } from './PromptForm'
import {
  appliesToText,
  countText,
  deleteQuestion,
  EMPTY_TEXT,
  PROMPTS_INTRO,
  type PromptProblem,
  type PromptStatus,
  promptProblemText,
  statusText,
} from './prompt-messages'
import { useAskPrompts } from './use-ask-prompts'

function Starters({ onUse }: { onUse: (draft: PromptDraft) => void }) {
  const { t } = useLingui()
  return (
    <>
      <p className="mt-10 text-[15px] text-body" data-testid="prompts-empty">
        {t(EMPTY_TEXT)}
      </p>
      <ul className="mt-4 flex flex-col gap-4">
        {STARTER_PROMPTS.map((starter) => {
          const name = t(starter.name)
          const instruction = t(starter.instruction)
          return (
            <li
              key={starter.key}
              className="rounded-[22px] border border-dashed border-line p-5 md:p-6"
              data-testid="prompt-starter"
              data-key={starter.key}
            >
              <h2 className="text-[17px] font-bold text-ink">{name}</h2>
              <p className="mt-1 text-[14px] text-muted">{t(appliesToText(starter.appliesTo))}</p>
              <p className="mt-3 text-[15px] leading-relaxed text-body">{instruction}</p>
              <Button
                type="button"
                variant="secondary"
                className="mt-4"
                onClick={() => onUse({ name, appliesTo: starter.appliesTo, instruction })}
                aria-label={t`Use “${name}”`}
                data-testid="prompt-starter-use"
              >
                {t`Use this`}
              </Button>
            </li>
          )
        })}
      </ul>
    </>
  )
}

function DeleteDialog({
  prompt,
  onClose,
  onDelete,
}: {
  prompt: AskPromptView | null
  onClose: () => void
  onDelete: (prompt: AskPromptView) => void
}) {
  const { t } = useLingui()
  return (
    <Modal open={prompt !== null} labelledBy="prompt-delete-title" onClose={onClose}>
      {prompt && (
        <>
          <DialogTitle id="prompt-delete-title">{t`Delete prompt`}</DialogTitle>
          <p className="mt-3 text-[15px] leading-relaxed text-muted">{t(deleteQuestion(prompt.name))}</p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Button type="button" variant="danger" onClick={() => onDelete(prompt)} data-testid="prompt-delete-confirm">
              {t`Delete`}
            </Button>
            <Button type="button" variant="secondary" onClick={onClose} data-testid="prompt-delete-cancel">
              {t`Cancel`}
            </Button>
          </div>
        </>
      )}
    </Modal>
  )
}

function PromptsList({ initial }: { initial: readonly AskPromptView[] }) {
  const { t } = useLingui()
  const { prompts, create, edit, move, remove } = useAskPrompts(initial)
  const toast = useToast()
  const [editing, setEditing] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<AskPromptView | null>(null)
  const [status, setStatus] = useState<{ status: PromptStatus; name: string; reportCount: number } | null>(null)
  const [draft, setDraft] = useState<{ draft: PromptDraft; starterUses: number }>({
    draft: EMPTY_DRAFT,
    starterUses: 0,
  })

  /**
   * Puts the prompt's card back in place of its form, and the focus on its Edit button. It renders at once: after a save
   * a frame can come before React's own render, with no Edit button there yet to focus.
   */
  const closeEdit = (id: string) => {
    flushSync(() => setEditing(null))
    document.querySelector<HTMLElement>(`[data-prompt-edit="${id}"]`)?.focus()
  }

  const report = (next: PromptStatus, name: string) =>
    setStatus((s) => ({ status: next, name, reportCount: (s?.reportCount ?? 0) + 1 }))
  const refused = (problem: PromptProblem) => toast(t(promptProblemText(problem)))

  const onMove = async (prompt: AskPromptView, direction: 'up' | 'down') => {
    const result = await move(prompt.id, direction)
    if (result.ok) report(direction === 'up' ? 'moved-up' : 'moved-down', prompt.name)
    else refused(result.problem)
  }

  const onDelete = async (prompt: AskPromptView) => {
    setDeleting(null)
    const result = await remove(prompt.id)
    if (result.ok || result.problem === 'not_found') report('deleted', prompt.name)
    else refused(result.problem)
  }

  const full = prompts.length >= MAX_ASK_PROMPTS

  return (
    <>
      <p className="mt-8 text-[14px] font-medium text-muted" data-testid="prompts-count">
        {t(countText(prompts.length))}
      </p>
      <p className="sr-only" role="status" aria-live="polite" data-testid="prompts-status" key={status?.reportCount}>
        {status ? t(statusText(status.status, status.name)) : ''}
      </p>
      {!full && editing === null && (
        <Section id="new-prompt" title={t`New prompt`}>
          <PromptForm
            key={draft.starterUses}
            initial={draft.draft}
            focusName={draft.starterUses > 0}
            onSave={async (fields) => {
              const result = await create(fields)
              if (result.ok) {
                report('saved', result.value.name)
                setDraft({ draft: EMPTY_DRAFT, starterUses: 0 })
              }
              return result
            }}
          />
        </Section>
      )}
      {prompts.length === 0 && (
        <Starters onUse={(starter) => setDraft((d) => ({ draft: starter, starterUses: d.starterUses + 1 }))} />
      )}
      {prompts.length > 0 && (
        <ul className="mt-6 flex flex-col gap-4" aria-label={t`Your prompts`}>
          {prompts.map((prompt, i) =>
            editing === prompt.id ? (
              <li
                key={prompt.id}
                className="rounded-[22px] border border-accent-line bg-surface p-5 md:p-6"
                data-testid="prompt-card"
                data-key={prompt.id}
              >
                <PromptForm
                  initial={prompt}
                  focusName
                  onSave={async (fields) => {
                    const result = await edit(prompt.id, fields)
                    if (result.ok) {
                      report('saved', result.value.name)
                      closeEdit(prompt.id)
                    } else if (result.problem === 'not_found') {
                      setEditing(null)
                      refused('not_found')
                    }
                    return result
                  }}
                  onCancel={() => closeEdit(prompt.id)}
                />
              </li>
            ) : (
              <PromptCard
                key={prompt.id}
                prompt={prompt}
                first={i === 0}
                last={i === prompts.length - 1}
                onEdit={() => setEditing(prompt.id)}
                onMove={(direction) => void onMove(prompt, direction)}
                onDelete={() => setDeleting(prompt)}
              />
            ),
          )}
        </ul>
      )}
      <DeleteDialog prompt={deleting} onClose={() => setDeleting(null)} onDelete={(p) => void onDelete(p)} />
    </>
  )
}

export function PromptsPage({ state }: { state: AskPromptsState }) {
  const { t } = useLingui()
  return (
    <AccountPage eyebrow={t`Account`} title={t`Your prompts`} titleTestId="prompts-title" lead={t(PROMPTS_INTRO)} nav>
      {state.state === 'ready' ? (
        <PromptsList key={state.prompts.map((p) => p.id).join()} initial={state.prompts} />
      ) : (
        <Notice kind="error" data-testid="prompts-error">
          {t(promptProblemText(state.state === 'signed_out' ? 'signed_out' : 'failed'))}
        </Notice>
      )}
    </AccountPage>
  )
}
