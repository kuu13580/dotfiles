import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'

import { addRecent, linkify, parseHref, rankCandidates, topOf } from './register'

const FILES: Record<string, string> = {
  '/repo/src/app/api.ts': Array.from({ length: 100 }, (_, i) => `line ${i + 1}`).join('\n'),
  '/repo/src/lib/api.ts': 'short\n',
}

const engine = (on: On, env: Record<string, string> = {}, orca = { exitCode: 0, calls: [] as string[][] }) => {
  mock.env(on, env)
  on('fs.exists', (_$, e) => ({ value: e.path in FILES }))
  on('fs.read', (_$, e) => {
    const text = FILES[e.path]
    if (text === undefined) throw new Error('ENOENT')
    return { value: text }
  })
  on('session.cwd', () => ({ value: '/repo' }))
  on('process.run', (_$, e) => {
    const ok = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    if (e.argv[0] === 'orca') {
      orca.calls.push([...e.argv])
      return ok('', orca.exitCode)
    }
    const args = e.argv.slice(1).join(' ')
    if (args === 'rev-parse --show-toplevel') return ok('/repo\n')
    if (args.startsWith('ls-files')) {
      const want = e.argv[e.argv.indexOf('--') + 1]!
      const files = ['src/app/api.ts', 'src/lib/api.ts', 'README.md'].filter(f => f === want || f.endsWith(`/${want}`))
      return ok(files.map(f => `${f}\0`).join(''))
    }
    return ok('', 1)
  })
  on('ui.open', () => ({ value: { isPlaced: true as const } }))
  on('turn.complete', () => ({ text: '' }))
  on('ui.render', ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box />
  })
  return orca
}

