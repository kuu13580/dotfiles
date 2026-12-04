// Based on nextscape/ns-mods effort-router 0.12.1 (MIT, Copyright (c) 2026 Nextscape Inc.). See ../LICENSE.
import type { Level, Prev } from '../types'

// Pure routing logic: what the classifier reads, and how its answer becomes
// the turn's effort. No `$` here, so tests share it as is.

export const LEVELS: readonly Level[] = ['low', 'medium', 'high', 'xhigh']

export const CLASSIFIER =
  'Classify the text by its [rubric]. Answer with exactly one word, one of: low, medium, high, xhigh. No other words.'

// The turn waits for the judgment; past this the previous level stands.
export const JUDGE_TIMEOUT_MS = 4_000

const RUBRIC = [
  '[rubric] Judge how much reasoning the [request] needs, reading it in the context of [prev_request] and [prev_answer_tail]. Judge by how uncertain the right answer is and how costly a miss would be, not by the amount of work:',
  'low = nothing could be overlooked: chat, a confirmation, thanks or closing, a translation, a commit, a fully specified mechanical edit (a typo, a rename, a move);',
  'medium = ordinary work with a clear approach: implementing a settled approach or design, adding a test, explaining code, looking something up;',
  'high = the right answer is uncertain: finding the cause of a bug, comparing design options, reviewing a diff, sorting out vague requirements;',
  'xhigh = a miss is costly and the work is hard: a review or audit of a whole codebase, finding every occurrence of something across a project, a project-wide migration, a fundamental redesign or root-cause fix, a fix that still fails, concurrency, security or data-loss risks, or long autonomous work.',
].join(' ')

const MIN_CHARS = 20

const PREV_REQUEST_CHARS = 100
const ANSWER_TAIL_CHARS = 300
const REQUEST_HEAD_CHARS = 600
const REQUEST_TAIL_CHARS = 200

// The level a reply names: its first word, whatever case, marks or
// punctuation wrap it ("High.", "**xhigh**").
export function levelOf(label: string | undefined): Level | undefined {
  const head = label?.toLowerCase().match(/^[^a-z]*([a-z]+)/)?.[1]
  return LEVELS.find(level => level === head)
}

// The session's own effort as a step names it, read as one of ours.
export function asLevel(effort: string | number | undefined): Level | null {
  if (effort === 'max' || effort === 'xhigh') return 'xhigh'
  if (effort === 'high' || effort === 'medium' || effort === 'low') return effort
  return null
}

// Routed: the models that keep the prompt cache across effort changes, and
// later versions. Major and minor are numbers of their own: 4.15 < 5.5.
const ROUTED_FROM: Readonly<Record<string, readonly [number, number]>> = {
  opus: [5, 5],
  sonnet: [5, 5],
  haiku: [5, 5],
  fable: [5, 1],
  mythos: [5, 1],
}

export function isRouted(model: string): boolean {
  const found = /claude-(opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d{1,2})(?!\d))?/.exec(model)
  if (!found) return false
  const [fromMajor, fromMinor] = ROUTED_FROM[found[1]!]!
  const major = Number(found[2])
  return major > fromMajor || (major === fromMajor && Number(found[3] ?? 0) >= fromMinor)
}

// Why the session's effort is left as launched, or null to route it.
// `cmdline`: the claude process's arguments, one per line (/proc), or joined
// by spaces (ps), where a prompt mentioning "--effort" reads as the flag too.
// A `--bg` session's process does not carry its launch's arguments, so it is
// routed even when launched with `--effort`.
export function skipReason(launch: { isInteractive: boolean; envEffort?: string; cmdline?: string }): string | null {
  if (!launch.isInteractive) return 'claude -p'
  if (launch.envEffort) return 'CLAUDE_CODE_EFFORT_LEVEL'
  const text = (launch.cmdline ?? '').trim()
  const args = text.includes('\n') ? text.split('\n') : text.split(/\s+/)
  if (args.some(arg => arg === '--effort' || arg.startsWith('--effort='))) return '--effort'
  return null
}

