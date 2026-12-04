// Based on nextscape/ns-mods effort-router 0.12.1 (MIT, Copyright (c) 2026 Nextscape Inc.). See ../LICENSE.
import type { Level, Option, Prev } from '../types'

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

// Added only when they apply, so an ordinary request reads the rubric alone.
const CHOICE_RULE =
  '[choice] The [request] picks the [selected] options the previous answer offered: judge the work those options name on the same scale (a commit or closing is low, implementing a settled approach is medium), however heavy the previous turn was.'
const REPLY_RULE =
  '[reply] The [request] is a short reply agreeing to what [prev_answer_tail] proposed or asked. Read it as a request for that proposed work, stated in full, and judge that work on the same scale; the agreement itself weighs nothing (agreeing to a commit is low, to drafting a spec or design is high, to investigating a cause is high).'

const MIN_CHARS = 20

const MAX_OPTIONS = 10
const OPTION_CHARS = 150
const ASK_TAIL_CHARS = 200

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

// CRLF reads as LF; full-width digits and letters as ASCII; a circled
// number as "1.".
function normalize(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[０-９Ａ-Ｚａ-ｚ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[①-⑳]/g, c => `${c.charCodeAt(0) - 0x2460 + 1}.`)
}

function cleanOption(text: string): string {
  const line = oneLine(text.replace(/\*\*|`/g, '').replace(/\|\s*$/, '').replace(/\s*\|\s*/g, ' / '))
  return line.length <= OPTION_CHARS ? line : `${line.slice(0, OPTION_CHARS)}…`
}

const OPTION_LINE = /^\s*(?:[-*+]\s+)?(?:\*\*)?(?:案|option\s*)?[(（]?(\d{1,2}|[A-Za-z])(?:[.．)）:：、])(?:\*\*)?\s*(?!\d)(.+)$/i
const OPTION_ROW = /^\s*\|\s*(?:\*\*)?(\d{1,2}|[A-Za-z])(?:\*\*)?\s*\|(.+)$/

// Whether `key` is the one after `last` in a run: 2 after 1, b after a.
function follows(key: string, last: string): boolean {
  return /^\d/.test(last) ? key === String(Number(last) + 1) : key === String.fromCharCode(last.charCodeAt(0) + 1)
}

// The last run of numbered or lettered lines in the answer (a list, or the
// rows of a table). A run starts at 1 or a, goes on in order, and has two
// lines at least, so prose that only looks lettered ("e.g. …", "C:\…",
// "A: …") starts none and joins none. Lines inside a code block are code.
export function optionsOf(answer: string): Option[] {
  let run: Option[] = []
  let last: Option[] = []
  let inCode = false
  for (const raw of normalize(answer).split('\n')) {
    if (/^\s*(```|~~~)/.test(raw)) {
      inCode = !inCode
      continue
    }
    if (inCode) continue
    const found = OPTION_LINE.exec(raw) ?? OPTION_ROW.exec(raw)
    if (!found) continue
    const key = /^\d/.test(found[1]!) ? String(Number(found[1])) : found[1]!.toLowerCase()
    const text = cleanOption(found[2]!)
    if (text === '') continue
    if (key === '1' || key === 'a') run = [{ key, text }]
    else if (run.length > 0 && run.length < MAX_OPTIONS && follows(key, run[run.length - 1]!.key)) run.push({ key, text })
    else continue
    if (run.length > 1) last = run
  }
  return last
}

// Whether the answer ends by offering choices or asking something.
export function asksOf(answer: string, options: readonly Option[]): boolean {
  if (options.length > 0) return true
  const end = tail(answer, ASK_TAIL_CHARS)
  return /[?？]/.test(end) || /(ますか|でしょうか|しましょうか|いかがですか|ませんか)/.test(end)
}

const KEY = /\b(\d{1,2}|[A-Za-z])\b/g
const FILLER =
  /選択肢|オプション|option|and|please|お願い|おねがい|いたします|致します|します|ください|下さい|進めて|すすめて|して|やって|実行|でいい|いい|です|案|番|目|で|を|に|は|と|も|の|よ|ね|[\s、,。.．!！&+・/／~〜]/gi