const mountPane = ($: Engine, surface: 'terminal' | 'desktop' = 'terminal') =>
  $.ui.mount({
    plugin: 'code-peek',
    surface,
    component: 'Pane',
    requestId: 'code-peek',
    viewport: { columns: 100, rows: 40 },
    props: { title: 'code-peek', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
  })

const mountMessage = ($: Engine, text: string, isFullscreen = true) =>
  $.ui.mount({
    plugin: 'code-peek',
    surface: 'terminal',
    component: 'AssistantMessage',
    viewport: { columns: 120, rows: 40, isFullscreen },
    props: { text, isFirstOfReply: true },
  })

const answer = ($: Engine, text: string) =>
  $.turn.complete({ answer: text, durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })

describe('linkify', () => {
  test('links bare and backticked refs', () => {
    const r = linkify('see src/a.ts:12 and `b.tsx:3-5`')
    expect(r.text).toBe('see [src/a.ts:12](file:src/a.ts#L12) and [`b.tsx:3-5`](file:b.tsx#L3-L5)')
    expect(r.hrefs).toEqual(['file:src/a.ts#L12', 'file:b.tsx#L3-L5'])
    expect(r.refs).toEqual([{ path: 'src/a.ts', line: 12 }, { path: 'b.tsx', line: 3, endLine: 5 }])
  })
  test('links GitHub-style refs', () => {
    const r = linkify('see src/a.ts#L12 and `b.tsx#L3-L5`')
    expect(r.text).toBe('see [src/a.ts#L12](file:src/a.ts#L12) and [`b.tsx#L3-L5`](file:b.tsx#L3-L5)')
    expect(r.hrefs).toEqual(['file:src/a.ts#L12', 'file:b.tsx#L3-L5'])
  })
  test('links a path with a directory to the whole file, backticked or not', () => {
    const r = linkify('`src/a.ts` and src/b.ts、and src/hooks')
    expect(r.text).toBe('[`src/a.ts`](file:src/a.ts) and [src/b.ts](file:src/b.ts)、and src/hooks')
    expect(parseHref('file:src/a.ts')).toEqual({ path: 'src/a.ts', line: 0 })
  })
  test('links a bare file name only when its extension is a listed one', () => {
    const r = linkify('tsconfig.jsonの設定と `package.json`. JSON.parse, `console.log`, e.g, v1.1.1, a.ts.bak')
    expect(r.hrefs).toEqual(['file:tsconfig.json', 'file:package.json'])
  })
  test('starts a ref only at a token boundary', () => {
    expect(linkify(`x${'a.'.repeat(5000)}q`).hrefs).toEqual([])
    expect(linkify('abc/src/a.ts').hrefs).toEqual(['file:abc/src/a.ts'])
  })
  test('leaves code fences, links, urls and mixed inline code alone', () => {
    const src = '```\nfoo.ts:1\n```\n[x.ts:2](https://e.com) https://h.com/a.ts:3 `run a.ts:4 now`'
    const r = linkify(src)
    expect(r.text).toBe(src)
    expect(r.hrefs).toEqual([])
  })
  test('expands ~/ to the home directory in the href only', () => {
    const r = linkify('see ~/notes/a.md:3', '/home/u')
    expect(r.hrefs).toEqual(['file:/home/u/notes/a.md#L3'])
    expect(r.refs).toEqual([{ path: '~/notes/a.md', line: 3 }])
    expect(linkify('see ~/a.md:3', '/Users/John Doe/').hrefs).toEqual(['file:/Users/John%20Doe/a.md#L3'])
    expect(parseHref('file:/Users/John%20Doe/a.md#L3')).toEqual({ path: '/Users/John Doe/a.md', line: 3 })
  })
  test('parseHref round-trips', () => {
    expect(parseHref('file:src/a.ts#L12')).toEqual({ path: 'src/a.ts', line: 12 })
    expect(parseHref('file:b.ts#L3-L5')).toEqual({ path: 'b.ts', line: 3, endLine: 5 })
    expect(parseHref('https://x')).toBe(undefined)
    expect(parseHref('file:///repo/src/a%20b.ts#L3')).toEqual({ path: '/repo/src/a b.ts', line: 3 })
  })
})

describe('rankCandidates', () => {
  test('prefers files long enough, then changed files', () => {
    const counts = new Map([['a/x.ts', 10], ['b/x.ts', 200], ['c/x.ts', 300]])
    expect(rankCandidates(['a/x.ts', 'b/x.ts', 'c/x.ts'], new Set(['c/x.ts']), counts, 50)).toEqual(['c/x.ts'])
    expect(rankCandidates(['a/x.ts', 'b/x.ts', 'c/x.ts'], new Set(), counts, 50)).toEqual(['b/x.ts', 'c/x.ts'])
  })
})

describe('addRecent', () => {
  test('keeps the newest reply first, drops repeats and old replies', () => {
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((p, i) => ({ path: `${p}.ts`, line: i + 1 }))
    let groups = addRecent(addRecent([], [a!, b!]), [a!])
    expect(groups).toEqual([[a], [b]])
    groups = addRecent(addRecent(groups, [c!]), [d!])
    expect(groups).toEqual([[d], [c], [a]])
  })
})

describe('topOf', () => {
  test('centres, then clamps to the file', () => {
    expect(topOf({ center: 50 }, 100, 29)).toBe(35)
    expect(topOf({ center: 3 }, 100, 29)).toBe(0)
    expect(topOf({ center: 99 }, 100, 29)).toBe(71)
    expect(topOf({ top: 500 }, 100, 29)).toBe(71)
    expect(topOf({ top: 0 }, 10, 29)).toBe(0)
  })
})

describe('pane', () => {
  test('blank lines stay as rows so code lines up with the numbers', async ($, on) => {
    engine(on)
    FILES['/repo/blank.ts'] = '\n\nconst a = 1\n  \n\n'
    const pane = await mountPane($)
    const msg = await mountMessage($, 'see /repo/blank.ts:3')
    await msg.press({ key: 'code-peek-refs', link: { href: 'file:/repo/blank.ts#L3' } })
    const source = String((await pane.find({ type: 'Code' }))?.props.source)
    expect(source.split('\n').length).toBe(6)
    expect(source.startsWith(' \n')).toBe(true)
  })

  test('a click on a basename ref resolves it, shows the file centred on the line under a fixed header', async ($, on) => {
    engine(on)
    const msg = await mountMessage($, 'the retry lives at `api.ts:50`')
    const pane = await mountPane($)
    await msg.press({ key: 'code-peek-refs', link: { href: 'file:api.ts#L50' } })
    expect(await pane.find({ text: /^ src\/app\/api\.ts:50  \(36-64 \/ 100\)/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /^   36\n   37\n/ })).toBeDefined()
    expect((await pane.find({ type: 'Text', text: /^▌  50$/ }))?.props.color).toBe('yellow')
    expect((await pane.find({ type: 'Code' }))?.props.startLine).toBe(undefined)
  })

  test('mermaid in a message it draws goes through md-view when md-view is loaded', async ($, on) => {
    engine(on)
    const seen: { text: string; columns: number }[] = []
    on('engine.create', async (_, e, next) => ({
      ...(await next(e)),
      mdView: { drawFences: async (x: { text: string; columns: number }) => (seen.push(x), x.text.replace('```mermaid\nA-->B\n```', '```text\n[A]->[B]\n```')) },
    }))
    const msg = await mountMessage($, 'at `api.ts:50`\n\n```mermaid\nA-->B\n```\n')
    expect((await msg.find({ key: 'code-peek-refs' }))?.props.text).toBe('at [`api.ts:50`](file:api.ts#L50)\n\n```text\n[A]->[B]\n```\n')
    expect(seen.map(x => x.columns)).toEqual([120])
  })

  test('refs inside a ~~~ mermaid fence are left for md-view to draw, not linked', async ($, on) => {
    engine(on)
    const seen: string[] = []
    on('engine.create', async (_, e, next) => ({
      ...(await next(e)),
      mdView: { drawFences: async (x: { text: string; columns: number }) => (seen.push(x.text), x.text.replace(/~~~mermaid[\s\S]*?~~~/, '```text\n[api.ts:12]\n```')) },
    }))
    const msg = await mountMessage($, 'at `api.ts:50`\n\n~~~mermaid\nA[api.ts:12]-->B\n~~~\n')
    expect(seen).toEqual(['at `api.ts:50`\n\n~~~mermaid\nA[api.ts:12]-->B\n~~~\n'])
    expect((await msg.find({ key: 'code-peek-refs' }))?.props.text).toBe('at [`api.ts:50`](file:api.ts#L50)\n\n```text\n[api.ts:12]\n```\n')
  })

  test('without md-view, mermaid stays as written and the refs still link', async ($, on) => {
    engine(on)
    const msg = await mountMessage($, 'at `api.ts:50`\n\n```mermaid\nA-->B\n```\n')
    expect((await msg.find({ key: 'code-peek-refs' }))?.props.text).toBe('at [`api.ts:50`](file:api.ts#L50)\n\n```mermaid\nA-->B\n```\n')
  })

  test('outside the fullscreen terminal the message is left to the engine', async ($, on) => {
    engine(on)
    const msg = await mountMessage($, 'at `api.ts:50`', false)
    expect(await msg.find({ key: 'code-peek-refs' })).toBe(undefined)
  })

  test('the list view offers refs from the latest reply and returns to it from the code', async ($, on) => {
    engine(on)
    await answer($, 'see `api.ts:50`')
    const pane = await mountPane($, 'desktop')
    await pane.press({ key: 'ref-0-0' })
    expect(await pane.find({ text: /^ src\/app\/api\.ts:50/ })).toBeDefined()
    await pane.press({ key: 'back' })
    expect(await pane.find({ key: 'ref-0-0' })).toBeDefined()
  })

  test('an absolute path is shown relative to the repository', async ($, on) => {
    engine(on)
    await answer($, 'see /repo/src/app/api.ts:50')
    const pane = await mountPane($)
    await pane.press({ key: 'ref-0-0' })
    expect(await pane.find({ text: /^ src\/app\/api\.ts:50  / })).toBeDefined()
  })

  test('a path without a line opens the file from the top with nothing marked', async ($, on) => {
    engine(on)
    await answer($, 'changed `src/app/api.ts`')
    const pane = await mountPane($)
    await pane.press({ key: 'ref-0-0' })
    expect(await pane.find({ text: /^ src\/app\/api\.ts  \(1-29 \/ 100\)/ })).toBeDefined()
    expect(await pane.find({ type: 'Text', text: /▌/ })).toBe(undefined)
  })
})

describe('orca', () => {
  const ORCA = { TERM_PROGRAM: 'Orca', HOME: '/home/u' }

  test('a click opens the resolved file in the Orca editor instead of the pane', async ($, on) => {
    const orca = engine(on, ORCA)
    const pane = await mountPane($)
    const msg = await mountMessage($, 'the retry lives at `api.ts:50`')
    await msg.press({ key: 'code-peek-refs', link: { href: 'file:api.ts#L50' } })
    expect(orca.calls).toEqual([['orca', 'file', 'open', '/repo/src/app/api.ts', '--line', '50', '--focus']])
    expect(await pane.find({ type: 'Code' })).toBe(undefined)
  })

  test('a ref from the list opens in Orca too, without --line when it has no line', async ($, on) => {
    const orca = engine(on, ORCA)
    await answer($, 'changed `src/app/api.ts`')
    const pane = await mountPane($)
    await pane.press({ key: 'ref-0-0' })
    expect(orca.calls).toEqual([['orca', 'file', 'open', '/repo/src/app/api.ts', '--focus']])
  })

  test('falls back to the pane when Orca cannot open the file', async ($, on) => {
    const orca = engine(on, ORCA, { exitCode: 1, calls: [] })
    const pane = await mountPane($)
    const msg = await mountMessage($, 'at `api.ts:50`')
    await msg.press({ key: 'code-peek-refs', link: { href: 'file:api.ts#L50' } })
    expect(orca.calls.length).toBe(1)
    expect(await pane.find({ text: /^ src\/app\/api\.ts:50/ })).toBeDefined()
  })

  test('several candidates are listed in the pane, and the picked one opens in Orca', async ($, on) => {
    const orca = engine(on, ORCA)
    FILES['/repo/src/lib/api.ts'] = Array.from({ length: 100 }, () => 'x').join('\n')
    try {
      const pane = await mountPane($)
      const msg = await mountMessage($, 'at `api.ts:50`')
      await msg.press({ key: 'code-peek-refs', link: { href: 'file:api.ts#L50' } })
      expect(orca.calls).toEqual([])
      await pane.press({ key: 'pick-1' })
      expect(orca.calls).toEqual([['orca', 'file', 'open', '/repo/src/lib/api.ts', '--line', '50', '--focus']])
    } finally {
      FILES['/repo/src/lib/api.ts'] = 'short\n'
    }
  })

  test('a line past the end is left to the pane, which says so', async ($, on) => {
    const orca = engine(on, ORCA)
    const pane = await mountPane($)
    const msg = await mountMessage($, 'at `src/app/api.ts:500`')
    await msg.press({ key: 'code-peek-refs', link: { href: 'file:src/app/api.ts#L500' } })
    expect(orca.calls).toEqual([])
    expect(await pane.find({ text: /100 行しかありません/ })).toBeDefined()
  })

  test('outside Orca the pane is used and orca is never called', async ($, on) => {
    const orca = engine(on, { HOME: '/home/u' })
    const pane = await mountPane($)
    const msg = await mountMessage($, 'at `api.ts:50`')
    await msg.press({ key: 'code-peek-refs', link: { href: 'file:api.ts#L50' } })
    expect(orca.calls).toEqual([])
    expect(await pane.find({ text: /^ src\/app\/api\.ts:50/ })).toBeDefined()
  })

  test('a ~/ ref from the list is found under the home directory', async ($, on) => {
    engine(on, { HOME: '/repo' })
    await answer($, 'see ~/src/app/api.ts:50')
    const pane = await mountPane($)
    await pane.press({ key: 'ref-0-0' })
    expect(await pane.find({ text: /^ src\/app\/api\.ts:50/ })).toBeDefined()
  })
})
