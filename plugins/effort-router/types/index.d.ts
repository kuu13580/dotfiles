export type Level = 'low' | 'medium' | 'high' | 'xhigh'

// The previous main-thread turn, for judging the next: the level it ran at
// and short excerpts of its request and answer.
export type Prev = {
  level: Level | null
  request: string
  answerTail: string
}

declare module 'claude-code' {
  interface PluginState {
    'effort-router': { prev: Prev | null }
  }
}
