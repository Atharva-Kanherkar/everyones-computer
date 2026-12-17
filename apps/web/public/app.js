// Everyone's Computer: the live page. Plain JS, no build step.
// Messages are documented in packages/protocol/src/index.ts.

const $ = (id) => document.getElementById(id)
const canvas = $('video')
const ctx = canvas.getContext('2d', { alpha: false })
const jpeg = $('jpeg')
const input = $('suggest-input')

let ws
let round = null
let retry = 500
let SERVER = '' // '' = same origin (local). On Vercel, /api/wake returns the server's URL.
let moves = 0

const cid = localStorage.getItem('ec-cid') || crypto.randomUUID()
localStorage.setItem('ec-cid', cid)

const IDEAS = [
  'Make a website for my cat',
  'Write a breakup letter to Excel',
  'Draw the internet as a cat in GIMP',
  'Find the weirdest Wikipedia article and read it like a news anchor',
  'Open 10 tabs of capybaras',
  'Write a sea shanty about Linux',
  'Plan a heist on a cookie jar in LibreOffice',
  'Make ASCII art of a dragon in the terminal',
  'Speedrun Wikipedia from Pizza to Philosophy',
  'Write a podcast script about pigeons',
  'Build a tiny game in the browser',
  'Write a dramatic weather report for the desktop',
]
const shuffled = [...IDEAS].sort(() => Math.random() - 0.5)

// --- connecting ---------------------------------------------------------------

const BOOT_SCRIPT = [
  [0, 'finding the computer'],
  [1500, 'waking it up (it naps when nobody is watching)'],
  [5000, 'resuming the virtual machine'],
  [10000, 'starting the desktop'],
  [18000, 'almost there'],
]
let bootTimers = []
let gotFrame = false

function bootLine(text) {
  const ol = $('boot-lines')
  ol.lastElementChild?.classList.add('done')
  const li = document.createElement('li')
  li.textContent = text
  ol.append(li)
}

function bootStart(reconnecting) {
  gotFrame = false
  bootTimers.forEach(clearTimeout)
  $('boot').classList.remove('gone')
  $('boot-lines').innerHTML = ''
  const script = reconnecting ? [[0, 'signal lost, reconnecting'], ...BOOT_SCRIPT.slice(1)] : BOOT_SCRIPT
  bootTimers = script.map(([ms, text]) => setTimeout(() => bootLine(text), ms))
}

function bootConnected() {
  bootTimers.forEach(clearTimeout)
  bootLine('tuning in to the live feed')
}

function onFrame() {
  if (gotFrame) return
  gotFrame = true
  bootTimers.forEach(clearTimeout)
  $('boot').classList.add('gone')
}

async function wake() {
  try {
    const res = await fetch('/api/wake', { cache: 'no-store' })
    if (res.status === 404) return '' // served by the server itself
    const body = await res.json()
    if (!res.ok || !body.server) throw new Error(body.error || 'wake failed')
    return body.server
  } catch {
    await new Promise((r) => setTimeout(r, 3000))
    return wake()
  }
}

async function connect() {
  SERVER = await wake()
  const base = SERVER || location.origin
  const q = new URLSearchParams({ cid })
  if (video.mode === 'jpeg') q.set('v', 'jpeg')
  ws = new WebSocket(`${base.replace(/^http/, 'ws')}/ws?${q}`)
  ws.binaryType = 'arraybuffer'
  ws.onopen = () => {
    retry = 500
    bootConnected()
  }
  ws.onmessage = (ev) => (typeof ev.data === 'string' ? handle(JSON.parse(ev.data)) : onBinary(ev.data))
  ws.onclose = () => {
    video.needKey = true
    SERVER = ''
    bootStart(true)
    setTimeout(connect, retry)
    retry = Math.min(retry * 2, 8000)
  }
}

function send(m) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m))
}

// --- video ----------------------------------------------------------------------
// The server sends H.264 frames ([1 byte kind][Annex B]); we decode them with WebCodecs.
// Browsers without it get JPEG snapshots instead.

const video = { mode: 'h264', decoder: null, codec: '', needKey: true, ts: 0, errors: 0 }

async function pickVideoMode() {
  if (!('VideoDecoder' in window) || !('EncodedVideoChunk' in window)) return 'jpeg'
  try {
    return (await VideoDecoder.isConfigSupported({ codec: 'avc1.640028' })).supported ? 'h264' : 'jpeg'
  } catch {
    return 'jpeg'
  }
}

