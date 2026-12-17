// Client for the control server running inside the shared computer.
import { config } from './config.ts'

export interface ComputerAction {
  type: string
  [key: string]: unknown
}

const auth: Record<string, string> = config.controlToken ? { 'x-control-token': config.controlToken } : {}

async function get(path: string, timeoutMs = 15_000): Promise<Buffer> {
  const res = await fetch(config.sandboxUrl + path, { headers: auth, signal: AbortSignal.timeout(timeoutMs) })
  if (!res.ok) throw new Error(`sandbox ${path}: ${res.status} ${await res.text()}`)
  return Buffer.from(await res.arrayBuffer())
}

export const sandbox = {
  async healthy(): Promise<boolean> {
    try {
      return (await get('/health', 3000)).toString() === 'ok'
    } catch {
      return false
    }
  },

  /** Full resolution PNG, for the model. */
  screenshot: () => get('/screenshot'),

  /** Scaled JPEG, for viewers. */
  frame: () => get(`/frame?w=${config.frameWidth}&q=${config.frameQuality}`, 5000),

  async act(action: ComputerAction): Promise<void> {
    const res = await fetch(config.sandboxUrl + '/action', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...auth },
      body: JSON.stringify(action),
      signal: AbortSignal.timeout(70_000),
    })
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string }
      throw new Error(body.error ?? `action failed: ${res.status}`)
    }
  },
}
