export type Level = 'low' | 'medium' | 'high' | 'xhigh'

// One numbered or lettered choice the answer offered ("2. テストを追加する").
export type Option = { key: string; text: string }

// The previous main-thread turn, for judging the next: the level it ran at,
// short excerpts of its request and answer, and the options it offered.
export type Prev = {
  level: Level | null
  request: string
  answerTail: string
  options: Option[]
}

declare module 'claude-code' {
  interface PluginState {
    'effort-router': { prev: Prev | null }
  }
}
