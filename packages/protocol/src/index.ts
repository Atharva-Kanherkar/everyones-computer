// Wire protocol shared by apps/web, apps/realtime and services/agent.
// Every message is JSON with a `type` field.

export type RoundPhase = 'voting' | 'running' | 'cooldown'

export interface Suggestion {
  id: string
  text: string // max 140 chars, already moderated
  votes: number
  createdAt: number
}

export interface RoundState {
  roundId: number
  phase: RoundPhase
  endsAt: number // epoch ms for the current phase
  suggestions: Suggestion[] // top N by votes, voting phase only
  winner?: Suggestion // set once voting closes
}

/** One step the agent took, streamed to viewers as a live caption. */
export interface AgentStep {
  roundId: number
  step: number
  thought: string // short, shown under the video
  action:
    | { kind: 'click'; x: number; y: number; button?: 'left' | 'right' }
    | { kind: 'double_click'; x: number; y: number }
    | { kind: 'type'; text: string }
    | { kind: 'key'; combo: string }
    | { kind: 'scroll'; x: number; y: number; dy: number }
    | { kind: 'wait'; ms: number }
    | { kind: 'done'; summary: string }
  blocked?: string // reason, if the action guard refused it
}

export interface RoundResult {
  roundId: number
  instruction: string
  summary: string
  clipUrl?: string // permalink video for /r/:roundId
  steps: number
  outcome: 'done' | 'timeout' | 'blocked' | 'reset'
}

// Client -> realtime server
export type ClientMessage =
  | { type: 'suggest'; text: string }
  | { type: 'vote'; suggestionId: string }

// Realtime server -> client
export type ServerMessage =
  | { type: 'round'; state: RoundState }
  | { type: 'step'; step: AgentStep }
  | { type: 'result'; result: RoundResult }
  | { type: 'viewers'; count: number }
  | { type: 'rejected'; reason: string } // moderation or rate limit