/** avc1.PPCCLL from the SPS in a keyframe. */
function codecOf(data) {
  for (let i = 0; i + 6 < data.length; i++) {
    if (data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 1 && (data[i + 3] & 0x1f) === 7) {
      const h = (b) => b.toString(16).padStart(2, '0')
      return `avc1.${h(data[i + 4])}${h(data[i + 5])}${h(data[i + 6])}`
    }
  }
  return 'avc1.640028'
}

function newDecoder(codec) {
  try {
    video.decoder?.close()
  } catch {}
  const decoder = new VideoDecoder({
    output: (frame) => {
      if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) {
        canvas.width = frame.displayWidth
        canvas.height = frame.displayHeight
      }
      ctx.drawImage(frame, 0, 0)
      frame.close()
      onFrame()
    },
    error: (e) => {
      console.warn('video decoder:', e?.message ?? e)
      video.decoder = null
      video.needKey = true
      if (++video.errors >= 3) {
        video.mode = 'jpeg' // give up on H.264 here; reconnect for JPEG frames
        ws?.close()
      }
    },
  })
  decoder.configure({ codec, optimizeForLatency: true })
  Object.assign(video, { decoder, codec, needKey: true })
}

function onBinary(buf) {
  const bytes = new Uint8Array(buf)
  const kind = bytes[0]
  const data = bytes.subarray(1)
  if (kind === 3) return showJpeg(data)
  if (video.mode !== 'h264') return
  const key = kind === 1
  if (key) {
    const codec = codecOf(data)
    if (!video.decoder || video.decoder.state === 'closed' || codec !== video.codec) newDecoder(codec)
  }
  const dec = video.decoder
  if (!dec || dec.state !== 'configured' || (video.needKey && !key)) return
  if (!key && dec.decodeQueueSize > 300) {
    video.needKey = true // hopelessly behind; wait for the next keyframe
    return
  }
  video.needKey = false
  video.ts += 66_666
  dec.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp: video.ts, data }))
}

let lastJpegUrl
function showJpeg(data) {
  const url = URL.createObjectURL(new Blob([data], { type: 'image/jpeg' }))
  jpeg.onload = () => {
    if (lastJpegUrl) URL.revokeObjectURL(lastJpegUrl)
    lastJpegUrl = url
    onFrame()
  }
  jpeg.src = url
  jpeg.classList.remove('hidden')
  canvas.classList.add('hidden')
}

// --- messages ---------------------------------------------------------------------

function handle(m) {
  switch (m.type) {
    case 'hello':
      renderHistory(m.history)
      resetLog()
      m.steps.forEach((s) => addStep(s, false))
      break
    case 'round': {
      const prev = round
      round = m.state
      if (round.phase === 'running' && prev && (prev.roundId !== round.roundId || prev.phase !== 'running')) {
        resetLog()
        hideResult()
      }
      renderRound()
      break
    }
    case 'step':
      addStep(m.step, true)
      break
    case 'result':
      showResult(m.result)
      prependHistory(m.result)
      break
    case 'viewers':
      $('viewers').textContent = m.count
      break
    case 'rejected':
      note(m.reason, 'err')
      toast(m.reason, 'err')
      break
    case 'ok':
      if (m.what === 'suggested') {
        input.value = ''
        updateChars()
        note('Added. Your vote is on it.', 'ok')
        toast('Your idea is in. Get people to vote for it!', 'ok')
      }
      break
  }
}

// --- round ------------------------------------------------------------------------

const quote = (s) => `“${s}”`

