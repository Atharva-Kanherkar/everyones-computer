# Architecture

Diagrams live in the Bridge note "Everyone's Computer: Architecture". This file is the text version.

## Components

| Component | Job | Stack |
|---|---|---|
| Web (`apps/web`) | Viewer page, suggest box, votes, captions, `/r/:id` permalinks | Next.js, LiveKit client |
| Realtime (`apps/realtime`) | Room state, votes, rate limits, round scheduler | Node, ws, Redis pub/sub |
| Moderation (`services/moderation`) | Filter suggestions; OCR screen check after each round | Blocklist + small classifier |
| Agent (`services/agent`) | Screenshot, model, xdotool, repeat. Full autonomy | Python, DeepSeek V4.1 Flash |
| Sandbox (`services/sandbox`) | Full Linux desktop, sudo, browsers, own accounts | Debian, XFCE, Xvfb |
| Streamer | Desktop video to every viewer | LiveKit ingress (WebRTC) |
| Egress proxy (`infra/proxy`) | Only way out: open web, web ports only, rate limited | Squid |
| Storage | Live state, round history, clips | Redis, Postgres, R2 |

## A round

1. **Voting (60s):** viewers suggest (moderated first) and vote. One vote per person per round.
2. **Winner:** highest votes. Ties go to the earliest suggestion.
3. **Running (max 3 min, 40 steps):** agent loop drives the desktop. Every step is streamed as a caption.
4. **Result:** clip of the round saved to R2, permalink `/r/:id` created with OG image.
5. **Cooldown (5s):** result card shown, then the next vote opens.

## Autonomy and limits

Inside the machine the AI has full control: any site, any app, terminal, sudo,
installs, signing up for accounts, posting from its own accounts. "Sandbox" means
isolated from the operator's machine and keys, not restricted.

Hard limits sit outside the machine and protect the operator:

1. **Suggestion filter:** illegal content and targeting real people never reach the vote
2. **Web ports only (80/443):** no SMTP spam, no SSH or port scanning. Enforced by the
   network (the sandbox network is internal; the proxy is the only route out), so sudo
   inside the machine cannot get around it
3. **Rate limit:** bandwidth and requests per minute capped, so it cannot flood a site
4. **Short blocklist:** only clearly illegal or abusive targets
5. **No real money:** no payment cards on the machine
6. **Screen check + reset:** auto reset on flag, plus an admin kill switch

## Cost shape

There is one agent for everyone, so model cost scales with **rounds**, not viewers
(about 20 to 60 rounds an hour, at most 40 model calls each). Viewers only cost video bandwidth.

## Build plan

- [ ] Sandbox image boots, screenshot + xdotool work
- [ ] Agent loop finishes a single instruction end to end
- [ ] Realtime server: suggest, vote, round timer
- [ ] Web page: video + vote UI + captions
- [ ] Suggestion filter, proxy limits, screen check
- [ ] Clip recording and `/r/:id` permalinks
- [ ] Load test with 1k fake viewers, then launch
