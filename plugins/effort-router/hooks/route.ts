// Based on nextscape/ns-mods effort-router 0.12.1 (MIT, Copyright (c) 2026 Nextscape Inc.). See ../LICENSE.
import type { Level, Option, Prev } from '../types'
import { RUBRIC } from './rubric'

// Pure routing logic: how the classifier's input is put together from the
// rules in rubric.ts, and how its answer becomes the turn's effort. No `$`
// here, so tests share it as is.

export const LEVELS: readonly Level[] = ['low', 'medium', 'high', 'xhigh']

// The turn waits for the judgment; past this the previous level stands.
export const JUDGE_TIMEOUT_MS = 4_000

const MAX_OPTIONS = 10
const OPTION_CHARS = 150
const MAX_NAMED = 30
// The lines after an item's own that are read with it.
const NAMED_MORE_LINES = 3

const PREV_REQUEST_CHARS = 100
const ANSWER_TAIL_CHARS = 300
const REQUEST_HEAD_CHARS = 600
const REQUEST_TAIL_CHARS = 200

// The first word of a reply, whatever case, marks or punctuation wrap it
// ("High.", "**xhigh**").
const firstWord = (label: string | undefined) => label?.toLowerCase().match(/^[^a-z]*([a-z]+)/)?.[1]

// The level a reply names.
export function levelOf(label: string | undefined): Level | undefined {
  const head = firstWord(label)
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

// What ends each argument the launch check reads from /proc, so a prompt's
// own lines stay in one argument.
const ARG_END = '\x1f'

// Prints the claude process's arguments: each ended by ARG_END (\037) from
// /proc, joined by spaces from ps.
export const LAUNCH_SCRIPT =
  'pid=${1:-$PPID}; if [ -r /proc/$pid/cmdline ]; then tr "\\0" "\\037" < /proc/$pid/cmdline; else ps -o args= -p $pid; fi'

// `cmdline`: the claude process's arguments, each ended by \x1f (/proc), or
// joined by spaces (ps), where a prompt mentioning a flag reads as the flag too.
function argsOf(cmdline: string | undefined): string[] {
  const text = (cmdline ?? '').trim()
  return text.includes(ARG_END) ? text.split(ARG_END) : text.split(/\s+/)
}

const flagged = (args: string[], ...names: string[]) => args.some(arg => names.some(name => arg === name || arg.startsWith(`${name}=`)))

// Whether the launch goes back to a saved session (`--resume`, `--continue`).
export function isResumed(cmdline: string | undefined): boolean {
  return flagged(argsOf(cmdline), '--resume', '-r', '--continue', '-c')
}

// The VS Code extension runs a person's session the way the SDK does, not
// interactive to the engine. It launches with CLAUDE_CODE_ENTRYPOINT set and
// CLAUDECODE and CLAUDE_CODE_CHILD_SESSION removed; a `claude -p` or SDK run
// started from within a session inherits the entrypoint, but with either.
const VSCODE_ENTRYPOINT = 'claude-vscode'

type LaunchFacts = {
  isInteractive: boolean
  entrypoint?: string
  claudeCode?: string
  childSession?: string
  envEffort?: string
  cmdline?: string
  recorded?: string | null
}

// Why the session's effort is left as launched, or null to route it. A `--bg`
// session's process does not carry its launch's arguments, so it is routed
// even when launched with `--effort`. `recorded`: what the session's first
// launch was left as (null: routed), undefined when nothing is recorded; a
// session routed at its first launch stays routed when resumed with `--effort`.
export function skipReason(launch: LaunchFacts): string | null {
  const inVSCode = launch.entrypoint === VSCODE_ENTRYPOINT && !launch.claudeCode && !launch.childSession
  if (!launch.isInteractive && !inVSCode) return 'claude -p'
  if (launch.envEffort) return 'CLAUDE_CODE_EFFORT_LEVEL'
  if (!flagged(argsOf(launch.cmdline), '--effort')) return null
  return launch.recorded === null ? null : '--effort'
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

// CRLF reads as LF; full-width digits, letters, # and - as ASCII; a circled
// number as "1.".
function normalize(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[０-９Ａ-Ｚａ-ｚ＃－]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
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

const LABEL = String.raw`(?:[A-Z]-?\d{1,3}|#\d{1,4})(?![A-Za-z0-9]|-\d)`
const LABEL_LINE = new RegExp(String.raw`^\s*(#{1,6}\s)?[^\p{L}\p{N}#]*(?:\d{1,2}[.)]\s+[^\p{L}\p{N}#]*|\[x\]\s*[^\p{L}\p{N}#]*)?(${LABEL})(.*)$`, 'u')
const LABELS = new RegExp(String.raw`(?<![A-Za-z0-9#-])${LABEL}`, 'g')

// The items the answer labels at the start of a line ("- **A-3** …",
// "| Q46 | …", "### #1 …"), each with the lines after it. An item ends at the
// next one, a heading or a rule, and at a blank line unless a heading labels it.
export function namedOf(answer: string): Option[] {
  const items: { key: string; lines: string[]; isHeading: boolean }[] = []
  let open = false
  let inCode = false
  for (const raw of normalize(answer).split('\n')) {
    if (/^\s*(```|~~~)/.test(raw)) {
      inCode = !inCode
      continue
    }
    if (inCode) continue
    const found = LABEL_LINE.exec(raw)
    if (found) {
      items.push({ key: found[2]!, lines: [found[3]!], isHeading: found[1] !== undefined })
      open = true
      continue
    }
    const item = items[items.length - 1]
    if (!open || item === undefined) continue
    const isBlank = raw.trim() === ''
    if (/^\s*(?:#{1,6}\s|(?:-{3,}|\*{3,}|_{3,})\s*$)/.test(raw) || (isBlank && !item.isHeading)) open = false
    else if (!isBlank && item.lines.length <= NAMED_MORE_LINES) item.lines.push(raw)
  }
  return mergeNamed(
    [],
    items.map(({ key, lines }) => ({
      key,
      text: cleanOption(lines.join(' ').replace(/^\]\([^)]*\)/, '').replace(/^[\s*`|:：.．、,)）\]】-]+/, '')),
    })),
  )
}