function renderRound() {
  const r = round
  const label = $('phase-label')
  const title = $('phase-title')
  const hint = $('phase-hint')
  const voting = r.phase === 'voting'
  const resting = voting && r.endsAt === -1

  $('suggest-btn').disabled = !voting
  input.disabled = !voting
  document.querySelectorAll('.chip').forEach((c) => (c.disabled = !voting))
  label.classList.toggle('hot', r.phase === 'running')
  $('hud-round').textContent = `Round #${r.roundId}`

  if (resting) {
    label.textContent = 'Resting'
    title.textContent = 'Out of AI budget for today'
    hint.textContent = 'The computer is resting until midnight UTC. Ideas you add now still count.'
  } else if (voting && r.endsAt) {
    label.textContent = `Round #${r.roundId} · voting`
    title.textContent = 'Pick what happens next'
    hint.textContent = 'Most votes wins when the timer runs out. Then the AI does it, live.'
  } else if (voting) {
    label.textContent = `Round #${r.roundId} · open`
    title.textContent = 'Your move'
    hint.textContent = r.autoPickAt
      ? 'Suggest something. If nobody does before the timer ends, the AI picks for itself.'
      : 'Suggest something. The vote starts with the first idea.'
  } else if (r.phase === 'running') {
    label.textContent = `Round #${r.roundId} · live`
    title.textContent = quote(r.instruction)
    hint.textContent = r.autoPicked ? 'Nobody suggested anything, so the AI picked this.' : 'The crowd picked this. Watch it go.'
  } else if (r.phase === 'cooldown') {
    label.textContent = `Round #${r.roundId} · done`
    title.textContent = quote(r.instruction)
    hint.textContent = 'Next vote opens in a moment.'
  } else {
    label.textContent = 'Paused'
    title.textContent = 'Taking a short break'
    hint.textContent = 'The computer will be back soon.'
  }

  // Caption strip under the screen
  const subLabel = $('sub-label')
  const subText = $('sub-instruction')
  if (r.phase === 'running' || r.phase === 'cooldown') {
    subLabel.textContent = r.phase === 'running' ? 'NOW' : 'JUST DID'
    subLabel.className = `tag ${r.phase === 'running' ? 'tag-hot' : 'tag-accent'}`
    subText.textContent = r.instruction
  } else {
    subLabel.textContent = resting ? 'RESTING' : voting ? 'VOTE' : 'PAUSED'
    subLabel.className = 'tag'
    subText.textContent = resting
      ? 'Out of AI budget for today. Back at midnight UTC.'
      : voting
        ? r.suggestions.length ? `Voting on ${r.suggestions.length} idea${r.suggestions.length === 1 ? '' : 's'}. Pick one →` : 'What should the AI do next? Suggest it →'
        : 'Taking a short break'
    $('sub-step').textContent = ''
  }
  if (!voting) input.placeholder = 'Suggestions open after this round'
  else if (input.placeholder.startsWith('Suggestions open')) input.placeholder = shuffled[0]
  document.title = r.phase === 'running' ? `🔴 ${quote(r.instruction)} · Everyone's Computer` : "Everyone's Computer"
  renderSuggestions()
  tick()
}

function timer() {
  const r = round
  if (!r) return null
  if (r.phase === 'voting' && r.endsAt === -1) return null
  if (r.phase === 'voting' && !r.endsAt) return r.autoPickAt ? { end: r.autoPickAt, total: r.duration } : null
  if (r.phase === 'paused' || !r.endsAt) return null
  return { end: r.endsAt, total: r.duration }
}

function tick() {
  const el = $('countdown')
  const fill = $('bar-fill')
  const t = timer()
  if (!t) {
    el.textContent = ''
    fill.style.width = '0%'
    return
  }
  const left = Math.max(0, t.end - Date.now())
  const s = Math.ceil(left / 1000)
  el.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
  el.classList.toggle('urgent', round.phase === 'voting' && s <= 10)
  const pct = t.total ? Math.min(100, Math.max(0, 100 - (left / t.total) * 100)) : 0
  fill.style.width = `${pct}%`
  fill.classList.toggle('hot', round.phase === 'running')
}
setInterval(tick, 250)

// --- votes ------------------------------------------------------------------------

const items = new Map()

