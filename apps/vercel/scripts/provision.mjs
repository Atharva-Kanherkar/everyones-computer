// Creates (first run) or updates the two sandboxes, then starts them.
//   node --env-file=.env.local --env-file=.env.deploy scripts/provision.mjs [--update-server]
import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Sandbox } from '@vercel/sandbox'
import { CONTROL_PORT, DESKTOP, SERVER, SERVER_PORT, ensureDesktop, ensureServer } from '../lib/sandboxes.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '../../..')
const SESSION = 45 * 60_000 // Hobby maximum
const log = (...a) => console.log('[provision]', ...a)

async function files(dir) {
  const out = []
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.name === 'node_modules') continue
    if (e.isDirectory()) out.push(...(await files(p)))
    else out.push(p)
  }
  return out
}

async function upload(sbx, localPaths, remoteRoot) {
  const list = []
  for (const p of localPaths) {
    list.push({ path: path.posix.join(remoteRoot, path.relative(repo, p)), content: await readFile(p) })
  }
  await sbx.writeFiles(list)
  log(`uploaded ${list.length} files to ${sbx.name}`)
}

async function run(sbx, cmd, args, opts = {}) {
  const r = await sbx.runCommand({ cmd, args, stdout: process.stdout, stderr: process.stderr, ...opts })
  if (r.exitCode !== 0) throw new Error(`${cmd} ${args.join(' ')} failed (${r.exitCode})`)
}

const ec = (f) => path.join(repo, 'apps/vercel/sandbox', f)

async function desktopFiles(sbx) {
  await sbx.writeFiles([
    { path: '/vercel/sandbox/ec/meadow.png', content: await readFile(path.join(repo, 'apps/web/public/meadow.png')) },
    { path: '/vercel/sandbox/ec/control.py', content: await readFile(path.join(repo, 'services/sandbox/rootfs/opt/ec/control.py')) },
    { path: '/vercel/sandbox/ec/desktop-look.sh', content: await readFile(path.join(repo, 'services/sandbox/rootfs/opt/ec/desktop-look.sh')) },
    { path: '/vercel/sandbox/ec/start-desktop.sh', content: await readFile(ec('start-desktop.sh')) },
    { path: '/vercel/sandbox/ec/setup-desktop.sh', content: await readFile(ec('setup-desktop.sh')) },
  ])
}

async function serverFiles(sbx) {
  const paths = [
    path.join(repo, 'apps/server/package.json'),
    path.join(repo, 'apps/server/package-lock.json'),
    ...(await files(path.join(repo, 'apps/server/src'))),
    ...(await files(path.join(repo, 'packages/protocol/src'))),
    ...(await files(path.join(repo, 'apps/web/public'))),
  ]
  await upload(sbx, paths, '/vercel/sandbox/app')
  await sbx.writeFiles([{ path: '/vercel/sandbox/ec/start-server.sh', content: await readFile(ec('start-server.sh')) }])
  await run(sbx, 'npm', ['ci', '--omit=dev', '--no-audit', '--no-fund'], { cwd: '/vercel/sandbox/app/apps/server' })
}

const common = { timeout: SESSION, persistent: true, snapshotExpiration: 0, keepLastSnapshots: { count: 1 } }

log('desktop: get or create (first time installs the desktop, takes a few minutes)')
const desktop = await Sandbox.getOrCreate({
  name: DESKTOP,
  ports: [CONTROL_PORT],
  resources: { vcpus: 4 }, // Hobby maximum: snappier apps, and room for the video encoder
  ...common,
  onCreate: async (sbx) => {
    await desktopFiles(sbx)
    await run(sbx, 'bash', ['/vercel/sandbox/ec/setup-desktop.sh'], { sudo: true })
  },
})
await desktopFiles(desktop) // keep scripts current

log('server: get or create')
const server = await Sandbox.getOrCreate({
  name: SERVER,
  ports: [SERVER_PORT],
  resources: { vcpus: 2 },
  ...common,
  onCreate: serverFiles,
})
if (process.argv.includes('--update-server')) {
  await serverFiles(server)
  await server.runCommand('bash', ['-c', 'pkill -f "node src/main.ts" || true'])
  log('server code updated; restarting')
}

if (process.argv.includes('--restart-desktop')) {
  await desktop.runCommand('bash', ['-c', 'pkill -f /vercel/sandbox/ec/control.py || true'])
  log('desktop restarting')
}
const desktopUrl = await ensureDesktop()
log('desktop up:', desktopUrl)
const serverUrl = await ensureServer(desktopUrl)
log('server up:', serverUrl)
