// Wakes the two Vercel Sandboxes that run Everyone's Computer.
//
//   ec-desktop  the shared computer (desktop + browser + control server on :7070)
//   ec-server   the Node server (page, WebSocket room, agent) on :3000
//
// Both are persistent: when a session times out (45 min on Hobby) the filesystem is
// snapshotted, and the next wake resumes it. Used by api/wake.js, api/proxy.js and
// scripts/provision.mjs.
import { Sandbox } from '@vercel/sandbox'

export const DESKTOP = 'ec-desktop'
export const SERVER = 'ec-server'
export const CONTROL_PORT = 7070
export const SERVER_PORT = 3000

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function ok(url, timeoutMs = 3000) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), cache: 'no-store' })
    return res.ok ? res : null
  } catch {
    return null
  }
}

/** domain() needs a running session; resume the sandbox if it is stopped. */
async function domainOf(sbx, port) {
  try {
    return sbx.domain(port)
  } catch {
    await sbx.runCommand('true')
    return sbx.domain(port)
  }
}

async function waitFor(url, totalMs) {
  const until = Date.now() + totalMs
  while (Date.now() < until) {
    const res = await ok(url, 2500)
    if (res) return res
    await sleep(1000)
  }
  return null
}

export function serverEnv(desktopUrl) {
  const e = process.env
  const pick = (k, d) => (e[k] !== undefined && e[k] !== '' ? e[k] : d)
  return {
    SANDBOX_URL: desktopUrl,
    CONTROL_TOKEN: pick('CONTROL_TOKEN', ''),
    ADMIN_TOKEN: pick('ADMIN_TOKEN', ''),
    OPENAI_API_KEY: pick('OPENAI_API_KEY', ''),
    OPENAI_MODEL: pick('OPENAI_MODEL', 'gpt-6.1-terra'),
    AGENT_MODE: pick('AGENT_MODE', 'openai'),
    AGENT_REASONING_SUMMARY: pick('AGENT_REASONING_SUMMARY', 'auto'),
    AGENT_REASONING_EFFORT: pick('AGENT_REASONING_EFFORT', 'low'),
    OPENAI_SERVICE_TIER: pick('OPENAI_SERVICE_TIER', ''),
    DAILY_BUDGET_USD: pick('DAILY_BUDGET_USD', '5'),
    VOTE_SECONDS: pick('VOTE_SECONDS', '60'),
    AUTOPICK_SECONDS: pick('AUTOPICK_SECONDS', '45'),
    DATA_DIR: '/vercel/sandbox/data',
    WEB_DIR: '/vercel/sandbox/app/apps/web/public',
    PORT: String(SERVER_PORT),
  }
}

export async function ensureDesktop() {
  const sbx = await Sandbox.get({ name: DESKTOP })
  const url = await domainOf(sbx, CONTROL_PORT)
  if (await ok(`${url}/health`)) return url
  await sbx.runCommand({
    cmd: 'bash',
    args: ['/vercel/sandbox/ec/start-desktop.sh'],
    env: { CONTROL_TOKEN: process.env.CONTROL_TOKEN ?? '' },
    detached: true,
  })
  if (!(await waitFor(`${url}/health`, 60_000))) throw new Error('desktop did not start')
  return url
}

export async function ensureServer(desktopUrl) {
  const sbx = await Sandbox.get({ name: SERVER })
  const url = await domainOf(sbx, SERVER_PORT)
  if (await ok(`${url}/healthz`)) return url
  await sbx.runCommand({
    cmd: 'bash',
    args: ['/vercel/sandbox/ec/start-server.sh'],
    env: serverEnv(desktopUrl),
    detached: true,
  })
  if (!(await waitFor(`${url}/healthz`, 30_000))) throw new Error('server did not start')
  return url
}

let cached // { server, desktop, at }

/** Make sure both sandboxes are up. Returns the public server URL. */
export async function wake() {
  // Fast path: server is up and can see the desktop
  if (cached) {
    const res = await ok(`${cached.server}/healthz`, 2500)
    if (res && (await res.json()).sandbox) return cached.server
  }
  const desktop = await ensureDesktop()
  const server = await ensureServer(desktop)
  cached = { server, desktop, at: Date.now() }
  return server
}
