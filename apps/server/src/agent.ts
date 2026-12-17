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
}

export interface AgentHooks {
  step: (kind: 'action' | 'thought' | 'note', text: string) => void
  signal: AbortSignal
}

const SCREEN = `${process.env.SCREEN_W ?? 1280}x${process.env.SCREEN_H ?? 800}`

function instructions(): string {
  return [
    `You are the AI driving "Everyone's Computer": one shared Linux desktop (XFCE, ${SCREEN}) that is livestreamed to the internet.`,
    'Viewers voted for the instruction you get. Do it live, visibly and with some flair: people are watching your screen right now.',
    'You have full control of this machine: Chromium, a terminal (sudo works), a text editor, LibreOffice Writer, GIMP, and anything you install.',
    'The machine is throwaway and has its own identity. It holds no money and no one\'s personal accounts.',
    'Hard rules: never pay for anything, never harass, threaten or impersonate real people, never do anything illegal, never attack other systems.',
    'If the instruction breaks a rule or is impossible, do the funniest safe interpretation on screen instead.',
    `You have at most ${config.agentMaxSteps} actions and ${config.agentMaxSeconds} seconds. Work fast. Do not ask questions; nobody will answer.`,
    'When you are done, reply with one short, funny sentence (under 20 words) describing what you did.',
  ].join('\n')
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
    case 'drag':
      return 'dragging something'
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
type ResponseLike = { id: string; output: OutputItem[]; output_text?: string }

async function runOpenAI(instruction: string, hooks: AgentHooks): Promise<AgentRun> {
  const client = openai()
  const { signal } = hooks
  let steps = 0

  const create = (body: Record<string, unknown>) =>
    client.responses.create(
      {
        model: config.openai.model,
        tools: [{ type: 'computer' }],
        ...(config.openai.reasoningSummary ? { reasoning: { summary: config.openai.reasoningSummary } } : {}),
        ...body,
      } as never,
      { signal },
    ) as unknown as Promise<ResponseLike>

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
        for (const s of item.summary ?? []) if (s.text) hooks.step('thought', s.text)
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
        if (signal.aborted) return { summary: 'Ran out of time.', outcome: 'timeout', steps }
        if (steps >= config.agentMaxSteps) {
          return { summary: `Used all ${config.agentMaxSteps} moves.`, outcome: 'timeout', steps }
        }
        if (action.type !== 'screenshot') {
          steps++
          hooks.step('action', describe(action))
        }
        try {
          await sandbox.act(action)
        } catch (err) {
          hooks.step('note', `that did not work: ${(err as Error).message}`)
        }
      }
    }

    await new Promise((r) => setTimeout(r, 400)) // let the screen settle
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
    { type: 'scroll', x: 640, y: 450, scroll_y: 400 },
    { type: 'wait', ms: 1000 },
    { type: 'scroll', x: 640, y: 450, scroll_y: -400 },
  ]
  hooks.step('thought', `(mock mode) pretending to think about “${instruction}”`)
  let steps = 0
  for (const action of script) {
    if (hooks.signal.aborted) return { summary: 'Ran out of time.', outcome: 'timeout', steps }
    steps++
    hooks.step('action', describe(action))
    await sandbox.act(action).catch((e) => hooks.step('note', `failed: ${(e as Error).message}`))
    await sleep(700, hooks.signal)
  }
  return { summary: `Searched the web for “${instruction}” (mock mode, no AI).`, outcome: 'done', steps }
}
