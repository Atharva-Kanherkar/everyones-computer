// The room: suggestions, votes, and the round loop.
//
// voting   -> people suggest and vote. The 60s timer starts at the first suggestion.
//             If nobody suggests anything while people are watching, the AI picks.
// running  -> the agent does the winning instruction live
// cooldown -> result card, then the next vote
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type {
  AgentStep,
  RoundPhase,
  RoundResult,
  RoundState,
  ServerMessage,
  Suggestion,
} from '../../../packages/protocol/src/index.ts'
import { runAgent } from './agent.ts'
import { config } from './config.ts'
import { moderate } from './moderation.ts'
import { sandbox } from './sandbox.ts'

export interface Viewer {
  clientId: string
  ip: string
  send: (msg: ServerMessage) => void
}

const SEEDS = [
  'Write a dramatic poem about the mouse cursor in the text editor',
  'Find the weirdest Wikipedia article you can and summarize it in a text file like a news anchor',
  'Draw a cat in GIMP. It does not have to be good',
  'Write a resignation letter to the mouse in LibreOffice Writer',
  'Search for the best pizza in Naples and write a review as if you ate it',
  'Open the terminal and make a tiny ASCII art banner that says HELLO INTERNET',
  'Find a cool space photo and open it full screen',
  'Make a to-do list for taking over the world, but every item is wholesome',
]

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

export class Room {
  private viewers = new Set<Viewer>()
  private phase: RoundPhase = 'voting'
  private roundId = 0
  private endsAt = 0
  private votingStartedAt = Date.now()
  private watchedSince = 0 // when the room last went from empty to watched
  private instruction: string | undefined
  private autoPicked = false
  private suggestions = new Map<string, Suggestion & { by: string }>()
  private votes = new Map<string, string>() // clientId -> suggestionId
  private ipVotes = new Map<string, number>()
  private suggestTimes = new Map<string, number[]>()
  private steps: AgentStep[] = []
  private history: RoundResult[] = []
  private paused = false
  private starting = false
  private skip: AbortController | undefined
  private broadcastTimer: NodeJS.Timeout | undefined
  private historyFile: string
  private spend = { day: '', usd: 0 }

  constructor() {
    this.historyFile = path.join(config.dataDir, 'rounds.json')
  }

  async start() {
    await mkdir(path.join(config.dataDir, 'rounds'), { recursive: true })
    try {
      this.history = JSON.parse(await readFile(this.historyFile, 'utf8'))
      this.roundId = this.history.reduce((m, r) => Math.max(m, r.roundId), 0)
    } catch {
      this.history = []
    }
    this.enterVoting()
    setInterval(() => this.tick(), 1000)
  }

  // --- viewers -------------------------------------------------------------

  join(v: Viewer) {
    if (this.viewers.size === 0) this.watchedSince = Date.now()
    this.viewers.add(v)
    v.send({ type: 'hello', clientId: v.clientId, history: this.recentHistory(), steps: this.steps })
    v.send({ type: 'round', state: this.stateFor(v) })
    this.broadcastViewers()
  }

  leave(v: Viewer) {
    this.viewers.delete(v)
    this.broadcastViewers()
  }

  get viewerCount() {
    return this.viewers.size
  }

  async suggest(v: Viewer, raw: string) {
    if (this.phase !== 'voting') return v.send({ type: 'rejected', reason: 'wait for the next vote' })
    if (this.suggestions.size >= config.maxSuggestionsPerRound) {
      return v.send({ type: 'rejected', reason: 'this round is full, vote for one instead' })
    }
    const now = Date.now()
    const times = (this.suggestTimes.get(v.clientId) ?? []).filter((t) => now - t < 60_000)
    if (times.length >= config.suggestionsPerMinute) {
      return v.send({ type: 'rejected', reason: 'slow down, max 3 suggestions a minute' })
    }
    times.push(now)
    this.suggestTimes.set(v.clientId, times)

    const verdict = await moderate(String(raw ?? ''))
    if (!verdict.ok) return v.send({ type: 'rejected', reason: verdict.reason })
    if (this.phase !== 'voting') return v.send({ type: 'rejected', reason: 'too late, the round started' })

    const dupe = [...this.suggestions.values()].find((s) => norm(s.text) === norm(verdict.text))
    if (dupe) {
      this.vote(v, dupe.id)
      return
    }
    const s = { id: randomUUID().slice(0, 8), text: verdict.text, votes: 0, createdAt: now, by: v.clientId }
    this.suggestions.set(s.id, s)
    if (!this.endsAt) this.endsAt = now + config.voteSeconds * 1000 // first suggestion starts the clock
    v.send({ type: 'ok', what: 'suggested' })
    this.vote(v, s.id, true)
  }

