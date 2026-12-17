// Screen frames are binary. The rest of the room protocol is in packages/protocol.
const $ = id => document.getElementById(id)
const canvas = $('video')
const ctx = canvas.getContext('2d', { alpha: false })
const jpeg = $('jpeg')
const input = $('suggest-input')
const monitor = $('monitor')
const guide = $('guide')
const cid = localStorage.getItem('ec-cid') || crypto.randomUUID()
localStorage.setItem('ec-cid', cid)

let round, ws, pending, toastTimer, wakeTimer
let server = '', retry = 500, gotFrame = false, connected = false
let rounds = [], moves = 0

function toast(text) {
  clearTimeout(toastTimer)
  $('toast').textContent = text
  toastTimer = setTimeout(() => { $('toast').textContent = '' }, 3500)
}

function status(text, live = false) {
  $('signal').classList.toggle('on', live)
  $('status').textContent = text
  $('audience').hidden = !connected
}

function onFrame() {
  if (gotFrame) return
  gotFrame = true
  clearTimeout(wakeTimer)
  $('boot').classList.add('gone')
  status('Live', true)
}

function reconnect() {
  clearTimeout(wakeTimer)
  video.needKey = true
  gotFrame = connected = false
  server = ''
  if (pending) toast('Connection lost. Check the vote before resending.')
  pending = null
  updateForm()
  status('Reconnecting…')
  setTimeout(connect, retry)
  retry = Math.min(retry * 2, 8000)
}

async function connect() {
  try {
    const res = await fetch('/api/wake', { cache: 'no-store', signal: AbortSignal.timeout(65000) })
    if (res.status !== 404) {
      if (!res.ok) throw new Error('Waking up')
      server = (await res.json()).server
      if (typeof server !== 'string') throw new Error('Server unavailable')
    }
    const q = new URLSearchParams({ cid })
    if (video.mode === 'jpeg') q.set('v', 'jpeg')
    ws = new WebSocket((server || location.origin).replace(/^http/, 'ws') + '/ws?' + q)
    ws.binaryType = 'arraybuffer'
    ws.onopen = () => {
      clearTimeout(wakeTimer)
      retry = 500
      status('Starting stream…')
      wakeTimer = setTimeout(() => {
        if (!gotFrame && video.mode === 'h264') {
          video.mode = 'jpeg'
          ws.close()
        } else if (!gotFrame) status('Waiting for the desktop…')
      }, 15000)
    }
    ws.onmessage = ev => typeof ev.data === 'string' ? handle(JSON.parse(ev.data)) : onBinary(ev.data)
    ws.onclose = reconnect
  } catch {
    reconnect()
  }
}

function send(message) {
  if (!connected || ws?.readyState !== WebSocket.OPEN) {
    toast('Reconnecting. Please try again in a moment.')
    return false
  }
  ws.send(JSON.stringify(message))
  return true
}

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
      jpeg.hidden = true
      canvas.hidden = false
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
  jpeg.hidden = false
  canvas.hidden = true
}

function handle(m) {
  switch (m.type) {
    case 'hello':
      rounds = m.history
      renderHistory()
      clearActivity()
      m.steps.forEach(step => addStep(step, false))
      break
    case 'round':
      if (connected && m.state.phase === 'running' && round?.phase !== 'running') clearActivity()
      connected = true
      round = m.state
      $('audience').hidden = false
      renderRound()
      break
    case 'step':
      addStep(m.step, true)
      break
    case 'result':
      rounds = [m.result, ...rounds].slice(0, 20)
      renderHistory()
      break
    case 'viewers':
      $('viewers').textContent = m.count + ' watching'
      break
    case 'rejected':
      pending = null
      updateForm()
      toast(m.reason)
      break
    case 'ok':
      if (m.what === 'suggested') {
        if (input.value === pending) input.value = ''
        pending = null
        updateForm()
        toast('Idea added to the vote')
      }
      break
  }
}

