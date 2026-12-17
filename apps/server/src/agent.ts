// Runs one winning instruction on the shared computer.
//
// openai mode: Responses API with the `computer` tool. The model returns batches
// of mouse and keyboard actions; we run them through the sandbox control server
// and send back a fresh screenshot until the model stops asking for actions.
//
// mock mode: no model. Drives the browser with a fixed script so the rest of the
// system (video, captions, rounds) can be tested without a key.
import type { RoundOutcome } from '../../../packages/protocol/src/index.ts'
import { config } from './config.ts'
import { openai } from './openai.ts'
import { sandbox, type ComputerAction } from './sandbox.ts'

export interface AgentRun {
  summary: string
  outcome: RoundOutcome
  steps: number
  costUsd?: number
}

export interface StepExtra {
  action?: string
  x?: number
  y?: number
}

export interface AgentHooks {
  step: (kind: 'action' | 'thought' | 'note', text: string, extra?: StepExtra) => void
  signal: AbortSignal
}

const SCREEN = `${config.screenW}x${config.screenH}`

/** Action type plus where it lands on screen (as fractions), for the click markers viewers see. */
export function locate(a: ComputerAction): StepExtra {
  let pt: [number, number] | undefined
  if (a.type === 'drag') {
    const path = (a.path as Array<[number, number] | { x: number; y: number }>) ?? []
    const last = path[path.length - 1]
    if (last) pt = Array.isArray(last) ? last : [last.x, last.y]
  } else if (typeof a.x === 'number' && typeof a.y === 'number') {
    pt = [a.x, a.y]
  }
  const frac = (v: number, max: number) => Math.round(Math.min(1, Math.max(0, v / max)) * 10000) / 10000
  return pt ? { action: a.type, x: frac(pt[0], config.screenW), y: frac(pt[1], config.screenH) } : { action: a.type }
}

function instructions(): string {
  return [
    `You are the AI driving "Everyone's Computer": one shared Linux desktop (XFCE, ${SCREEN}) that is livestreamed to the internet.`,
    'Viewers voted for the instruction you get. Do it live, visibly and with some flair: people are watching your screen right now.',
    'You have full control of this machine: Chromium, a terminal (sudo works), a text editor, LibreOffice Writer, GIMP, and anything you install.',
    'The machine is throwaway and has its own identity. It holds no money and no one\'s personal accounts.',
    'Hard rules: never pay for anything, never harass, threaten or impersonate real people, never do anything illegal, never attack other systems.',
    'If the instruction breaks a rule or is impossible, do the funniest safe interpretation on screen instead.',
    `You have at most ${config.agentMaxSteps} actions and ${config.agentMaxSeconds} seconds. Work fast. Do not ask questions; nobody will answer.`,
    'Be efficient: type URLs straight into the address bar, use keyboard shortcuts, and send several actions per turn when you are sure of the result.',
    'When you are done, reply with one short, funny sentence (under 20 words) describing what you did.',
  ].join('\n')
}

const cleanThought = (t: string) => {
  const flat = t.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim()
  return flat.length > 220 ? flat.slice(0, 217) + '...' : flat
}

const dataUrl = (png: Buffer) => `data:image/png;base64,${png.toString('base64')}`

const KEY_LABEL: Record<string, string> = { CTRL: 'Ctrl', CONTROL: 'Ctrl', ALT: 'Alt', SHIFT: 'Shift', ENTER: 'Enter', RETURN: 'Enter', ESC: 'Esc', ESCAPE: 'Esc', META: 'Super', CMD: 'Super', TAB: 'Tab', BACKSPACE: 'Backspace', SPACE: 'Space' }

export function describe(a: ComputerAction): string {
  const x = a.x as number, y = a.y as number
  switch (a.type) {
    case 'click':
      return a.button === 'right' ? `right-clicking at (${x}, ${y})` : `clicking at (${x}, ${y})`
    case 'double_click':
      return `double-clicking at (${x}, ${y})`
    case 'drag': {
      const pts = ((a.path as Array<[number, number] | { x: number; y: number }>) ?? []).map((p) =>
        Array.isArray(p) ? p : [p.x, p.y],
      )
      const [f, l] = [pts[0], pts[pts.length - 1]]
      return f && l ? `dragging from (${f[0]}, ${f[1]}) to (${l[0]}, ${l[1]})` : 'dragging'
    }
    case 'move':
      return `moving the mouse to (${x}, ${y})`
    case 'scroll': {
      const dy = Number(a.scroll_y ?? 0), dx = Number(a.scroll_x ?? 0)
      return dy ? `scrolling ${dy > 0 ? 'down' : 'up'}` : `scrolling ${dx > 0 ? 'right' : 'left'}`
    }
    case 'keypress':
      return `pressing ${((a.keys as string[]) ?? []).map((k) => KEY_LABEL[k.toUpperCase()] ?? k).join('+')}`
    case 'type': {
      const t = String(a.text ?? '')
      return `typing “${t.length > 60 ? t.slice(0, 57) + '...' : t}”`
    }
    case 'wait':
      return 'waiting for the screen'
    case 'screenshot':
      return 'looking at the screen'
    default:
      return a.type
  }
}

