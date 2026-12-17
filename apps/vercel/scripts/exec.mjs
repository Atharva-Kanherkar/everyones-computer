// Runs a shell command in one of the sandboxes (resumes it if stopped).
//   node --env-file=.env.local scripts/exec.mjs ec-desktop [--sudo] 'command'
import { Sandbox } from '@vercel/sandbox'

const [name, ...rest] = process.argv.slice(2)
const sudo = rest[0] === '--sudo'
const cmd = (sudo ? rest.slice(1) : rest).join(' ')
const sbx = await Sandbox.get({ name })
const r = await sbx.runCommand({ cmd: 'bash', args: ['-lc', cmd], sudo, stdout: process.stdout, stderr: process.stderr })
process.exit(r.exitCode ?? 0)