function renderRound() {
  const { phase, roundId, instruction, suggestions, autoPicked, endsAt } = round
  const voting = phase === 'voting'
  const resting = voting && endsAt === -1
  const picking = voting && !endsAt
  const result = phase === 'cooldown' && rounds.find(r => r.roundId === roundId)
  $('panel').dataset.phase = phase
  $('round-name').textContent = 'Round ' + roundId
  $('voting').hidden = !voting
  $('running').hidden = phase !== 'running'
  $('result').hidden = !result
  let title, hint
  if (voting) {
    title = resting ? 'Back at midnight' : 'What’s next?'
    hint = resting ? 'Today’s AI budget is used up. Keep voting for the next round at midnight UTC.'
      : picking ? 'Suggest a task for the AI. The idea with the most votes wins.'
      : 'Vote for a task or add your own. The AI will try the winning idea live.'
    renderSuggestions(suggestions)
  } else if (phase === 'paused') {
    title = 'Taking a break'
    hint = 'Voting will reopen when the computer resumes.'
  } else {
    title = instruction
    hint = phase === 'running' ? (autoPicked ? 'The AI chose this task.' : 'Chosen by viewers.') : ''
    if (result) {
      $('result-summary').textContent = result.summary
      $('result-link').href = '/r/' + roundId
      $('result-share').onclick = () => share(location.origin + '/r/' + roundId, instruction)
    }
  }
  $('phase-title').textContent = title
  $('phase-hint').textContent = hint
  $('phase-hint').hidden = !hint
  $('timer-label').textContent = voting ? (picking ? 'AI picks in' : 'Voting ends in')
    : phase === 'running' ? 'Time left' : 'Next vote in'
  document.title = phase === 'running' ? instruction + ' · Everyone’s Computer' : 'Everyone’s Computer'
  updateForm()
  tick()
}

function tick() {
  if (!round) return
  const end = round.autoPickAt || round.endsAt
  $('timing').hidden = !connected || end <= 0
  if ($('timing').hidden) return
  const left = Math.max(0, end - Date.now())
  const seconds = Math.ceil(left / 1000)
  $('countdown').textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
  $('clock').style.setProperty('--left', Math.min(100, left / round.duration * 100) + '%')
  if (!seconds) {
    $('timer-label').textContent = round.autoPickAt ? 'AI is choosing…' : round.phase === 'running' ? 'Finishing…' : 'Starting…'
    $('countdown').textContent = ''
  }
}

const ideas = [
  'Build a tiny sunset simulator',
  'Draw a cat in a spacesuit',
  'Make a website for a ghost town',
  'Design a flag for the internet',
  'Make a pixel art aquarium',
  'Find a photo of a volcano from space',
  'Build a piano for computer keys',
  'Draw a map of a fictional island',
  'Open a café for nocturnal animals',
  'Make a clock out of falling sand',
  'Turn the desktop into a postcard',
  'Write a love letter to the printer',
]
let exampleIndex = 0
function examples() {
  const list = ideas.slice(exampleIndex, exampleIndex + 3)
  exampleIndex = (exampleIndex + 3) % ideas.length
  $('examples').replaceChildren(...list.map(text => {
    const li = document.createElement('li')
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'example'
    button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 18 6 6m0 10V6h10"/></svg>'
    button.prepend(text)
    button.onclick = () => {
      input.value = text
      input.focus()
      updateForm()
    }
    li.append(button)
    return li
  }))
}
$('shuffle').onclick = examples

