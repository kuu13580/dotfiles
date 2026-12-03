import { expect, test } from 'claude-code/testing'

import { drawFences, split } from './register'

const PANE = {
  plugin: 'md-view',
  component: 'Pane',
  requestId: 'md-view',
  props: {
    title: 'Markdown',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

const DOC = '# 見出し\n\n本文\n\n```mermaid\ngraph TD\n  A-->B\n```\n\n後ろ\n'
const ASCII = '┌───┐\n│ A │\n└───┘'

type LeafResult = { exitCode: number; stdout: string }
type Overrides = { now?: () => number; leafInline?: () => LeafResult | Promise<LeafResult>; stdin?: string[] }

function engine(on: any, tools: { leaf: boolean }, over: Overrides = {}) {
  on('command.register', () => ({ value: { command: 'md' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: '/work' }))
  on('clock.now', () => ({ value: over.now?.() ?? 100000 }))
  on('fs.read', () => ({ value: DOC }))
  on('fs.stat', () => ({ value: { kind: 'file', size: DOC.length, mtimeMs: 1, isSymbolicLink: false } }))
  on('process.run', async (_: unknown, e: any) => {
    if (e.argv[0] !== 'leaf' || !tools.leaf) throw new Error(`spawn ${e.argv[0]} ENOENT`)
    const out = e.argv.includes('--version') ? '1.0.0' : ASCII
    if (e.argv[1] === '--inline') over.stdin?.push(e.init?.stdin)
    const r = e.argv[1] === '--inline' && over.leafInline ? await over.leafInline() : { exitCode: 0, stdout: out }
    return { value: { ...r, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('ui.render', ($: any, e: any) => {
    const { Markdown } = $.ui.resolve(e)
    if (e.component === 'CodeBlock') return <Markdown text={'```' + e.props.language + '\n' + e.props.source + '```'} />
    return <Markdown text={e.props.text} />
  })
}

const RUN = { command: 'md', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 120 } } as const

test('ペイン: 端末は leaf の ASCII、デスクトップは mermaid をそのまま渡す', async ($, on) => {
  engine(on, { leaf: true })
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  const r = await $.command.run({ ...RUN, args: 'notes/a.md' })
  expect(r.text).toBe('Markdown ペインで表示: /work/notes/a.md')

  const term = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await term.find({ type: 'Text', text: /│ A │/ })).toBeDefined()
  expect(await term.find({ type: 'Markdown', text: /# 見出し/ })).toBeDefined()
  await term.unmount()

  const desk = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await desk.find({ type: 'Markdown', text: /```mermaid\ngraph TD/ })).toBeDefined()
  expect(await desk.find({ type: 'Text', text: /│ A │/ })).toBeUndefined()
  await desk.unmount()
})

test('ペイン: leaf がなければ mermaid はソースのまま', async ($, on) => {
  engine(on, { leaf: false })
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  await $.command.run({ ...RUN, args: '/work/a.md' })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Markdown', text: /```mermaid\ngraph TD/ })).toBeDefined()
    await ui.unmount()
  }
})

const SOURCE = 'graph TD\n  A-->B'
const FENCE = {
  plugin: 'md-view',
  component: 'CodeBlock',
  requestId: 'c1',
  props: { language: 'mermaid', source: SOURCE, isClosed: true },
} as const
const drawn = async (ui: any) => (await ui.find({ type: 'Text', text: /│ A │/ })) !== undefined
const source = async (ui: any) => (await ui.find({ type: 'Markdown' }))?.text

test('返答: 閉じた mermaid フェンスを ASCII の図にし、leaf には閉じたフェンスとして渡す', async ($, on) => {
  const stdin: string[] = []
  engine(on, { leaf: true }, { stdin })
  const term = await $.ui.mount({ ...FENCE, surface: 'terminal' })
  expect(await drawn(term)).toBe(true)
  expect(await term.find({ type: 'Markdown' })).toBeUndefined()
  await term.unmount()
  expect(stdin).toEqual(['```mermaid\ngraph TD\n  A-->B\n```\n'])
})

test('返答: 開いている途中のフェンスは触らない', async ($, on) => {
  engine(on, { leaf: true })
  const term = await $.ui.mount({ ...FENCE, surface: 'terminal', props: { ...FENCE.props, source: '', isClosed: false } })
  expect(await drawn(term)).toBe(false)
  await term.unmount()
})

test('返答: leaf が一度失敗しても 30 秒後の描画で作り直す', async ($, on) => {
  let now = 100000
  let fail = true
  engine(on, { leaf: true }, { now: () => now, leafInline: () => (fail ? { exitCode: 1, stdout: '' } : { exitCode: 0, stdout: ASCII }) })
  const draw = async () => {
    const term = await $.ui.mount({ ...FENCE, surface: 'terminal' })
    const r = { drawn: await drawn(term), source: await source(term) }
    await term.unmount()
    return r
  }
  expect(await draw()).toEqual({ drawn: false, source: '```mermaid\n' + SOURCE + '```' })
  fail = false
  expect((await draw()).drawn).toBe(false)
  now += 31000
  expect((await draw()).drawn).toBe(true)
})

test('返答: 同じ図の描画が重なっても leaf は 1 回だけ実行する', async ($, on) => {
  let runs = 0
  let release = () => {}
  const held = new Promise<void>(r => (release = r))
  engine(on, { leaf: true }, { leafInline: () => (runs++, held.then(() => ({ exitCode: 0, stdout: ASCII }))) })
  const pending = Promise.all(['a', 'b', 'c'].map(requestId => $.ui.mount({ ...FENCE, requestId, surface: 'terminal' })))
  // 型定義に DOM がないため globalThis から呼ぶ
  const tick = (ms: number) => new Promise(r => (globalThis as any).setTimeout(r, ms))
  for (let i = 0; i < 50 && runs === 0; i++) await tick(10)
  await tick(50)
  expect(runs).toBe(1)
  release()
  const mounts = await pending
  for (const m of mounts) {
    expect(await drawn(m)).toBe(true)
    await m.unmount()
  }
  expect(runs).toBe(1)
})

test('返答: leaf がなければソースのままにし、同時に描く図が複数あっても入れ方の toast は一度だけ', async ($, on) => {
  engine(on, { leaf: false })
  const toasts: string[] = []
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  const terms = await Promise.all(['c1', 'c2'].map(requestId => $.ui.mount({ ...FENCE, requestId, surface: 'terminal' })))
  for (const term of terms) {
    expect(await source(term)).toBe('```mermaid\n' + SOURCE + '```')
    await term.unmount()
  }
  expect(toasts).toHaveLength(1)
  expect(toasts[0]).toMatch(/@rivolink\/leaf/)
})

// drawFences が使う $ の一部だけを持つ偽物 (テストの $ には clock が無いため)
const fake = (ok: boolean, stdin: string[] = []) =>
  ({
    clock: { now: async () => 100000 },
    ui: { toast: async () => undefined },
    process: {
      run: async (argv: string[], init?: { stdin?: string }) => {
        if (argv.includes('--version')) return { exitCode: 0, stdout: '1.0.0', stderr: '' }
        stdin.push(init?.stdin ?? '')
        return ok ? { exitCode: 0, stdout: ASCII, stderr: '' } : { exitCode: 1, stdout: '', stderr: 'parse error' }
      },
    },
  }) as any

test('drawFences: 閉じた mermaid だけ text フェンスの図にする', async () => {
  const stdin: string[] = []
  const text = '前\n\n```mermaid\ngraph TD\n  A-->B\n```\n\n後ろ\n```mermaid\n開いたまま\n'
  expect(await drawFences(fake(true, stdin), text, 60)).toBe('前\n\n```text\n' + ASCII + '\n```\n\n後ろ\n```mermaid\n開いたまま\n')
  expect(stdin).toEqual(['```mermaid\ngraph TD\n  A-->B\n```\n'])
})

test('drawFences: leaf が図にできなければ書かれたフェンスのまま返す (大文字の Mermaid・4 つの ` も)', async () => {
  const text = '```mermaid\nA-->B\n```\n\n````Mermaid\nC-->D\n```\nE\n````\n'
  expect(await drawFences(fake(false), text, 60)).toBe(text)
})

test('split: 他のコードフェンスの中の mermaid は図にしない', () => {
  const nested = '例:\n\n````markdown\n```mermaid\ngraph TD\n```\n````\n'
  expect(split(nested).some(s => s.kind === 'mermaid')).toBe(false)
  expect(split('```ts\nx\n```\n~~~mermaid\nA-->B\n~~~\n後ろ')).toEqual([
    { kind: 'md', text: '```ts\nx\n```\n' },
    { kind: 'mermaid', text: 'A-->B\n', fence: '~~~mermaid\nA-->B\n~~~' },
    { kind: 'md', text: '\n後ろ' },
  ])
  expect(split('```mermaid\ngraph TD\n').some(s => s.kind === 'mermaid')).toBe(false)
})

test('追従: pane が開いている時だけ Write した .md を読み込む', async ($, on) => {
  engine(on, { leaf: true })
  let open = false
  on('ui.panes', () => ({
    value: open ? [{ id: 'md-view', title: 'Markdown', isShown: true, isFocused: false, isPlaced: true }] : [],
  }))
  on('tool.call', () => ({ result: {} as any }))
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  // 引数を直接書くと tool のユニオン型の展開が深すぎて tsc が止まるため any で呼ぶ
  const write = (file_path: string) => ($.tool.call as any)({ tool: 'Write', file_path, content: DOC })

  await write('/work/closed.md')
  const before = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await before.find({ type: 'Text', text: /未選択/ })).toBeDefined()
  await before.unmount()

  open = true
  await write('/work/open.md')
  const after = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await after.find({ type: 'Text', text: '/work/open.md' })).toBeDefined()
  await after.unmount()
})

const BASE = { id: 'intro', text: 'base', scope: 'shared' } as const
const hinted = async ($: any, surfaces: string[], traits: string[] = []) =>
  (await $.prompt.compose({ model: 'm', promptModel: 'm', tools: [], outputStyle: null, surfaces, traits })).sections.some((s: any) => s.id === 'md-view:mermaid')

test('システムプロンプト: 図になる surface がある時だけ mermaid の一節を足す', async ($, on) => {
  engine(on, { leaf: false })
  on('prompt.compose', () => ({ sections: [BASE] }))
  expect(await hinted($, ['desktop'])).toBe(true)
  expect(await hinted($, ['terminal'])).toBe(false)
  expect(await hinted($, ['mobile'])).toBe(false)
  expect(await hinted($, ['vscode'])).toBe(false)
  expect(await hinted($, [])).toBe(false)
  expect(await hinted($, ['desktop'], ['bare'])).toBe(false)
})

test('システムプロンプト: leaf があれば端末でも足す', async ($, on) => {
  engine(on, { leaf: true })
  on('prompt.compose', () => ({ sections: [BASE] }))
  expect(await hinted($, ['terminal'])).toBe(true)
})

test('引数なしで対象がなければ案内だけ返す', async ($, on) => {
  engine(on, { leaf: true })
  await $.session.start({ cwd: '/work', surface: 'terminal', isInteractive: true })
  const r = await $.command.run({ ...RUN, args: '' })
  expect(r.text).toMatch(/\/md <path>/)
})
