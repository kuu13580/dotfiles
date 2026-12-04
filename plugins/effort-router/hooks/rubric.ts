// Based on nextscape/ns-mods effort-router 0.12.1 (MIT, Copyright (c) 2026 Nextscape Inc.). See ../LICENSE.
import type { Level } from '../types'

// What Haiku reads to pick the effort. Editing this changes how every prompt
// is judged; check the result with `/effort-router log`.

export const CLASSIFIER =
  'Classify the text by its [rubric]. Answer with exactly one word, one of: low, medium, high, xhigh. No other words.'

const JUDGE_BY =
  'Judge how much reasoning the [request] needs, reading it in the context of [prev_request] and [prev_answer_tail]. Judge by how uncertain the right answer is and how costly a miss would be, not by the amount of work:'

const LEVEL_RULES: Record<Level, string> = {
  low: 'nothing could be overlooked: chat, a confirmation, thanks or closing, a translation, a commit, a fully specified mechanical edit (a typo, a rename, a move)',
  medium: 'ordinary work with a clear approach: implementing a settled approach or design, adding a test, explaining code, looking something up',
  high: 'the right answer is uncertain: finding the cause of a bug, comparing design options, reviewing a diff, sorting out vague requirements',
  xhigh: 'a miss is costly and the work is hard: a review or audit of a whole codebase, finding every occurrence of something across a project, a project-wide migration, a fundamental redesign or root-cause fix, a fix that still fails, concurrency, security or data-loss risks, or long autonomous work',
}

export const RUBRIC = `[rubric] ${JUDGE_BY} ${Object.entries(LEVEL_RULES).map(([level, rule]) => `${level} = ${rule}`).join('; ')}.`

// Added only when the prompt picks offered options.
export const CHOICE_RULE =
  '[choice] The [request] picks the [selected] options the previous answer offered: judge the work those options name on the same scale (a commit or closing is low, implementing a settled approach is medium), however heavy the previous turn was.'

// Added only when the prompt is a short agreement to an answer that asked something.
export const REPLY_RULE =
  '[reply] The [request] is a short reply agreeing to what [prev_answer_tail] proposed or asked. Read it as a request for that proposed work, stated in full, and judge that work on the same scale; the agreement itself weighs nothing (agreeing to a commit is low, to drafting a spec or design is high, to investigating a cause is high).'