  vote(v: Viewer, suggestionId: string, quiet = false) {
    if (this.phase !== 'voting') return
    const target = this.suggestions.get(suggestionId)
    if (!target) return v.send({ type: 'rejected', reason: 'that suggestion is gone' })
    const prev = this.votes.get(v.clientId)
    if (prev === suggestionId) return
    if (prev) {
      const p = this.suggestions.get(prev)
      if (p) p.votes--
    } else {
      const n = this.ipVotes.get(v.ip) ?? 0
      if (n >= 5) return v.send({ type: 'rejected', reason: 'too many votes from your network' })
      this.ipVotes.set(v.ip, n + 1)
    }
    this.votes.set(v.clientId, suggestionId)
    target.votes++
    if (!quiet) v.send({ type: 'ok', what: 'voted' })
    this.scheduleBroadcast()
  }

  // --- admin ---------------------------------------------------------------

  setPaused(p: boolean) {
    this.paused = p
    if (p) this.skip?.abort('admin')
    if (!p && this.phase === 'paused') this.enterVoting()
    else if (p && this.phase !== 'running') this.setPhase('paused', 0)
  }

  skipRound() {
    this.skip?.abort('admin')
  }

  getRound(id: number) {
    return this.history.find((r) => r.roundId === id)
  }

  /** Latest rounds for the page, without ones that crashed before doing anything. */
  recentHistory() {
    return this.history.filter((r) => !(r.outcome === 'error' && r.steps === 0)).slice(-20).reverse()
  }

  // --- loop ----------------------------------------------------------------

  private overBudget() {
    const day = new Date().toISOString().slice(0, 10)
    if (this.spend.day !== day) this.spend = { day, usd: 0 }
    return this.spend.usd >= config.dailyBudgetUsd
  }

  private tick() {
    if (this.phase !== 'voting' || this.paused) return
    if (this.overBudget()) {
      if (this.endsAt !== -1) {
        console.log(`[budget] $${this.spend.usd.toFixed(2)} spent today, pausing rounds until tomorrow (UTC)`)
        this.setPhase('voting', -1)
      }
      return
    }
    const now = Date.now()
    if (this.suggestions.size > 0 && this.endsAt && now >= this.endsAt) {
      void this.startWhenReady(() => {
        const winner = [...this.suggestions.values()].sort((a, b) => b.votes - a.votes || a.createdAt - b.createdAt)[0]
        return winner && { text: winner.text, auto: false }
      })
    } else if (
      this.suggestions.size === 0 &&
      this.viewers.size > 0 &&
      now - Math.max(this.votingStartedAt, this.watchedSince) >= config.autoPickSeconds * 1000
    ) {
      void this.startWhenReady(() => ({ text: SEEDS[Math.floor(Math.random() * SEEDS.length)], auto: true }))
    }
  }

  /** Starts a round only if the desktop answers, so a restarting desktop does not burn a round. */
  private async startWhenReady(pick: () => { text: string; auto: boolean } | undefined) {
    if (this.starting) return
    this.starting = true
    try {
      if (!(await sandbox.healthy())) {
        console.warn('[round] the desktop is not reachable; waiting before starting a round')
        return
      }
      const choice = this.phase === 'voting' && !this.paused ? pick() : undefined
      if (choice) void this.run(choice.text, choice.auto)
    } finally {
      this.starting = false
    }
  }

  private enterVoting() {
    this.suggestions.clear()
    this.votes.clear()
    this.ipVotes.clear()
    this.instruction = undefined
    this.autoPicked = false
    this.votingStartedAt = Date.now()
    this.setPhase(this.paused ? 'paused' : 'voting', 0)
  }