export async function runAgent(instruction: string, hooks: AgentHooks): Promise<AgentRun> {
  return config.agentMode === 'mock' ? runMock(instruction, hooks) : runOpenAI(instruction, hooks)
}

// ---------------------------------------------------------------------------

type OutputItem = {
  type: string
  call_id?: string
  action?: ComputerAction
  actions?: ComputerAction[]
  pending_safety_checks?: Array<{ code?: string; message?: string }>
  summary?: Array<{ text?: string }>
  content?: Array<{ type: string; text?: string; refusal?: string }>
}
type ResponseLike = {
  id: string
  output: OutputItem[]
  output_text?: string
  usage?: { input_tokens?: number; output_tokens?: number }
}

async function runOpenAI(instruction: string, hooks: AgentHooks): Promise<AgentRun> {
  const usage = { input: 0, output: 0, calls: 0, moves: 0 }
  const started = Date.now()
  let run: AgentRun
  try {
    run = await loop(instruction, hooks, usage)
  } catch (err) {
    if (!hooks.signal.aborted || hooks.signal.reason === 'admin') throw err
    run = { summary: '', outcome: 'timeout', steps: usage.moves }
  }
  // A recap should be one line: ask again when it is too thin, or a whole essay
  const words = run.summary.split(/\s+/).filter(Boolean).length
  const badRecap = words < 5 || words > 35
  if (run.outcome === 'timeout' || (run.outcome === 'done' && badRecap)) {
    const fallback = run.outcome === 'timeout' ? 'Ran out of time.' : words > 35 ? 'Done. It got a bit carried away.' : run.summary || 'Done.'
    run.summary = await wrapUp(instruction, usage, run.outcome === 'timeout').catch(() => fallback)
  }
  const tier = config.openai.serviceTier ? config.priceTierMultiplier : 1
  const cost = ((usage.input * config.priceInPerM + usage.output * config.priceOutPerM) * tier) / 1e6
  run.costUsd = cost
  console.log(
    `[agent] ${run.outcome} in ${Math.round((Date.now() - started) / 1000)}s, ${run.steps} moves, ${usage.calls} model calls, ` +
      `${usage.input} in / ${usage.output} out tokens (~$${cost.toFixed(3)})`,
  )
  return run
}

/** Ask for a one-line recap of what is on screen (when cut off, or when the model's own recap was too thin). */
async function wrapUp(
  instruction: string,
  usage: { input: number; output: number; calls: number; moves: number },
  cutOff: boolean,
) {
  const res = (await openai().responses.create(
    {
      model: config.openai.model,
      reasoning: { effort: config.openai.reasoningEffort },
      input: [
        {
          role: 'user',
          content: [
            {
              type: 'input_text',
              text: `You were driving a shared computer live for the internet. The crowd asked: "${instruction}". ${cutOff ? 'You ran out of moves.' : 'You just finished.'} This is the screen now. In one short, funny sentence (under 20 words), say what you managed to do. No quotes.`,
            },
            { type: 'input_image', image_url: dataUrl(await sandbox.screenshot()), detail: 'low' },
          ],
        },
      ],
    } as never,
    { signal: AbortSignal.timeout(20_000) },
  )) as unknown as ResponseLike
  usage.input += res.usage?.input_tokens ?? 0
  usage.output += res.usage?.output_tokens ?? 0
  return (res.output_text ?? '').trim() || 'Ran out of moves.'
}

