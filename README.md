# Everyone's Computer

One real computer, run by an AI, livestreamed at a public link.
Anyone can suggest what it does next. The crowd votes every 60 seconds.
The AI does the winning instruction live, on screen. No signup.

## Layout

| Path | What it is |
|---|---|
| `apps/web` | Public page: live video, suggest box, votes, captions, round permalinks |
| `apps/realtime` | WebSocket server and round scheduler |
| `services/agent` | Screenshot, ask the model, act, repeat |
| `services/moderation` | Filters suggestions and checks the screen after each round |
| `services/sandbox` | The shared Linux desktop |
| `packages/protocol` | Message types shared by all of the above |
| `infra` | docker compose, egress proxy and blocklist |
| `docs/ARCHITECTURE.md` | How it fits together |

## Run locally

```bash
cp .env.example .env   # add DEEPSEEK_API_KEY and LiveKit keys
pnpm dev
```

Status: scaffold. See `docs/ARCHITECTURE.md` for the build plan.