function renderSuggestions() {
  const ul = $('suggestions')
  const voting = round?.phase === 'voting'
  const list = voting ? round.suggestions : []
  const total = list.reduce((a, s) => a + s.votes, 0)
  $('vote-count').textContent = list.length ? `${list.length} idea${list.length === 1 ? '' : 's'} · ${total} vote${total === 1 ? '' : 's'}` : ''
  if (list.length === 0) {
    items.clear()
    ul.innerHTML = `<li class="empty">${voting ? 'No ideas yet. Be the first!<br>Anything goes, within reason.' : 'Voting opens again when this round ends.'}</li>`
    return
  }
  ul.querySelector('.empty')?.remove()
  const max = Math.max(1, ...list.map((s) => s.votes))
  const seen = new Set()
  list.forEach((s, i) => {
    let li = items.get(s.id)
    if (!li) {
      li = document.createElement('li')
      li.innerHTML = '<div class="fill"></div><div class="text"><div class="t"></div><div class="tags"></div></div><button class="vote" type="button"><span class="count"></span><span class="lbl"></span></button>'
      li.querySelector('.vote').onclick = () => send({ type: 'vote', suggestionId: s.id })
      items.set(s.id, li)
    }
    li.classList.toggle('voted', !!s.voted)
    li.querySelector('.fill').style.width = `${(s.votes / max) * 100}%`
    li.querySelector('.t').textContent = s.text
    li.querySelector('.count').textContent = s.votes
    li.querySelector('.lbl').textContent = s.voted ? '✓ VOTED' : 'VOTE'
    const tags = []
    if (i === 0 && s.votes > 0 && list.length > 1 && s.votes > list[1].votes) tags.push('<span class="tag tag-accent">Leading</span>')
    if (s.mine) tags.push('<span class="tag tag-violet">Yours</span>')
    li.querySelector('.tags').innerHTML = tags.join('')
    if (ul.children[i] !== li) ul.insertBefore(li, ul.children[i] ?? null)
    seen.add(s.id)
  })
  for (const [id, li] of items) {
    if (!seen.has(id)) {
      li.remove()
      items.delete(id)
    }
  }
}

// --- AI log, subtitle, click markers ------------------------------------------------

const ACTION_TAG = {
  click: ['click', 'tag-accent'],
  double_click: ['2× click', 'tag-accent'],
  drag: ['drag', 'tag-accent'],
  move: ['move', 'tag-violet'],
  scroll: ['scroll', 'tag-violet'],
  type: ['type', 'tag-sky'],
  keypress: ['key', 'tag-sky'],
  wait: ['wait', ''],
  screenshot: ['look', ''],
}

function tagFor(step) {
  if (step.kind === 'thought') return ['think', 'tag-violet']
  if (step.kind === 'note') return ['says', 'tag-accent']
  return ACTION_TAG[step.action] ?? ['do', '']
}

function tagEl([text, cls]) {
  const t = document.createElement('span')
  t.className = `tag ${cls}`
  t.textContent = text
  return t
}

function resetLog() {
  moves = 0
  $('log').innerHTML = '<li class="empty">The AI log shows up here when a round starts.</li>'
  $('moves').textContent = ''
  $('sub-step').textContent = ''
}

function addStep(step, live) {
  const log = $('log')
  log.querySelector('.empty')?.remove()
  if (step.kind === 'action') moves = Math.max(moves, step.step)
  $('moves').textContent = moves ? `${moves} move${moves === 1 ? '' : 's'}` : ''

  const li = document.createElement('li')
  li.className = step.kind
  const n = document.createElement('span')
  n.className = 'n'
  n.textContent = step.kind === 'action' ? `#${step.step}` : ''
  li.append(n, tagEl(tagFor(step)), document.createTextNode(step.text))
  log.prepend(li)
  while (log.children.length > 60) log.lastChild.remove()

  if (!live) return
  const sub = $('sub-step')
  sub.className = `sub-step ${step.kind}`
  sub.replaceChildren(tagEl(tagFor(step)), document.createTextNode(step.text))
  if (typeof step.x === 'number') marker(step)
}

const MARK_LABEL = { click: 'click', double_click: 'double click', drag: 'drop', scroll: 'scroll' }
function marker(step) {
  // The step arrives a moment before the cursor gets there on the video
  setTimeout(() => {
    const right = /right-click/.test(step.text)
    const el = document.createElement('div')
    el.className = `marker ${step.action ?? ''} ${right ? 'right' : ''}`
    el.style.left = `${step.x * 100}%`
    el.style.top = `${step.y * 100}%`
    const label = right ? 'right click' : MARK_LABEL[step.action]
    if (label) {
      const l = document.createElement('span')
      l.className = 'mlabel'
      l.textContent = label
      el.append(l)
    }
    $('markers').append(el)
    setTimeout(() => el.remove(), 1600)
  }, 450)
}

// --- result card ------------------------------------------------------------------

const OUTCOME = {
  done: ['Done', 'tag-accent'],
  timeout: ['Ran out of time', ''],
  refused: ['The AI refused', 'tag-hot'],
  error: ['Crashed', 'tag-hot'],
  skipped: ['Skipped', ''],
}
let resultTimer