async function loop(
  instruction: string,
  hooks: AgentHooks,
  usage: { input: number; output: number; calls: number; moves: number },
): Promise<AgentRun> {
  const client = openai()
  const { signal } = hooks
  let steps = 0

  const create = (body: Record<string, unknown>) => {
    const t = Date.now()
    return client.responses.create(
      {
        model: config.openai.model,
        tools: [{ type: 'computer' }],
        ...(config.openai.serviceTier ? { service_tier: config.openai.serviceTier } : {}),
        reasoning: {
          effort: config.openai.reasoningEffort,
          ...(config.openai.reasoningSummary ? { summary: config.openai.reasoningSummary } : {}),
        },
        ...body,
      } as never,
      { signal },
    ).then((r) => {
      const res = r as unknown as ResponseLike
      usage.calls++
      usage.input += res.usage?.input_tokens ?? 0
      usage.output += res.usage?.output_tokens ?? 0
      if (process.env.AGENT_DEBUG) console.log(`[agent] call ${usage.calls}: ${Date.now() - t}ms, ${res.usage?.output_tokens ?? 0} out`)
      return res
    })
  }

  let response = await create({
    instructions: instructions(),
    input: [
      {
        role: 'user',
        content: [
          { type: 'input_text', text: `The crowd voted for: "${instruction}"\nThis is the screen right now.` },
          { type: 'input_image', image_url: dataUrl(await sandbox.screenshot()), detail: 'original' },
        ],
      },
    ],
  })

  while (true) {
    let lastText = ''
    const calls: OutputItem[] = []
    for (const item of response.output) {
      if (item.type === 'reasoning') {
        for (const s of item.summary ?? []) if (s.text) hooks.step('thought', cleanThought(s.text))
      } else if (item.type === 'message') {
        const text = (item.content ?? []).map((c) => c.text ?? c.refusal ?? '').join(' ').trim()
        if (text) lastText = text
      } else if (item.type === 'computer_call') {
        calls.push(item)
      }
    }

    if (calls.length === 0) {
      const summary = (response.output_text || lastText || 'Done.').trim()
      return { summary, outcome: 'done', steps }
    }
    if (lastText) hooks.step('note', lastText)

    for (const call of calls) {
      if (call.pending_safety_checks?.length) {
        // Nobody is around to approve, so the round ends here
        const why = call.pending_safety_checks.map((c) => c.message ?? c.code).join('; ')
        return { summary: `The AI stopped itself: ${why}`, outcome: 'refused', steps }
      }
      const actions = call.actions ?? (call.action ? [call.action] : [])
      for (const action of actions) {
        if (signal.aborted) return { summary: '', outcome: 'timeout', steps }
        if (steps >= config.agentMaxSteps) {
          return { summary: '', outcome: 'timeout', steps }
        }
        if (action.type !== 'screenshot') {
          steps++
          usage.moves = steps
          hooks.step('action', describe(action), locate(action))
        }
        try {
          await sandbox.act(action)
        } catch (err) {
          hooks.step('note', `that did not work: ${(err as Error).message}`)
        }
      }
    }

    await new Promise((r) => setTimeout(r, 300)) // let the screen settle
    const shot = dataUrl(await sandbox.screenshot())
    response = await create({
      previous_response_id: response.id,
      input: calls.map((c) => ({
        type: 'computer_call_output',
        call_id: c.call_id,
        output: { type: 'computer_screenshot', image_url: shot, detail: 'original' },
      })),
    })
  }
}

// ---------------------------------------------------------------------------

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => (clearTimeout(t), resolve()), { once: true })
  })

async function runMock(instruction: string, hooks: AgentHooks): Promise<AgentRun> {
  const script: ComputerAction[] = [
    { type: 'keypress', keys: ['CTRL', 'L'] },
    { type: 'type', text: `https://duckduckgo.com/html/?q=${encodeURIComponent(instruction)}` },
    { type: 'keypress', keys: ['ENTER'] },
    { type: 'wait', ms: 2500 },
    { type: 'click', x: 720, y: 520 },
    { type: 'scroll', x: 720, y: 520, scroll_y: 400 },
    { type: 'wait', ms: 1000 },
    { type: 'scroll', x: 720, y: 520, scroll_y: -400 },
  ]
  hooks.step('thought', `(mock mode) pretending to think about “${instruction}”`)
  let steps = 0
  for (const action of script) {
    if (hooks.signal.aborted) return { summary: 'Ran out of time.', outcome: 'timeout', steps }
    steps++
    hooks.step('action', describe(action), locate(action))
    await sandbox.act(action).catch((e) => hooks.step('note', `failed: ${(e as Error).message}`))
    await sleep(700, hooks.signal)
  }
  return { summary: `Searched the web for “${instruction}” (mock mode, no AI).`, outcome: 'done', steps }
}
