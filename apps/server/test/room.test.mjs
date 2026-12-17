import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'
import { config } from '../src/config.ts'
import { chooseIdea, recentWork } from '../src/ideas.ts'
import { Room } from '../src/room.ts'
import { sandbox } from '../src/sandbox.ts'

config.agentMode = 'mock'
config.autoPickSeconds = 1
config.voteSeconds = 60

test('recent work includes only the last five finished tasks', () => {
  const history = Array.from({ length: 8 }, (_, i) => ({
    instruction: String(i), outcome: i === 6 ? 'error' : 'done', summary: 'result',
  }))
  assert.deepEqual(recentWork(history).map(r => r.task), ['2', '3', '4', '5', '7'])
})

test('the offline picker avoids recent repeats', async () => {
  const history = []
  for (let i = 0; i < 8; i++) {
    const { text, costUsd } = await chooseIdea(history, new AbortController().signal)
    assert.equal(costUsd, 0)
    assert.ok(text && text.length <= config.maxSuggestionLength)
    assert.ok(!history.some(r => r.instruction === text))
    history.push({ instruction: text })
  }
})

async function roomFixture(t, atCap = false) {
  const folder = await mkdtemp(join(tmpdir(), 'ec-room-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  config.dataDir = folder
  if (atCap) await writeFile(join(folder, 'spend.json'), JSON.stringify({
    day: new Date().toISOString().slice(0, 10), usd: config.dailyBudgetUsd,
  }))
  const ready = Promise.withResolvers()
  const health = t.mock.method(sandbox, 'healthy', () => ready.promise)
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: Date.now() })
  const messages = []
  const viewer = { clientId: 'test-viewer', ip: '127.0.0.1', send: m => messages.push(m) }
  const room = new Room()
  await room.start()
  t.mock.timers.tick(2000)
  assert.equal(health.mock.callCount(), 0, 'no viewers, no auto-pick')
  room.join(viewer)
  t.mock.timers.tick(1000)
  return { room, viewer, messages, ready, health }
}

test('a viewer idea wins the race with a slow desktop health check', async t => {
  const { room, viewer, messages, ready, health } = await roomFixture(t)
  assert.equal(health.mock.callCount(), 1)
  await room.suggest(viewer, 'Paint a galaxy')
  ready.resolve(true)
  await flush()
  t.mock.timers.tick(300)
  const states = messages.filter(m => m.type === 'round').map(m => m.state)
  assert.ok(states.every(s => s.phase === 'voting'))
  assert.equal(states.at(-1).suggestions[0].text, 'Paint a galaxy')
  assert.equal(states.at(-1).suggestions[0].votes, 1)
})

test('losing the last viewer cancels the pending automatic round', async t => {
  const { room, viewer, ready, health } = await roomFixture(t)
  assert.equal(health.mock.callCount(), 1)
  room.leave(viewer)
  ready.resolve(true)
  await flush()
  const messages = []
  room.join({ ...viewer, send: m => messages.push(m) })
  assert.equal(messages.find(m => m.type === 'round').state.phase, 'voting')
})

test('a restarted room respects today’s saved spending limit', async t => {
  const { messages, health } = await roomFixture(t, true)
  assert.equal(health.mock.callCount(), 0)
  assert.equal(messages.find(m => m.type === 'round').state.endsAt, -1)
})
