import '~/client/styles/app.css'
import type { AnyRouter } from '@tanstack/react-router'
import { describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { ToastProvider } from '~/client/components/Toast'
import { Route } from '~/routes/account/prompts/index'
import { type AskPromptsState, type AskPromptView, MAX_ASK_PROMPTS } from '~/shared/ask-prompts/prompts'
import { pageTitle, untranslatedWords, visibleText } from '../../../../support/client/i18n'
import { pageText } from '../../../../support/client/page-text'
import { mountRoute, type TestRouteContext } from '../../../../support/client/router'

const server = vi.hoisted(() => ({ getAskPrompts: vi.fn<() => Promise<AskPromptsState>>() }))
vi.mock('~/server/account-functions', () => server)

/** A reader's prompts, their names and instructions accented, so data never reads as English left untranslated. */
const prompt = (n: number, change: Partial<AskPromptView> = {}): AskPromptView => ({
  id: `0b7e0000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  name: `Śūmmāŕĩśē ${n}`,
  appliesTo: 'pages',
  instruction: 'Śūm ūƥ ţĥē çĥāƥţēŕ śō ƒāŕ.',
  ...change,
})
const PROMPTS = [prompt(1), prompt(2, { name: 'Ēxƥļāĩñ', appliesTo: 'passage', instruction: 'Ēxƥļāĩñ ţĥĩś.' })]
const FULL = Array.from({ length: MAX_ASK_PROMPTS }, (_, i) => prompt(i + 1))

/** An answer from a prompt route, as `src/server/ask-prompts/actions.ts` sends it. */
const answerWith = (status: number, body: Record<string, unknown>) =>
  vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(
      async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
    )

function openPrompts(state: AskPromptsState, context: TestRouteContext): Promise<AnyRouter> {
  server.getAskPrompts.mockResolvedValue(state)
  return mountRoute(
    Route,
    '/account/prompts/',
    { sourceUrl: null },
    {
      context: { viewer: { username: 'ŕēādēŕ' }, ...context },
      wrap: (children) => <ToastProvider>{children}</ToastProvider>,
    },
  )
}

/** Opens the page with `prompts`, waits for its heading, then takes `steps` there. */
async function showPrompts(
  context: TestRouteContext,
  prompts: AskPromptView[],
  steps: () => Promise<void> = async () => {},
): Promise<AnyRouter> {
  const router = await openPrompts({ state: 'ready', prompts }, context)
  await expect.element(page.getByTestId('prompts-title')).toBeVisible()
  await steps()
  return router
}

/** The name field, found by its name: its label is translated in the pseudo-locale. */
const nameField = () => document.querySelector('input[name="prompt-name"]') as HTMLInputElement

const save = () => page.getByTestId('prompt-save').click()

/**
 * Every state of the Prompts page, each reached as a reader reaches it: no prompts with the starters, a list, a full
 * list, editing, deleting, each kind of form error, the counter near the limit, the line after a change, and the page
 * when the prompts can't be read.
 */
const PROMPTS_STATES: [string, (context: TestRouteContext) => Promise<AnyRouter>][] = [
  ['no prompts, with the starters', (context) => showPrompts(context, [])],
  ['two prompts', (context) => showPrompts(context, PROMPTS)],
  ['as many prompts as an account keeps', (context) => showPrompts(context, FULL)],
  [
    'a starter used',
    (context) => showPrompts(context, [], () => page.getByTestId('prompt-starter-use').first().click()),
  ],
  [
    'editing a prompt',
    (context) =>
      showPrompts(context, PROMPTS, async () => {
        await page.getByTestId('prompt-edit').first().click()
        await expect.element(page.getByTestId('prompt-cancel')).toBeVisible()
      }),
  ],
  [
    'deleting a prompt',
    (context) =>
      showPrompts(context, PROMPTS, async () => {
        await page.getByTestId('prompt-delete').first().click()
        await expect.element(page.getByRole('dialog')).toBeVisible()
      }),
  ],
  [
    'a prompt with no name',
    (context) =>
      showPrompts(context, PROMPTS, async () => {
        await save()
        await expect.element(page.getByTestId('prompt-error')).toBeVisible()
      }),
  ],
  [
    'a name already used',
    (context) =>
      showPrompts(context, PROMPTS, async () => {
        answerWith(409, { error: 'exists' })
        await page.getByTestId('prompt-instruction').fill('Ŵĥō ĩś ŵĥō?')
        await userEvent.fill(nameField(), 'Ēxƥļāĩñ')
        await save()
        await expect.element(page.getByTestId('prompt-error')).toBeVisible()
      }),
  ],
  [
    'a prompt near its length limit',
    (context) =>
      showPrompts(context, PROMPTS, async () => {
        await page.getByTestId('prompt-instruction').fill('ā'.repeat(1_850))
        await expect.element(page.getByTestId('prompt-count')).toBeVisible()
      }),
  ],
  [
    'a prompt over its length limit',
    (context) =>
      showPrompts(context, PROMPTS, async () => {
        await page.getByTestId('prompt-instruction').fill('ā'.repeat(2_100))
        await userEvent.fill(nameField(), 'Ļōñĝ')
        await save()
        await expect.element(page.getByTestId('prompt-error')).toBeVisible()
      }),
  ],
  [
    'a prompt saved',
    (context) =>
      showPrompts(context, PROMPTS, async () => {
        answerWith(201, { prompt: prompt(3, { name: 'Ŕēçāƥ' }) })
        await page.getByTestId('prompt-instruction').fill('Ŕēçāƥ ĩţ.')
        await userEvent.fill(nameField(), 'Ŕēçāƥ')
        await save()
        await expect.element(page.getByTestId('prompts-status')).not.toBeEmptyDOMElement()
      }),
  ],
  [
    'a refused move',
    (context) =>
      showPrompts(context, PROMPTS, async () => {
        answerWith(401, { error: 'signed_out' })
        await page.getByTestId('prompt-move-down').first().click()
        await expect.element(page.getByTestId('toast')).not.toBeEmptyDOMElement()
      }),
  ],
  [
    'signed out',
    async (context) => {
      const router = await openPrompts({ state: 'signed_out' }, context)
      await expect.element(page.getByTestId('prompts-error')).toBeVisible()
      return router
    },
  ],
  [
    'prompts that can’t be read',
    async (context) => {
      const router = await openPrompts({ state: 'unavailable' }, context)
      await expect.element(page.getByTestId('prompts-error')).toBeVisible()
      return router
    },
  ],
]

/**
 * Words the pseudo-locale leaves as they are: the site's and the AI providers' names, and the site's own menus around
 * the page, which other areas translate.
 */
const ALLOWED = ['Folio', 'Anthropic', 'OpenAI']

describe('the Prompts page’s text', () => {
  it.each(PROMPTS_STATES)('reads in English as it did before translation: %s', async (_state, show) => {
    const router = await show({})
    expect(pageText(router)).toMatchSnapshot()
  })

  it.each(PROMPTS_STATES)('leaves no English in the pseudo-locale: %s', async (_state, show) => {
    const router = await show({ locale: 'en-XA' })
    expect(untranslatedWords([pageTitle(router), ...visibleText(document.body)], ALLOWED)).toEqual([])
  })
})
