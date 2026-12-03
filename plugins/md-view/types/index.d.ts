// `fence` is a mermaid segment's whole fence as written, shown when it cannot be drawn.
export type MdSegment = { kind: 'md' | 'pre' | 'mermaid'; text: string; fence?: string }

// `leaf` renders the whole file with `leaf --inline` instead of the built-in Markdown.
export type MdMode = 'builtin' | 'leaf'

export type MdView = {
  path?: string
  mode: MdMode
  follow: boolean
  segments: MdSegment[]
  note?: string
}

// For a plugin that draws a reply itself, where md-view's CodeBlock hook is not reached.
export type MdViewNoun = {
  /** `text` with each closed top-level mermaid fence replaced by a text fence of its ASCII diagram. */
  drawFences(e: { text: string; columns: number }): Promise<string>
}

declare module 'claude-code' {
  interface EngineInterface {
    mdView: MdViewNoun
  }
  interface PluginState {
    'md-view': { view: Shaped<MdView> }
  }
}
