# Everyone's Computer

One real computer, run by an AI, livestreamed at a public link.
Anyone can suggest what it does next. The crowd votes. The AI does the winning
instruction live, on screen. No signup.

When viewers leave the choice open for 45 seconds, the AI invents a task using recent rounds.
It can make local webpages, games and drawings, open them in the shared browser, and test its work.
Press `/` to suggest, `T` for theater mode or `F` for fullscreen.

## Run it

Needs Docker.

```bash
cp .env.example .env        # set OPENAI_API_KEY (or AGENT_MODE=mock to test without AI)
npm run up                  # builds and starts everything
open http://localhost:3000
```

First build takes a few minutes (the shared computer image is about 3 GB).

| Command | What it does |
|---|---|
| `npm run up` | Build and start (server, shared computer, proxy) |
| `npm run check` | Type-check the server |
| `cd apps/server && node --test test/room.test.mjs` | Test round selection and the daily limit without a model key |
| `npm run logs` | Follow server logs (rounds, errors) |
| `npm run down` | Stop everything |
| `npm run reset-computer` | Throw away the shared computer and boot a clean one |
| `scripts/admin.sh pause\|resume\|skip` | Kill switch, resume, skip the current round |

## What's in the box

| Path | What it is |
|---|---|
| `apps/server` | Node server: page, WebSocket room, rounds, agent loop, moderation, live frames |
| `apps/web/public` | The page (plain HTML/CSS/JS, no build step) |
| `services/sandbox` | The shared computer: Debian + XFCE + Chromium, full sudo, control server |
| `infra` | docker compose, egress proxy and blocklist |
| `packages/protocol` | Message types between page and server |
| `docs/ARCHITECTURE.md` | How it fits together |

## Switching to DeepSeek later

The agent uses the OpenAI Responses API `computer` tool (`apps/server/src/agent.ts`).
To swap models, change `OPENAI_MODEL`, or point `OPENAI_BASE_URL` at a compatible
endpoint. A DeepSeek adapter goes next to `runOpenAI` in `agent.ts`.

## Deploy on Vercel (live at https://everyones-computer.vercel.app)

`apps/vercel` is the Vercel project: the page, `api/wake` and `api/proxy`. The shared computer
and the server each run in a persistent [Vercel Sandbox](https://vercel.com/docs/vercel-sandbox)
(`ec-desktop`, `ec-server`). Opening the page calls `/api/wake`, which resumes both if they are
asleep. On the Hobby plan a sandbox session lasts at most 45 minutes; the page reconnects and
wakes it again (files and round history persist, open windows do not).
The desktop runs at 1440x900 on 4 vCPUs and streams H.264 to the server, which relays it to viewers.

```bash
cd apps/vercel
vercel env pull .env.local                 # OIDC token for the Sandbox SDK
# .env.deploy: OPENAI_API_KEY, CONTROL_TOKEN, ADMIN_TOKEN, DAILY_BUDGET_USD (same values as the Vercel env vars)
node --env-file=.env.local --env-file=.env.deploy scripts/provision.mjs                  # first time / start
node --env-file=.env.local --env-file=.env.deploy scripts/provision.mjs --update-server  # ship server changes
node --env-file=.env.local --env-file=.env.deploy scripts/provision.mjs --restart-desktop
sh scripts/sync-web.sh && vercel deploy --prod                                            # ship page changes
node --env-file=.env.local scripts/exec.mjs ec-desktop 'tail /tmp/control.log'            # run a command in a sandbox
```

Spend cap: rounds pause for the rest of the UTC day once model spend passes `DAILY_BUDGET_USD` (default $5).
