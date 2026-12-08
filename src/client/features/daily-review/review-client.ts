import { type AnswerProblem, type ChangeResult, postChange } from '~/client/lib/post'
import { type ReviewAction, reviewActionPath } from '~/shared/daily-review/contract'

/** Records Keep, Less often or Don't show again on one of today's highlights; `true` once the server has it. */
export function reviewHighlight(
  id: string,
  action: ReviewAction,
): Promise<ChangeResult<true, Exclude<AnswerProblem, 'stale'>>> {
  return postChange(reviewActionPath(id), { action }, (body) => (body.done === true ? true : undefined))
}