function renderSuggestions(list) {
  const empty = !list.length
  const ul = $('suggestions')
  $('examples').hidden = $('shuffle').hidden = !empty
  ul.hidden = empty
  $('ideas-title').textContent = empty ? 'Try an idea' : 'Up for vote'
  const total = list.reduce((n, item) => n + item.votes, 0)
  $('vote-count').textContent = empty ? '' : total + (total === 1 ? ' vote' : ' votes')
  const active = document.activeElement?.dataset.idea
  const nodes = list.map((s, i) => {
    const li = document.createElement('li')
    const button = document.createElement('button')
    button.className = 'vote'
    button.dataset.idea = s.id
    button.type = 'button'
    button.setAttribute('aria-pressed', String(!!s.voted))
    button.innerHTML = '<span class="text"></span><span class="count"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 15 7-7 7 7"/></svg></span>'
    const label = button.querySelector('.text')
    label.textContent = s.text
    const leading = i === 0 && list.length > 1 && s.votes > list[1].votes
    if (leading || s.mine) {
      const meta = document.createElement('span')
      meta.className = 'metadata'
      meta.textContent = [s.mine && 'Your idea', leading && 'Leading'].filter(Boolean).join(' · ')
      label.append(meta)
    }
    button.querySelector('.count').append(String(s.votes))
    button.setAttribute('aria-label', 'Vote for ' + s.text + ', ' + s.votes + (s.votes === 1 ? ' vote' : ' votes'))
    button.onclick = () => {
      if (!s.voted) send({ type: 'vote', suggestionId: s.id })
    }
    li.append(button)
    return li
  })
  ul.replaceChildren(...nodes)
  if (active) nodes.find(li => li.firstChild.dataset.idea === active)?.firstChild.focus({ preventScroll: true })
}

function updateForm() {
  $('chars').textContent = input.value.length + ' / 140'
  $('suggest-btn').disabled = !connected || !!pending || round?.phase !== 'voting'
  $('submit-text').textContent = pending ? 'Checking…' : !connected ? 'Connecting' : 'Suggest'
}
input.oninput = updateForm
input.onkeydown = event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    $('suggest').requestSubmit()
  }
}
$('suggest').onsubmit = event => {
  event.preventDefault()
  if (pending || round?.phase !== 'voting') return
  const text = input.value.trim()
  if (text.length < 3) {
    input.focus()
    return toast('Type at least 3 characters.')
  }
  if (send({ type: 'suggest', text })) {
    pending = input.value
    updateForm()
  }
}

function clearActivity() {
  $('log').replaceChildren()
  $('moves').textContent = ''
  moves = 0
}

function addStep(step, live) {
  const log = $('log')
  if (step.kind === 'action') {
    moves = Math.max(step.step, moves)
    $('moves').textContent = moves + (moves === 1 ? ' move' : ' moves')
  }
  const li = document.createElement('li')
  const n = document.createElement('span')
  n.className = 'n'
  n.textContent = step.kind === 'action' ? String(step.step).padStart(2, '0') : '·'
  const text = document.createElement('span')
  text.textContent = step.text.charAt(0).toUpperCase() + step.text.slice(1)
  li.append(n, text)
  log.prepend(li)
  while (log.children.length > 60) log.lastChild.remove()

  if (live && typeof step.x === 'number' && step.action !== 'move') {
    setTimeout(() => {
      const mark = document.createElement('i')
      mark.className = 'marker'
      mark.style.left = step.x * 100 + '%'
      mark.style.top = step.y * 100 + '%'
      $('markers').append(mark)
      setTimeout(() => mark.remove(), 900)
    }, 400)
  }
}

const outcomes = { timeout: 'Out of time', refused: 'Stopped', error: 'Interrupted', skipped: 'Skipped' }
function ago(ts) {
  const s = Math.max(0, (Date.now() - ts) / 1000)
  if (s < 60) return 'Just now'
  if (s < 3600) return Math.floor(s / 60) + 'm ago'
  if (s < 86400) return Math.floor(s / 3600) + 'h ago'
  return Math.floor(s / 86400) + 'd ago'
}

