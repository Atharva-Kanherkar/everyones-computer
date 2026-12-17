# Architecture

Diagrams live in the Bridge note "Everyone's Computer: Architecture". This file is the text version.

## Components (v0.1, running today)

| Component | Job | Where |
|---|---|---|
| Server | Page, WebSocket room, suggestions, votes, round loop, agent, moderation, live frames, `/r/:id` pages | `apps/server` (Node, `ws`, `openai`) |
| Page | Live screen, theater and fullscreen controls, voting, activity, past rounds | `apps/web/public` |
| Shared computer | XFCE at 1440x900 (Greybird theme, Inter, branded wallpaper) + Chrome + LibreOffice + GIMP, full sudo, control server on :7070 | `services/sandbox` (Docker), `apps/vercel/sandbox` (Vercel) |
| Egress proxy | The computer's only way out: open web, ports 80/443 only, bandwidth cap | `infra/proxy` (Squid) |

The server stores round history in `data/rounds.json`, estimated daily model spend in `data/spend.json`, and screenshots in `data/rounds/<id>/{before,after,thumb}.jpg`. Docker uses the `ec-data` volume. The current vote is in memory.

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
   the model invents a task using the last five successful rounds as context. The server
   moderates it and falls back to a curated idea if the request fails, times out or repeats a
   recent task. A viewer suggestion takes priority. An empty room never starts an automatic round.
3. **Running:** `agent.ts` sends the instruction and a screenshot to the Responses API with the
   `computer` tool (`AGENT_REASONING_EFFORT=low` by default for speed). It runs each returned
   action through the control server (xdotool), sends a new screenshot (Pillow, about 60 ms),
   and repeats until the model stops, `AGENT_MAX_STEPS`, or `AGENT_MAX_SECONDS`.
   The model also gets a `preview_page` tool to save self-contained HTML in `~/Creations` on
   the desktop and open it in the browser. Each call creates a new file of at most 64 KiB.
   The next computer observation lets it inspect the preview, try interactions and revise.
   The voting panel switches to live activity during the run. Pointer actions get click markers.
   A round only starts if the desktop answers its health check.
4. **Result:** before/after screenshots saved, `/r/:id` share page with OG image, entry in Past rounds.
5. **Cooldown**, then the next vote. The computer keeps its state between rounds.

## Autonomy and limits

The agent chooses apps and tools, can use a terminal with sudo, and can open sites in the
browser. Its instructions keep projects local and rule out sign-ins, publishing, messaging and
purchases. These are instructions to the model. The separate desktop isolates the operator’s
machine and the API key. The public page streams the desktop and never runs the generated HTML.

Other controls and limitations

1. **Suggestion filter** before anyone sees a suggestion
2. **Web ports only (80/443)** in Docker, where the proxy is the only route out. The
   Vercel desktop uses a best-effort local firewall that an administrator can change.
3. **Bandwidth cap** (about 20 Mbit/s) in the Docker proxy
4. **Short blocklist** in Docker for clearly illegal targets (`infra/proxy/blocklist.txt`, fill before launch)
5. **No payment cards** on the machine
6. **Kill switch:** `scripts/admin.sh pause`, and `npm run reset-computer` for a clean machine
7. OpenAI's own safety checks: if the model asks for confirmation, the round ends (nobody is
   around to approve)

## Cost shape

Automatic picks use one extra short model request. The server records estimated spend across
restarts and checks the limit between rounds. The estimate can overshoot on the last round.
There is one agent shared by all viewers. With `gpt-6.1-terra`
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