// The offered options a reply picks ("2", "2で", "1と3でお願いします"), or
// null when it is anything else or names a key that was not offered.
export function picked(text: string, options: readonly Option[]): Option[] | null {
  if (options.length === 0) return null
  const line = normalize(text).trim()
  const keys = [...line.matchAll(KEY)].map(found => found[1]!.toLowerCase())
  if (keys.length === 0) return null
  if (line.replace(KEY, '').replace(FILLER, '') !== '') return null
  const chosen = keys.map(key => options.find(one => one.key === key))
  if (chosen.some(one => one === undefined)) return null
  return chosen.filter((one, i): one is Option => one !== undefined && chosen.indexOf(one) === i)
}

const AGREE =
  /^(?:ok|okay|おk|おけ|おっけー|オッケー|はい|うん|ええ|了解|りょうかい|承知|yes|yep|sure|please|go|ahead|lgtm|お願い|おねがい|よろしく|頼む|頼みます|どうぞ|ぜひ|それで|これで|そう|いい|良い|進めて|すすめて|やって|続けて|つづけて|続き|続行|して|します|いたします|致します|ください|下さい|です|じゃあ|では|で|よ|ね)+$/

// Whether the prompt only agrees or says go on ("OK", "はい、進めてください"),
// naming no work of its own. "いいえ", "やめて", "でも" do not.
export function isAgreement(text: string): boolean {
  return AGREE.test(normalize(text).toLowerCase().replace(/[\s、,。.．!！~〜…・]/g, ''))
}

export type Route = { why: 'auto' | 'choice' | 'reply'; selected: readonly Option[] }
export type Plan = { kind: 'keep' } | ({ kind: 'judge' } & Route)

// How to read this prompt: a pick of offered options, a short agreement to
// what the previous answer proposed or asked, a short agreement with nothing
// to read it against (kept unjudged), or a request.
export function plan(text: string, prev: Prev | null): Plan {
  const selected = picked(text, prev?.options ?? [])
  if (selected) return { kind: 'judge', why: 'choice', selected }
  if (text.length >= MIN_CHARS || !isAgreement(text)) return { kind: 'judge', why: 'auto', selected: [] }
  if (prev && asksOf(prev.answerTail, prev.options)) return { kind: 'judge', why: 'reply', selected: [] }
  return { kind: 'keep' }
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
// then this request, compacted and clipped to its head and tail, and the
// options it picked.
export function compose(request: string, prev: Prev | null, route: Route = { why: 'auto', selected: [] }): string {
  const lines = [RUBRIC]
  if (route.why === 'choice') lines.push(CHOICE_RULE)
  if (route.why === 'reply') lines.push(REPLY_RULE)
  if (prev) lines.push(`[prev_request] ${prev.request}`, `[prev_answer_tail] ${prev.answerTail}`)
  const text = compact(request)
  const clipped =
    text.length <= REQUEST_HEAD_CHARS + REQUEST_TAIL_CHARS
      ? text
      : `${text.slice(0, REQUEST_HEAD_CHARS)} … ${text.slice(-REQUEST_TAIL_CHARS)}`
  // A bare "OK" pulls the judgment to low whatever it agrees to, so it is
  // stated as the request for the proposed work.
  lines.push(
    route.why === 'reply'
      ? `[request] go ahead with what [prev_answer_tail] proposed (the reply was: ${clipped})`
      : `[request chars=${request.length}] ${clipped}`,
  )
  if (route.selected.length > 0) lines.push(`[selected] ${route.selected.map(one => `${one.key}: ${one.text}`).join(' | ')}`)
  return lines.join('\n')
}

// Why a turn runs at its level. Judged: `auto`, `choice` (picked offered
// options), `reply` (agreed to what the previous answer proposed). Carrying
// the previous level unjudged: `short` (an agreement with nothing to read it
// against), `notice` (noticeOf), `unsure` (no label in the answer), `error`
// (the call failed). `manual`: set by /effort, the session's effort as is.
// `level` null: the session's effort as is.
export type Why = 'auto' | 'choice' | 'reply' | 'short' | 'notice' | 'manual' | 'unsure' | 'error'
export type Decision = { level: Level | null; why: Why }

export function decide(answer: string | Error, prev: Level | null, why: Route['why'] = 'auto'): Decision {
  if (answer instanceof Error) return { level: prev, why: 'error' }
  const judged = levelOf(answer)
  return judged === undefined ? { level: prev, why: 'unsure' } : { level: judged, why }
}
