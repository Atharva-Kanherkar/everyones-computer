# Architecture

Diagrams live in the Bridge note "Everyone's Computer: Architecture". This file is the text version.

## Components (v0.1, running today)

| Component | Job | Where |
|---|---|---|
| Server | Page, WebSocket room, suggestions, votes, round loop, agent, moderation, live frames, `/r/:id` pages | `apps/server` (Node, `ws`, `openai`) |
| Page | Live screen, suggest box, votes, captions, history | `apps/web/public` |
| Shared computer | Debian + XFCE + Chromium + LibreOffice + GIMP, full sudo, control server on :7070 | `services/sandbox` |
| Egress proxy | The computer's only way out: open web, ports 80/443 only, bandwidth cap | `infra/proxy` (Squid) |

State is in memory plus `data/rounds.json` and `data/rounds/<id>/{before,after}.jpg` (Docker volume `ec-data`).

## How the screen reaches viewers

The server grabs a JPEG from the computer's control server (`/frame`) `FPS` times a second
and pushes it to every open WebSocket as a binary message. Slow viewers skip frames instead
of queueing. Fine for hundreds of viewers; move to LiveKit (WebRTC) for big launches.

## A round

1. **Voting:** the 60s clock starts at the first suggestion. Suggestions are moderated
   (local rules + OpenAI moderation, fails closed). One vote per viewer (cookie), max 5 per IP.
   Suggesting votes for your own idea; a duplicate idea counts as a vote.
2. **Nobody suggests?** If people are watching and nothing comes in for `AUTOPICK_SECONDS`,
   the AI picks from a list of seed ideas.
3. **Running:** `agent.ts` sends the instruction and a screenshot to the Responses API with the
   `computer` tool. It runs each returned action through the control server (xdotool), sends a
   new screenshot, and repeats until the model stops, `AGENT_MAX_STEPS`, or `AGENT_MAX_SECONDS`.
   Every action becomes a live caption.
4. **Result:** before/after screenshots saved, `/r/:id` share page with OG image, history card.
5. **Cooldown**, then the next vote. The computer keeps its state between rounds.

## Autonomy and limits

Inside the machine the AI has full control: any site, any app, terminal, sudo, installs,
signing up for accounts. "Sandbox" means isolated from the operator's machine and keys.

Limits outside the machine, all verified:

1. **Suggestion filter** before anyone sees a suggestion
2. **Web ports only (80/443):** the sandbox network is internal; the proxy is the only route out,
   so `sudo` cannot get around it. Ports 25 (mail) and 22 (SSH) are refused
3. **Bandwidth cap** (about 20 Mbit/s) in the proxy
4. **Short blocklist** for clearly illegal targets (`infra/proxy/blocklist.txt`, fill before launch)
5. **No payment cards** on the machine
6. **Kill switch:** `scripts/admin.sh pause`, and `npm run reset-computer` for a clean machine
7. OpenAI's own safety checks: if the model asks for confirmation, the round ends (nobody is
   around to approve)

## Cost shape

One agent for everyone: model cost scales with rounds, not viewers. With `gpt-6.1-terra`
($1 in / $5 out per 1M tokens) each step sends one 1280x800 screenshot.

## Not built yet

- [ ] Per-minute request rate limit in front of the proxy (only bandwidth is capped today)
- [ ] Screen check after each round (OCR + moderation) with auto reset
- [ ] Video clips per round (today: before/after screenshots)
- [ ] LiveKit streaming for large audiences
- [ ] DeepSeek adapter
- [ ] The computer's own email and social accounts
- [ ] Deploy (needs a host that runs Docker with a 2 GB shm and about 4 GB RAM)
