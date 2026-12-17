import { wake } from '../lib/sandboxes.mjs'

// Called by the page on load and every minute: wakes the computer and server if asleep.
export async function GET() {
  try {
    const server = await wake()
    return Response.json({ server }, { headers: { 'cache-control': 'no-store' } })
  } catch (err) {
    console.error('[wake]', err)
    return Response.json({ error: 'waking up, try again' }, { status: 503 })
  }
}