// One entry a label, the longest text: a mention ("A-3 だけ…", a summary
// table's row) is shorter than the item itself.
export function mergeNamed(before: readonly Option[], after: readonly Option[]): Option[] {
  const named = new Map<string, string>()
  for (const { key, text } of [...before, ...after]) {
    if (text.length > (named.get(key)?.length ?? 0)) named.set(key, text)
  }
  return [...named].slice(-MAX_NAMED).map(([key, text]) => ({ key, text }))
}

// The labelled items the request names.
function pickedOf(request: string, named: readonly Option[]): Option[] {
  const keys = new Set(normalize(request).match(LABELS) ?? [])
  return named.filter(one => keys.has(one.key)).slice(0, MAX_OPTIONS)
}

// Code and stack traces become markers: the signal stays, the tokens go.
export function compact(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/^[ \t]*(`{3,}|~{3,})[ \t]*([^\n]*)\n([\s\S]*?)^[ \t]*\1[ \t]*$/gm, (_, _fence: string, info: string, body: string) => {
      const lang = info.split(/\s/)[0] ?? ''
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

// What the classifier reads: the rubric, short excerpts of the previous turn
// with the items this request names in it and the options it offered, then this
// request, compacted and clipped to its head and tail.
export function compose(request: string, prev: Prev | null): string {
  const lines = [RUBRIC]
  const text = compact(request)
  if (prev) {
    lines.push(`[prev_request] ${prev.request}`, `[prev_answer_tail] ${prev.answerTail}`)
    const options = [...pickedOf(text, prev.named ?? []), ...prev.options]
    if (options.length > 0) lines.push(`[prev_options] ${options.map(one => `${one.key}: ${one.text}`).join(' | ')}`)
  }
  const clipped =
    text.length <= REQUEST_HEAD_CHARS + REQUEST_TAIL_CHARS
      ? text
      : `${text.slice(0, REQUEST_HEAD_CHARS)} … ${text.slice(-REQUEST_TAIL_CHARS)}`
  lines.push(`[request] ${clipped}`)
  return lines.join('\n')
}

// Why a turn runs at its level. `auto`: judged. `unknown`: the work could not
// be told, so the setting's level. Carrying the previous level unjudged:
// `notice` (noticeOf), `unsure` (no label in the answer), `error` (the call
// failed). `manual`: set by /effort, the session's effort as is. `level`
// null: the session's effort as is.
export type Why = 'auto' | 'unknown' | 'notice' | 'manual' | 'unsure' | 'error'
export type Decision = { level: Level | null; why: Why }

// `unknownLevel`: the setting's level for work that cannot be told, null for
// the session's effort.
export function decide(answer: string | Error, prev: Level | null, unknownLevel: Level | null = null): Decision {
  if (answer instanceof Error) return { level: prev, why: 'error' }
  if (firstWord(answer) === 'unknown') return { level: unknownLevel, why: 'unknown' }
  const judged = levelOf(answer)
  return judged === undefined ? { level: prev, why: 'unsure' } : { level: judged, why: 'auto' }
}
