// Wire protocol between the server (apps/server) and the page (apps/web).
// Text messages are JSON with a `type` field. Screen frames are sent as binary
// WebSocket messages (raw JPEG bytes).

export type RoundPhase = 'voting' | 'running' | 'cooldown' | 'paused'

export interface Suggestion {
  id: string
  text: string // max 140 chars, already moderated
  votes: number
  createdAt: number
  mine?: boolean // set per client: this viewer suggested it
  voted?: boolean // set per client: this viewer voted for it
}

export interface RoundState {
  roundId: number
  phase: RoundPhase
  endsAt: number // epoch ms for the current phase (0 = waiting for suggestions)
  suggestions: Suggestion[] // voting phase only, sorted by votes
  instruction?: string // running and cooldown phases
  autoPicked?: boolean // nobody suggested anything, so the AI picked
}

/** One thing the agent did, shown to viewers as a live caption. */
export interface AgentStep {
  roundId: number
  step: number
  kind: 'action' | 'thought' | 'note'
  text: string // human readable, e.g. "typing “hello”"
  at: number
}

export type RoundOutcome = 'done' | 'timeout' | 'refused' | 'error' | 'skipped'

export interface RoundResult {
  roundId: number
  instruction: string
  summary: string
  outcome: RoundOutcome
  steps: number
  startedAt: number
  endedAt: number
  autoPicked?: boolean
}

// Page -> server
export type ClientMessage =
  | { type: 'suggest'; text: string }
  | { type: 'vote'; suggestionId: string }

// Server -> page
export type ServerMessage =
  | { type: 'hello'; clientId: string; history: RoundResult[]; steps: AgentStep[] }
  | { type: 'round'; state: RoundState }
  | { type: 'step'; step: AgentStep }
  | { type: 'result'; result: RoundResult }
  | { type: 'viewers'; count: number }
  | { type: 'rejected'; reason: string }
  | { type: 'ok'; what: 'suggested' | 'voted' }