function showResult(r) {
  $('result-kicker').textContent = `Round #${r.roundId} · ${OUTCOME[r.outcome]?.[0] ?? r.outcome} · ${r.steps} moves`
  $('result-summary').textContent = r.summary
  $('result-link').href = `/r/${r.roundId}`
  $('result-share').onclick = () => share(`${location.origin}/r/${r.roundId}`, `${quote(r.instruction)} on Everyone's Computer`)
  $('result').classList.remove('hidden')
  clearTimeout(resultTimer)
  resultTimer = setTimeout(hideResult, 12_000)
}

function hideResult() {
  clearTimeout(resultTimer)
  $('result').classList.add('hidden')
}

// --- history ----------------------------------------------------------------------

function ago(ts) {
  const s = Math.max(0, (Date.now() - ts) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}

function card(r) {
  const a = document.createElement('a')
  a.className = 'card-r'
  a.href = `/r/${r.roundId}`
  a.innerHTML = '<div class="thumb"><img loading="lazy" alt=""></div><div class="body"><div class="inst"></div><div class="sum"></div><div class="foot"></div></div>'
  a.querySelector('img').src = `/r/${r.roundId}/thumb.jpg`
  const status = tagEl(OUTCOME[r.outcome] ?? [r.outcome, ''])
  status.classList.add('status')
  a.querySelector('.thumb').append(status)
  a.querySelector('.inst').textContent = quote(r.instruction)
  a.querySelector('.sum').textContent = r.summary
  a.querySelector('.foot').textContent = `#${r.roundId} · ${r.steps} moves · ${ago(r.endedAt)}${r.autoPicked ? ' · AI picked' : ''}`
  return a
}

function renderHistory(list) {
  $('history').replaceChildren(...list.map(card))
}

function prependHistory(r) {
  const el = $('history')
  el.prepend(card(r))
  while (el.children.length > 20) el.lastChild.remove()
}

// --- suggest form, chips, toasts ---------------------------------------------------

function updateChars() {
  $('chars').textContent = `${input.value.length}/140`
}
input.addEventListener('input', updateChars)

let noteTimer
function note(text, cls) {
  const msg = $('suggest-msg')
  msg.textContent = text
  msg.className = cls
  clearTimeout(noteTimer)
  noteTimer = setTimeout(() => {
    msg.innerHTML = 'Press <kbd>/</kbd> to type'
    msg.className = 'muted'
  }, 4000)
}

function toast(text, cls = '') {
  const el = document.createElement('div')
  el.className = `toast ${cls}`
  el.textContent = text
  $('toasts').append(el)
  setTimeout(() => el.remove(), 3500)
}

$('suggest').addEventListener('submit', (e) => {
  e.preventDefault()
  const text = input.value.trim()
  if (text.length < 3) return note('A bit longer, please.', 'err')
  send({ type: 'suggest', text })
})

function renderChips() {
  $('chips').replaceChildren(
    ...shuffled.slice(0, 3).map((idea) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'chip'
      b.textContent = idea
      b.disabled = input.disabled
      b.onclick = () => {
        input.value = idea
        updateChars()
        input.focus()
      }
      return b
    }),
  )
}

let ideaIdx = 3
setInterval(() => {
  if (input.disabled || input.value || document.activeElement === input) return
  input.placeholder = shuffled[ideaIdx++ % shuffled.length]
}, 4000)

// --- share, fullscreen, keys ------------------------------------------------------

async function share(url = location.origin, title = "Everyone's Computer") {
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try {
      await navigator.share({ title, url })
    } catch {}
    return
  }
  try {
    await navigator.clipboard.writeText(url)
    toast('Link copied', 'ok')
  } catch {
    prompt('Copy this link', url)
  }
}
$('share').onclick = () => share()

const monitor = $('monitor')
function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen()
  else monitor.requestFullscreen?.().catch(() => {})
}
if (!monitor.requestFullscreen) $('fullscreen').classList.add('hidden')
$('fullscreen').onclick = toggleFullscreen

document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return
  const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName ?? '')
  if (e.key === '/' && !typing && !input.disabled) {
    e.preventDefault()
    input.focus()
  } else if (e.key === 'f' && !typing) {
    toggleFullscreen()
  } else if (e.key === 'Escape' && typing) {
    document.activeElement.blur()
  }
})

// --- start ------------------------------------------------------------------------

resetLog()
renderChips()
bootStart(false)
video.mode = await pickVideoMode()
connect()

// On Vercel, ping /api/wake every minute so a sleeping computer gets woken up again
setInterval(() => {
  if (SERVER) fetch('/api/wake', { cache: 'no-store' }).catch(() => {})
}, 60_000)
