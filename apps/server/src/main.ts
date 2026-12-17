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
import { KIND_JPEG, VideoRelay, type VideoSink } from './video.ts'

const room = new Room()
const video = new VideoRelay()
const jpegSockets = new Set<WebSocket>() // browsers without WebCodecs
const allSockets = new Set<WebSocket>()
let lastJpeg: { buf: Buffer; at: number } | undefined

/** A recent JPEG of the screen (for /live.jpg and JPEG viewers). */
async function liveJpeg(maxAgeMs = 5000): Promise<Buffer | undefined> {
  if (lastJpeg && Date.now() - lastJpeg.at < maxAgeMs) return lastJpeg.buf
  try {
    lastJpeg = { buf: await sandbox.frame(), at: Date.now() }
  } catch {
    // desktop restarting
  }
  return lastJpeg?.buf
}

const jpegMsg = (buf: Buffer) => Buffer.concat([Buffer.from([KIND_JPEG]), buf])

// --- helpers ---------------------------------------------------------------

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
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
<link rel="icon" href="/computer.svg">
<link rel="stylesheet" href="/style.css"></head>
<body class="round-page">
<header class="top wrap">
  <a class="brand" href="/"><img src="/computer.svg" alt="" width="34" height="34">Everyone’s Computer</a>
  <a class="primary" href="/">Watch live</a>
</header>
<main class="wrap">
<p class="kicker">Round ${r.roundId} · ${r.autoPicked ? 'AI pick' : 'Viewer pick'} · ${r.steps} ${r.steps === 1 ? 'move' : 'moves'} · ${OUTCOME[r.outcome]}</p>
<h1>${esc(r.instruction)}</h1>
<p class="summary">${esc(r.summary)}</p>
<div class="beforeafter">
  <figure><figcaption>Before</figcaption><a href="/r/${r.roundId}/before.jpg"><img src="/r/${r.roundId}/before.jpg" alt="View the desktop before the round at full size"></a></figure>
  <figure><figcaption>After</figcaption><a href="/r/${r.roundId}/after.jpg"><img src="/r/${r.roundId}/after.jpg" alt="View the desktop after the round at full size"></a></figure>
</div>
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
    const jpg = await liveJpeg(15_000)
    return jpg ? send(res, 200, jpg, 'image/jpeg', { 'cache-control': 'public, max-age=15' }) : send(res, 503, 'no frame yet')
  }

  if (p === '/api/rounds') return send(res, 200, JSON.stringify(room.recentHistory()), 'application/json')

  const m = /^\/r\/(\d+)(?:\/(before|after|thumb)\.jpg)?$/.exec(p)
  if (m) {
    const r = room.getRound(Number(m[1]))
    if (!r) return send(res, 404, 'no such round')
    if (m[2]) {
      const dir = path.join(config.dataDir, 'rounds', String(r.roundId))
      let file = path.join(dir, `${m[2]}.jpg`)
      // Rounds from before thumbnails existed only have after.jpg
      if (m[2] === 'thumb') file = await stat(file).then(() => file, () => path.join(dir, 'after.jpg'))
      return sendFile(res, file, { 'cache-control': 'public, max-age=31536000, immutable' })
    }
    return send(res, 200, roundPage(r, publicBase(req)), TYPES['.html'])
  }

  if (p === '/api/wake') return send(res, 200, JSON.stringify({ server: '' }), 'application/json')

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
  const params = new URL(req.url ?? '/', 'http://x').searchParams
  // The page may live on another origin (Vercel), so it sends its id as ?cid=
  const cid = params.get('cid')
  const viewer: Viewer = {
    clientId: (cid && /^[a-zA-Z0-9-]{8,64}$/.test(cid) ? cid : undefined) ?? cookieId(req) ?? randomUUID(),
    ip: clientIp(req),
    send: (msg: ServerMessage) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg))
    },
  }
  room.join(viewer)
  allSockets.add(ws)

  // Video: H.264 by default; JPEG snapshots for browsers that cannot decode it
  let sink: VideoSink | undefined
  if (params.get('v') === 'jpeg') {
    jpegSockets.add(ws)
    void liveJpeg().then((jpg) => jpg && ws.readyState === ws.OPEN && ws.send(jpegMsg(jpg), { binary: true }))
  } else {
    let needKey = true
    sink = {
      write: (msg, key) => {
        if (ws.readyState !== ws.OPEN || (needKey && !key)) return false
        // A viewer on a slow link drops frames until the next keyframe instead of falling behind
        if (ws.bufferedAmount > 2 * 1024 * 1024) {
          needKey = true
          return false
        }
        needKey = false
        ws.send(msg, { binary: true })
        return true
      },
    }
    video.add(sink)
  }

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
    allSockets.delete(ws)
    jpegSockets.delete(ws)
    if (sink) video.remove(sink)
    room.leave(viewer)
  })
})

// --- JPEG fallback frames --------------------------------------------------

let grabbing = false
setInterval(async () => {
  const targets = video.unsupported ? allSockets : jpegSockets
  if (grabbing || targets.size === 0) return
  grabbing = true
  try {
    const jpg = await liveJpeg(0)
    if (!jpg) return
    const msg = jpegMsg(jpg)
    for (const ws of targets) {
      if (ws.readyState === ws.OPEN && ws.bufferedAmount < 1024 * 1024) ws.send(msg, { binary: true })
    }
  } finally {
    grabbing = false
  }
}, Math.round(1000 / config.jpegFps))

// --- start -----------------------------------------------------------------

await room.start()
server.listen(config.port, () => {
  console.log(`Everyone's Computer on http://localhost:${config.port}`)
  console.log(`  agent: ${config.agentMode}${config.agentMode === 'openai' ? ` (${config.openai.model})` : ''}`)
  console.log(`  sandbox: ${config.sandboxUrl}`)
  if (config.agentMode === 'openai' && !config.openai.apiKey) console.warn('  WARNING: OPENAI_API_KEY is not set')
})
