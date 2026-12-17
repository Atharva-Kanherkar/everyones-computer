# Everyone's Computer

One real computer, run by an AI, livestreamed at a public link.
Anyone can suggest what it does next. The crowd votes. The AI does the winning
instruction live, on screen. No signup.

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