function renderHistory() {
  $('archive').hidden = rounds.length === 0
  const expanded = $('more').getAttribute('aria-expanded') === 'true'
  $('more').hidden = rounds.length <= 4
  $('more').textContent = expanded ? 'Show less' : 'Show all (' + rounds.length + ')'
  $('history').replaceChildren(...rounds.slice(0, expanded ? rounds.length : 4).map(r => {
    const li = document.createElement('li')
    const a = document.createElement('a')
    a.href = '/r/' + r.roundId
    a.innerHTML = '<img loading="lazy" alt=""><div><div class="task"></div><div class="metadata"></div></div><time class="when"></time><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19 19 5M6 5h13v13"/></svg>'
    const thumb = a.querySelector('img')
    thumb.onerror = () => { thumb.onerror = null; thumb.src = '/meadow.png' }
    thumb.src = a.href + '/thumb.jpg'
    a.querySelector('.task').textContent = r.instruction
    a.querySelector('.metadata').textContent = ['Round ' + r.roundId, r.autoPicked ? 'AI pick' : 'Viewer pick', outcomes[r.outcome]].filter(Boolean).join(' · ')
    a.querySelector('time').dateTime = new Date(r.endedAt).toISOString()
    a.querySelector('time').textContent = ago(r.endedAt)
    li.append(a)
    return li
  }))
}
$('more').onclick = () => {
  $('more').setAttribute('aria-expanded', String($('more').getAttribute('aria-expanded') !== 'true'))
  renderHistory()
}

async function share(url = location.origin, title = 'Everyone’s Computer') {
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try {
      return await navigator.share({ title, url })
    } catch (e) {
      if (e.name === 'AbortError') return
    }
  }
  try {
    await navigator.clipboard.writeText(url)
    toast('Link copied')
  } catch {
    prompt('Copy this link', url)
  }
}
$('share').onclick = () => share()
$('help').onclick = () => guide.showModal()
$('dismiss').onclick = () => guide.close()
guide.onclick = event => {
  if (event.target !== guide) return
  const { left, right, top, bottom } = guide.getBoundingClientRect()
  if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) guide.close()
}

function toggleWide() {
  const wide = $('room').classList.toggle('theater')
  $('wide').setAttribute('aria-pressed', String(wide))
}
function updateFullscreen() {
  const expanded = document.fullscreenElement || monitor.classList.contains('expanded')
  $('fullscreen').setAttribute('aria-label', expanded ? 'Exit full screen' : 'Full screen')
  $('fullscreen').title = expanded ? 'Exit full screen (F)' : 'Full screen (F)'

}
async function toggleFullscreen() {
  if (document.fullscreenElement) return document.exitFullscreen()
  if (!monitor.classList.contains('expanded') && monitor.requestFullscreen && document.fullscreenEnabled) {
    try { return await monitor.requestFullscreen() } catch {}
  }
  monitor.classList.toggle('expanded')
  updateFullscreen()
}
document.onfullscreenchange = updateFullscreen
$('fullscreen').onclick = toggleFullscreen
$('wide').onclick = toggleWide
document.addEventListener('keydown', event => {
  if (event.metaKey || event.ctrlKey || event.altKey || event.repeat || guide.open) return
  if (event.target === input) {
    if (event.key === 'Escape') input.blur()
    return
  }
  if (event.key === 'f' || (event.key === 'Escape' && monitor.classList.contains('expanded'))) toggleFullscreen()
  else if (event.key === 't' && $('wide').offsetWidth) toggleWide()
  else if (event.key === '/' && !$('voting').hidden && !document.fullscreenElement && !monitor.classList.contains('expanded')) {
    event.preventDefault()
    input.focus()
  }
})

examples()
updateForm()
wakeTimer = setTimeout(() => status('Waking the computer…'), 1600)
video.mode = await pickVideoMode()
connect()
setInterval(tick, 250)
setInterval(() => {
  if (server) fetch('/api/wake', { cache: 'no-store' }).catch(() => {})
  document.querySelectorAll('.when').forEach(time => { time.textContent = ago(Date.parse(time.dateTime)) })
}, 60_000)
