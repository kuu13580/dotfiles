export type Level = 'low' | 'medium' | 'high' | 'xhigh'

// One numbered or lettered choice the answer offered ("2. テストを追加する").
export type Option = { key: string; text: string }

// The previous main-thread turn, for judging the next: the level it ran at,
// short excerpts of its request and answer, the options it offered, and the
// items it labelled ("A-3", "Q46", "#1").
export type Prev = {
  level: Level | null
  request: string
  answerTail: string
  options: Option[]
  named?: Option[]
}

declare module 'claude-code' {
  interface PluginState {
    'effort-router': { prev: Prev | null }
  }
}