const NOTICES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^\s*<task-notification>/, 'task notice'],
  [/^\s*(?:Another Claude session sent a message[^\n]*\n\s*)?<agent-message\b/, 'agent message'],
  [/^\s*The \S+ plugin sent a message:/, 'plugin message'],
  [/^\s*Your claude\.ai usage limit has reset\./, 'continuation'],
]

// What a prompt that is not the person's request is (a background task's
// notice, a subagent's report, a plugin's message, a continuation), told by
// the frame it starts with, or null for a request.
export function noticeOf(text: string): string | null {
  return NOTICES.find(([frame]) => frame.test(text))?.[1] ?? null
}

const FOLLOW_UP =
  /^(?:\d{1,2}|ok|okay|おk|おけ|おっけー|オッケー|はい|うん|ええ|了解|りょうかい|承知|yes|yep|sure|please|go|ahead|lgtm|お願い|おねがい|よろしく|頼む|頼みます|どうぞ|ぜひ|それで|これで|そう|いい|良い|進めて|すすめて|やって|続けて|つづけて|続き|続行|して|します|いたします|致します|ください|下さい|です|じゃあ|では|番|案|で|よ|ね|と)+$/

// Whether a prompt shorter than MIN_CHARS only agrees, says go on or picks an
// offered option by number ("OK", "はい、進めてください", "2で", "①"): it
// carries the previous level unjudged. "いいえ", "やめて", "でも" do not.
export function isFollowUp(text: string): boolean {
  if (text.length >= MIN_CHARS) return false
  const line = text
    .replace(/[０-９ａ-ｚＡ-Ｚ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[①-⑳]/g, c => String(c.charCodeAt(0) - 0x2460 + 1))
    .toLowerCase()
    .replace(/[\s、,。.．!！~〜…・]/g, '')
  return FOLLOW_UP.test(line)
}

// Code and stack traces become markers: the signal stays, the tokens go.
export function compact(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang: string, body: string) => {
      const lines = body.split('\n').filter(Boolean).length
      return `[code${lang ? `: ${lang}` : ''} ${lines} lines]`
    })
    .replace(/(?:^[ \t]*(?:at .+|File ".+", line \d+.*)\n?){3,}/gm, run => {
      const lines = run.split('\n').filter(Boolean).length
      return `[stack trace: ${lines} lines]\n`
    })
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const oneLine = (text: string) => compact(text).replace(/\s+/g, ' ')

export function tail(text: string, chars = ANSWER_TAIL_CHARS): string {
  const line = oneLine(text)
  return line.length <= chars ? line : `…${line.slice(-chars)}`
}

export function head(text: string, chars = PREV_REQUEST_CHARS): string {
  const line = oneLine(text)
  return line.length <= chars ? line : `${line.slice(0, chars)}…`
}

// What the classifier reads: the rubric, short excerpts of the previous turn,
// then this request, compacted and clipped to its head and tail.
export function compose(request: string, prev: Prev | null): string {
  const lines = [RUBRIC]
  if (prev) lines.push(`[prev_request] ${prev.request}`, `[prev_answer_tail] ${prev.answerTail}`)
  const text = compact(request)
  const clipped =
    text.length <= REQUEST_HEAD_CHARS + REQUEST_TAIL_CHARS
      ? text
      : `${text.slice(0, REQUEST_HEAD_CHARS)} … ${text.slice(-REQUEST_TAIL_CHARS)}`
  lines.push(`[request chars=${request.length}] ${clipped}`)
  return lines.join('\n')
}

// Why a turn runs at its level. `auto`: judged. Carrying the previous level
// unjudged: `short` (isFollowUp), `notice` (noticeOf), `unsure` (no label in
// the answer), `error` (the call failed). `manual`: set by /effort, the
// session's effort as is. `level` null: the session's effort as is.
export type Why = 'auto' | 'short' | 'notice' | 'manual' | 'unsure' | 'error'
export type Decision = { level: Level | null; why: Why }

export function decide(answer: string | Error, prev: Level | null): Decision {
  if (answer instanceof Error) return { level: prev, why: 'error' }
  const judged = levelOf(answer)
  return judged === undefined ? { level: prev, why: 'unsure' } : { level: judged, why: 'auto' }
}
