# Architecture

Diagrams live in the Bridge note "Everyone's Computer: Architecture". This file is the text version.

## Components (v0.1, running today)

| Component | Job | Where |
|---|---|---|
| Server | Page, WebSocket room, suggestions, votes, round loop, agent, moderation, live frames, `/r/:id` pages | `apps/server` (Node, `ws`, `openai`) |
| Page | Live screen, suggest box, votes, captions, history | `apps/web/public` |
| Shared computer | XFCE at 1440x900 (Greybird theme, Inter, branded wallpaper) + Chrome + LibreOffice + GIMP, full sudo, control server on :7070 | `services/sandbox` (Docker), `apps/vercel/sandbox` (Vercel) |
| Egress proxy | The computer's only way out: open web, ports 80/443 only, bandwidth cap | `infra/proxy` (Squid) |

State is in memory plus `data/rounds.json` and `data/rounds/<id>/{before,after,thumb}.jpg` (Docker volume `ec-data`).

## How the screen reaches viewers

The computer's control server runs one ffmpeg (`x11grab` to H.264, High profile, 15 fps,
CRF 22, a keyframe every 10 s, an access unit delimiter before every frame) and streams it
on `GET /video`. The server (`video.ts`) reads that one stream, cuts it into frames at the
delimiters, keeps the current group of pictures, and sends every frame to every viewer as a
binary WebSocket message (`[kind][Annex B]`). A new viewer gets the cached group first, so the
picture appears at once. The page decodes with WebCodecs and draws to a canvas. A viewer on a
slow link drops frames until the next keyframe instead of falling behind.

Browsers without WebCodecs H.264 ask for `?v=jpeg` and get JPEG frames twice a second.
A still screen costs under 100 kbit/s per viewer; a busy one up to a few Mbit/s.
ffmpeg uses about 10% of one core. Move to LiveKit (WebRTC) for very large audiences.

Each action step carries where it lands on screen, so the page draws a click marker there.
The control server moves the mouse along an eased path (`GLIDE_MS`) so viewers can follow it.

## A round

1. **Voting:** the 60s clock starts at the first suggestion. Suggestions are moderated
   (local rules + OpenAI moderation, fails closed). One vote per viewer (cookie), max 5 per IP.
   Suggesting votes for your own idea; a duplicate idea counts as a vote.
2. **Nobody suggests?** If people are watching and nothing comes in for `AUTOPICK_SECONDS`,
   the AI picks from a list of seed ideas.
3. **Running:** `agent.ts` sends the instruction and a screenshot to the Responses API with the
   `computer` tool (`AGENT_REASONING_EFFORT=low` by default for speed). It runs each returned
   action through the control server (xdotool), sends a new screenshot (Pillow, about 60 ms),
   and repeats until the model stops, `AGENT_MAX_STEPS`, or `AGENT_MAX_SECONDS`.
   Every action becomes a live caption and, for pointer actions, a click marker.
   A round only starts if the desktop answers its health check.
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
($1 in / $5 out per 1M tokens) each step sends one 1440x900 screenshot (1440x900 is one of
the sizes OpenAI reports strong computer-use results with). A typical round costs $0.01 to $0.05.
Most of a round's time is the model: about 3 to 5 s per call. `OPENAI_SERVICE_TIER=priority`
(fast mode) cuts that by about a third, at a per-token premium; set `PRICE_TIER_MULTIPLIER`
so the daily budget tracks it.

## Not built yet

- [ ] Per-minute request rate limit in front of the proxy (only bandwidth is capped today)
- [ ] Screen check after each round (OCR + moderation) with auto reset
- [ ] Video clips per round (today: before/after screenshots)
- [ ] LiveKit streaming for large audiences
- [ ] DeepSeek adapter
- [ ] The computer's own email and social accounts
- [x] Deploy (Vercel Sandbox, see README)
