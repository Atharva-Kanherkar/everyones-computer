// Everyone's Computer server: web page, WebSocket room, live frames, round pages.
import { randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import path from 'node:path'
import { WebSocketServer, type WebSocket } from 'ws'
import type { ClientMessage, RoundResult, ServerMessage } from '../../../packages/protocol/src/index.ts'
import { config } from './config.ts'
import { Room, type Viewer } from './room.ts'
import { sandbox } from './sandbox.ts'

const room = new Room()
const sockets = new Set<WebSocket>()
let lastFrame: Buffer | undefined

// --- helpers ---------------------------------------------------------------

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
}

function cookieId(req: IncomingMessage): string | undefined {
  const m = /(?:^|;\s*)ecid=([a-zA-Z0-9-]{8,64})/.exec(req.headers.cookie ?? '')
  return m?.[1]
}

function clientIp(req: IncomingMessage): string {
  const xff = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim()
  return xff || req.socket.remoteAddress || 'unknown'
}

function send(res: ServerResponse, code: number, body: string | Buffer, type = 'text/plain; charset=utf-8', extra: Record<string, string> = {}) {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', ...extra })
  res.end(body)
}

async function sendFile(res: ServerResponse, file: string, extra: Record<string, string> = {}) {
  try {
    const s = await stat(file)
    if (!s.isFile()) throw new Error('not a file')
    send(res, 200, await readFile(file), TYPES[path.extname(file)] ?? 'application/octet-stream', extra)
  } catch {
    send(res, 404, 'not found')
  }
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

function publicBase(req: IncomingMessage) {
  const proto = String(req.headers['x-forwarded-proto'] ?? 'http').split(',')[0]
  const host = String(req.headers['x-ec-public-host'] ?? req.headers['x-forwarded-host'] ?? req.headers.host ?? 'localhost').split(',')[0]
  return `${proto}://${host}`
}

const OUTCOME: Record<RoundResult['outcome'], string> = {
  done: 'Done',
  timeout: 'Ran out of time',
  refused: 'The AI refused',
  error: 'Crashed',
  skipped: 'Skipped',
}

function roundPage(r: RoundResult, base: string) {
  const title = `“${r.instruction}”`
  const desc = `Round #${r.roundId} on Everyone's Computer. ${r.summary}`
  const img = `${base}/r/${r.roundId}/after.jpg`
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · Everyone's Computer</title>
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">
<meta property="og:image" content="${esc(img)}"><meta name="twitter:card" content="summary_large_image">
<link rel="stylesheet" href="/style.css"></head>
<body class="round-page"><main>
<a class="brand" href="/">EVERYONE'S COMPUTER</a>
<p class="kicker">Round #${r.roundId} · ${OUTCOME[r.outcome]} · ${r.steps} moves${r.autoPicked ? ' · the AI picked this one' : ''}</p>
<h1>${esc(title)}</h1>
<p class="summary">${esc(r.summary)}</p>
<div class="beforeafter">
  <figure><img src="/r/${r.roundId}/before.jpg" alt="Screen before"><figcaption>Before</figcaption></figure>
  <figure><img src="/r/${r.roundId}/after.jpg" alt="Screen after"><figcaption>After</figcaption></figure>
</div>
<a class="cta" href="/">Watch it live and vote on what it does next →</a>
</main></body></html>`
}

function admin(req: IncomingMessage) {
  return config.adminToken && req.headers['x-admin-token'] === config.adminToken
}

// --- http ------------------------------------------------------------------

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x')
  const p = url.pathname

  if (p === '/healthz') {
    return send(res, 200, JSON.stringify({ ok: true, sandbox: await sandbox.healthy(), viewers: room.viewerCount }), 'application/json')
  }

  if (req.method === 'POST' && p.startsWith('/admin/')) {
    if (!admin(req)) return send(res, 401, 'unauthorized')
    if (p === '/admin/pause') room.setPaused(true)
    else if (p === '/admin/resume') room.setPaused(false)
    else if (p === '/admin/skip') room.skipRound()
    else return send(res, 404, 'unknown admin action')
    return send(res, 200, 'ok')
  }

  if (p === '/live.jpg') {
    return lastFrame ? send(res, 200, lastFrame, 'image/jpeg') : send(res, 503, 'no frame yet')
  }

  if (p === '/api/rounds') return send(res, 200, JSON.stringify(room.recentHistory()), 'application/json')

  const m = /^\/r\/(\d+)(?:\/(before|after)\.jpg)?$/.exec(p)
  if (m) {
    const r = room.getRound(Number(m[1]))
    if (!r) return send(res, 404, 'no such round')
    if (m[2]) {
      return sendFile(res, path.join(config.dataDir, 'rounds', String(r.roundId), `${m[2]}.jpg`), {
        'cache-control': 'public, max-age=31536000, immutable',
      })
    }
    return send(res, 200, roundPage(r, publicBase(req)), TYPES['.html'])
  }

  // Static files; the page sets the anonymous viewer cookie
  const file = p === '/' ? 'index.html' : p.slice(1)
  if (file.includes('..')) return send(res, 400, 'bad path')
  const extra: Record<string, string> = {}
  if (p === '/' && !cookieId(req)) {
    extra['set-cookie'] = `ecid=${randomUUID()}; Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly`
  }
  return sendFile(res, path.join(config.webDir, file), extra)
})

// --- websocket -------------------------------------------------------------

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 })

wss.on('connection', (ws, req) => {
  sockets.add(ws)
  // The page may live on another origin (Vercel), so it sends its id as ?cid=
  const cid = new URL(req.url ?? '/', 'http://x').searchParams.get('cid')
  const viewer: Viewer = {
    clientId: (cid && /^[a-zA-Z0-9-]{8,64}$/.test(cid) ? cid : undefined) ?? cookieId(req) ?? randomUUID(),
    ip: clientIp(req),
    send: (msg: ServerMessage) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg))
    },
  }
  room.join(viewer)
  if (lastFrame) ws.send(lastFrame, { binary: true })

  ws.on('message', (data, isBinary) => {
    if (isBinary) return
    let msg: ClientMessage
    try {
      msg = JSON.parse(String(data))
    } catch {
      return
    }
    if (msg.type === 'suggest' && typeof msg.text === 'string') void room.suggest(viewer, msg.text)
    else if (msg.type === 'vote' && typeof msg.suggestionId === 'string') room.vote(viewer, msg.suggestionId)
  })
  ws.on('close', () => {
    sockets.delete(ws)
    room.leave(viewer)
  })
})

// --- live frames -----------------------------------------------------------

let grabbing = false
setInterval(async () => {
  if (grabbing || sockets.size === 0) return
  grabbing = true
  try {
    lastFrame = await sandbox.frame()
    for (const ws of sockets) {
      // Skip viewers on slow connections instead of queueing frames
      if (ws.readyState === ws.OPEN && ws.bufferedAmount < 512 * 1024) ws.send(lastFrame, { binary: true })
    }
  } catch {
    // sandbox restarting; try again next tick
  } finally {
    grabbing = false
  }
}, Math.round(1000 / config.fps))

// --- start -----------------------------------------------------------------

await room.start()
server.listen(config.port, () => {
  console.log(`Everyone's Computer on http://localhost:${config.port}`)
  console.log(`  agent: ${config.agentMode}${config.agentMode === 'openai' ? ` (${config.openai.model})` : ''}`)
  console.log(`  sandbox: ${config.sandboxUrl}`)
  if (config.agentMode === 'openai' && !config.openai.apiKey) console.warn('  WARNING: OPENAI_API_KEY is not set')
})
