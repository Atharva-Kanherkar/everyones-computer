// Everyone's Computer: the live page. Plain JS, no build step.
// Messages are documented in packages/protocol/src/index.ts.

const $ = (id) => document.getElementById(id)
const screen = $('screen')
const offline = $('offline')
const captions = $('captions')
const input = $('suggest-input')
const msg = $('suggest-msg')

let ws
let round = null
let lastFrameUrl
let retry = 500

function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws'
  ws = new WebSocket(`${proto}://${location.host}/ws`)
  ws.binaryType = 'blob'
  ws.onopen = () => { retry = 500 }
  ws.onmessage = (ev) => {
    if (ev.data instanceof Blob) return showFrame(ev.data)
    handle(JSON.parse(ev.data))
  }
  ws.onclose = () => {
    offline.textContent = 'Reconnecting…'
    offline.classList.remove('hidden')
    setTimeout(connect, retry)
    retry = Math.min(retry * 2, 8000)
  }
}

function showFrame(blob) {
  const url = URL.createObjectURL(blob)
  screen.onload = () => { if (lastFrameUrl) URL.revokeObjectURL(lastFrameUrl); lastFrameUrl = url }
  screen.src = url
  offline.classList.add('hidden')
}

function send(m) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m))
}

function handle(m) {
  switch (m.type) {
    case 'hello':
      renderHistory(m.history)
      captions.innerHTML = ''
      m.steps.forEach(addCaption)
      break
    case 'round':
      if (round && round.roundId !== m.state.roundId && m.state.phase === 'running') captions.innerHTML = ''
      round = m.state
      renderRound()
      break
    case 'step':
      addCaption(m.step)
      break
    case 'result':
      addCaption({ kind: 'note', text: `✔ ${m.result.summary}`, step: '' })
      prependHistory(m.result)
      break
    case 'viewers':
      $('viewers').textContent = m.count
      break
    case 'rejected':
      flash(m.reason, 'err')
      break
    case 'ok':
      if (m.what === 'suggested') { input.value = ''; updateChars(); flash('Added. Your vote is on it.', 'ok') }
      break
  }
}

// --- round ----------------------------------------------------------------

function renderRound() {
  const r = round
  const label = $('phase-label'), hint = $('phase-hint')
  const nowbar = $('nowbar'), nowText = $('now-text')
  const form = $('suggest')
  const voting = r.phase === 'voting'
  form.querySelector('button').disabled = !voting
  input.disabled = !voting

  if (r.phase === 'voting') {
    label.textContent = `Vote · round #${r.roundId}`
    hint.textContent = r.endsAt
      ? 'Most votes wins. Then the AI does it, live.'
      : 'Waiting for the first idea. Suggest something!'
    nowbar.classList.add('hidden')
  } else if (r.phase === 'running') {
    label.textContent = `Live · round #${r.roundId}`
    hint.textContent = r.autoPicked ? 'Nobody suggested anything, so the AI picked.' : 'The crowd picked this. Watch it go.'
    nowText.textContent = r.instruction
    nowbar.querySelector('.label').textContent = 'NOW'
    nowbar.classList.remove('hidden')
  } else if (r.phase === 'cooldown') {
    label.textContent = `Round #${r.roundId} done`
    nowbar.querySelector('.label').textContent = 'JUST DID'
    hint.textContent = 'Next vote opens in a moment.'
  } else {
    label.textContent = 'Paused'
    hint.textContent = 'The computer is taking a break. Back soon.'
    nowbar.classList.add('hidden')
  }
  renderSuggestions()
  tick()
}

function renderSuggestions() {
  const ul = $('suggestions')
  ul.innerHTML = ''
  if (!round || round.phase !== 'voting') return
  if (round.suggestions.length === 0) {
    ul.innerHTML = '<li class="empty">No ideas yet. Be the first.</li>'
    return
  }
  for (const s of round.suggestions) {
    const li = document.createElement('li')
    if (s.voted) li.className = 'voted'
    const text = document.createElement('div')
    text.className = 'text'
    text.textContent = s.text
    if (s.mine) text.insertAdjacentHTML('beforeend', '<span class="mine">yours</span>')
    const btn = document.createElement('button')
    btn.className = 'vote'
    btn.innerHTML = `<span class="count">${s.votes}</span><span class="lbl">${s.voted ? 'VOTED' : 'VOTE'}</span>`
    btn.onclick = () => send({ type: 'vote', suggestionId: s.id })
    li.append(text, btn)
    ul.append(li)
  }
}

function tick() {
  const el = $('countdown')
  if (!round) return
  if (round.phase === 'voting' && !round.endsAt) { el.textContent = '—'; return }
  if (!round.endsAt || round.phase === 'paused') { el.textContent = ''; return }
  const s = Math.max(0, Math.ceil((round.endsAt - Date.now()) / 1000))
  el.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
setInterval(tick, 250)

// --- captions -------------------------------------------------------------

function addCaption(step) {
  const li = document.createElement('li')
  li.className = step.kind
  const n = document.createElement('span')
  n.className = 'n'
  n.textContent = step.kind === 'action' ? `#${step.step}` : step.kind === 'thought' ? '💭' : '•'
  li.append(n, document.createTextNode(step.text))
  captions.prepend(li)
  while (captions.children.length > 40) captions.lastChild.remove()
}

// --- history --------------------------------------------------------------

function card(r) {
  const a = document.createElement('a')
  a.className = 'card'
  a.href = `/r/${r.roundId}`
  a.innerHTML = `<img loading="lazy" alt="">
    <div class="body"><div class="inst"></div><div class="sum"></div><div class="tag"></div></div>`
  a.querySelector('img').src = `/r/${r.roundId}/after.jpg`
  a.querySelector('.inst').textContent = `“${r.instruction}”`
  a.querySelector('.sum').textContent = r.summary
  a.querySelector('.tag').textContent = `#${r.roundId} · ${r.steps} moves${r.autoPicked ? ' · AI picked' : ''}`
  return a
}

function renderHistory(list) {
  const el = $('history')
  el.innerHTML = ''
  list.forEach((r) => el.append(card(r)))
}

function prependHistory(r) {
  const el = $('history')
  el.prepend(card(r))
  while (el.children.length > 20) el.lastChild.remove()
}

// --- suggest form ---------------------------------------------------------

function updateChars() { $('chars').textContent = `${input.value.length}/140` }
input.addEventListener('input', updateChars)

let flashTimer
function flash(text, cls) {
  msg.textContent = text
  msg.className = cls
  clearTimeout(flashTimer)
  flashTimer = setTimeout(() => { msg.textContent = ''; msg.className = '' }, 4000)
}

$('suggest').addEventListener('submit', (e) => {
  e.preventDefault()
  const text = input.value.trim()
  if (text.length < 3) return flash('A bit longer, please.', 'err')
  send({ type: 'suggest', text })
})

connect()
