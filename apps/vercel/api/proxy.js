import { wake } from '../lib/sandboxes.mjs'

// Serves share pages (/r/:id), their images, /live.jpg and /api/rounds from the server
// sandbox, so share links stay on the vercel.app domain.
const ALLOWED = /^\/(r\/\d+(\/(before|after|thumb)\.jpg)?|live\.jpg|api\/rounds)$/

export async function GET(request) {
  const url = new URL(request.url)
  const path = url.searchParams.get('path') ?? ''
  if (!ALLOWED.test(path)) return new Response('not found', { status: 404 })
  try {
    const server = await wake()
    const res = await fetch(server + path, {
      headers: { 'x-ec-public-host': url.host, 'x-forwarded-proto': 'https' },
    })
    const immutable = /\/(before|after|thumb)\.jpg$/.test(path) && res.ok
    return new Response(res.body, {
      status: res.status,
      headers: {
        'content-type': res.headers.get('content-type') ?? 'text/plain',
        'cache-control': immutable ? 'public, max-age=31536000, s-maxage=31536000, immutable' : 'no-store',
      },
    })
  } catch (err) {
    console.error('[proxy]', err)
    return new Response('The computer is waking up. Refresh in a few seconds.', { status: 503 })
  }
}