  private async run(instruction: string, autoPicked: boolean) {
    this.roundId++
    const roundId = this.roundId
    this.instruction = instruction
    this.autoPicked = autoPicked
    this.steps = []
    const startedAt = Date.now()
    this.setPhase('running', startedAt + config.agentMaxSeconds * 1000)
    console.log(`[round ${roundId}] ${autoPicked ? '(auto) ' : ''}${instruction}`)

    const dir = path.join(config.dataDir, 'rounds', String(roundId))
    await mkdir(dir, { recursive: true })
    await this.snap(dir, 'before')

    const controller = new AbortController()
    this.skip = controller
    const timer = setTimeout(() => controller.abort(), config.agentMaxSeconds * 1000)
    let stepNo = 0
    let moveNo = 0
    let result: Pick<RoundResult, 'summary' | 'outcome' | 'steps'>
    try {
      result = await runAgent(instruction, {
        signal: controller.signal,
        step: (kind, text, extra) => {
          stepNo++
          const step: AgentStep = { roundId, step: kind === 'action' ? ++moveNo : 0, kind, text, at: Date.now(), ...extra }
          this.steps.push(step)
          if (this.steps.length > 200) this.steps.shift()
          this.broadcast({ type: 'step', step })
        },
      })
    } catch (err) {
      const e = err as Error
      const aborted = controller.signal.aborted
      if (!aborted) console.error(`[round ${roundId}] agent error:`, e.message)
      const byAdmin = controller.signal.reason === 'admin'
      result = aborted
        ? { summary: byAdmin ? 'Stopped by the admin.' : 'Ran out of time.', outcome: byAdmin ? 'skipped' : 'timeout', steps: stepNo }
        : { summary: 'The AI tripped over something. Next round!', outcome: 'error', steps: stepNo }
    } finally {
      clearTimeout(timer)
      this.skip = undefined
    }

    await new Promise((r) => setTimeout(r, 800))
    await this.snap(dir, 'after')
    this.overBudget()
    this.spend.usd += (result as { costUsd?: number }).costUsd ?? 0
    const { costUsd: _cost, ...rest } = result as typeof result & { costUsd?: number }
    const full: RoundResult = { roundId, instruction, autoPicked, startedAt, endedAt: Date.now(), ...rest }
    this.history.push(full)
    if (this.history.length > 5000) this.history.shift()
    await writeFile(this.historyFile, JSON.stringify(this.history)).catch(() => {})
    console.log(`[round ${roundId}] ${full.outcome}: ${full.summary}`)
    this.broadcast({ type: 'result', result: full })

    this.setPhase('cooldown', Date.now() + config.cooldownSeconds * 1000)
    setTimeout(() => this.enterVoting(), config.cooldownSeconds * 1000)
  }

  /** Full size image for the share page, plus a small one for the history cards. */
  private async snap(dir: string, name: 'before' | 'after') {
    try {
      await writeFile(path.join(dir, `${name}.jpg`), await sandbox.frame(config.screenW, 85))
      if (name === 'after') await writeFile(path.join(dir, 'thumb.jpg'), await sandbox.frame(640, 74))
    } catch (e) {
      console.error('[snap]', (e as Error).message)
    }
  }

  // --- broadcasting --------------------------------------------------------

  private setPhase(phase: RoundPhase, endsAt: number) {
    this.phase = phase
    this.endsAt = endsAt
    this.broadcastRound()
  }

  private stateFor(v: Viewer): RoundState {
    const mine = this.votes.get(v.clientId)
    const waiting = this.phase === 'voting' && this.endsAt === 0 && this.suggestions.size === 0
    const duration = waiting
      ? config.autoPickSeconds
      : this.phase === 'voting'
        ? config.voteSeconds
        : this.phase === 'running'
          ? config.agentMaxSeconds
          : config.cooldownSeconds
    return {
      roundId: this.phase === 'voting' || this.phase === 'paused' ? this.roundId + 1 : this.roundId,
      phase: this.phase,
      endsAt: this.endsAt,
      duration: duration * 1000,
      autoPickAt: waiting ? Math.max(this.votingStartedAt, this.watchedSince) + config.autoPickSeconds * 1000 : undefined,
      instruction: this.instruction,
      autoPicked: this.autoPicked,
      suggestions:
        this.phase === 'voting'
          ? [...this.suggestions.values()]
              .sort((a, b) => b.votes - a.votes || a.createdAt - b.createdAt)
              .slice(0, 30)
              .map(({ by, ...s }) => ({ ...s, mine: by === v.clientId, voted: mine === s.id }))
          : [],
    }
  }

  private scheduleBroadcast() {
    if (this.broadcastTimer) return
    this.broadcastTimer = setTimeout(() => {
      this.broadcastTimer = undefined
      this.broadcastRound()
    }, 250)
  }

  private broadcastRound() {
    for (const v of this.viewers) v.send({ type: 'round', state: this.stateFor(v) })
  }

  private broadcastViewers() {
    this.broadcast({ type: 'viewers', count: this.viewers.size })
  }

  private broadcast(msg: ServerMessage) {
    for (const v of this.viewers) v.send(msg)
  }
}
