// Based on nextscape/ns-mods effort-router 0.12.1 (MIT, Copyright (c) 2026 Nextscape Inc.). See ../LICENSE.
import type { Level } from '../types'

// What Haiku reads to pick the effort. Editing this changes how every prompt
// is judged; check the result with `/effort-router eval` and `/effort-router log`.

export const CLASSIFIER =
  'Classify the text by its [rubric]. Answer with exactly one word, one of: low, medium, high, xhigh, unknown. No other words.'

const JUDGE_BY =
  'Judge the work the [request] asks for, reading it in the context of [prev_request], [prev_answer_tail] and [prev_options]: a reply that agrees to, confirms or picks something asks for the work it refers to. When [request] is such a reply, however short or casual, the work is what the question or proposal at the end of [prev_answer_tail] (or the item it names) says will be done next: agreeing to start building something is judged as building it, agreeing to nothing more than a push, a post, saving a note or closing is low, but a proposal that also fixes, reviews or changes something is judged by that work. Judge that work by how uncertain the right answer is and how costly a miss would be, not by its amount or by how short the request is:'

const LEVEL_RULES: Record<Level, string> = {
  low: 'no work, or nothing could be overlooked: chat, thanks or closing, a translation, a commit, a fully specified mechanical edit (a typo, a rename, a move)',
  medium: 'ordinary work with a clear approach: implementing a settled approach or design, adding a test, explaining code, looking something up',
  high: 'the right answer is uncertain: finding the cause of a bug, comparing design options, reviewing a diff, sorting out vague requirements',
  xhigh: 'a miss is costly and the work is hard: a review or audit of a whole codebase, finding every occurrence of something across a project, a project-wide migration, a fundamental redesign or root-cause fix, a fix that still fails, concurrency, security or data-loss risks, or long autonomous work',
}

// When the work cannot be told, the setting picks the effort instead.
const UNKNOWN_RULE = 'unknown = what work the [request] asks for cannot be read from it and its context (a "go on" with no previous turn)'

export const RUBRIC = `[rubric] ${JUDGE_BY} ${[...Object.entries(LEVEL_RULES).map(([level, rule]) => `${level} = ${rule}`), UNKNOWN_RULE].join('; ')}.`
