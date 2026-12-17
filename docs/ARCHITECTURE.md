# Architecture

Diagrams live in the Bridge note "Everyone's Computer: Architecture". This file is the text version.

## Components

| Component | Job | Stack |
|---|---|---|
| Web (`apps/web`) | Viewer page, suggest box, votes, captions, `/r/:id` permalinks | Next.js, LiveKit client |
| Realtime (`apps/realtime`) | Room state, votes, rate limits, round scheduler | Node, ws, Redis pub/sub |
| Moderation (`services/moderation`) | Filter suggestions; OCR screen check after each round | Blocklist + small classifier |
| Agent (`services/agent`) | Screenshot, model, action guard, xdotool, repeat | Python, DeepSeek V4.1 Flash |
| Sandbox (`services/sandbox`) | Shared Linux desktop on a virtual display | Debian, XFCE, Xvfb |
| Streamer | Desktop video to every viewer | LiveKit ingress (WebRTC) |
| Egress proxy (`infra/proxy`) | Only way out to the internet; blocks sign-in, pay, mail, social | Squid |
| Storage | Live state, round history, clips | Redis, Postgres, R2 |

## A round

1. **Voting (60s):** viewers suggest (moderated first) and vote. One vote per person per round.
2. **Winner:** highest votes. Ties go to the earliest suggestion.
3. **Running (max 90s, 25 steps):** agent loop drives the desktop. Every step is streamed as a caption.
4. **Result:** clip of the round saved to R2, permalink `/r/:id` created with OG image.
5. **Cooldown (5s):** result card shown, then the next vote opens.

## Safety layers

1. Suggestion moderation before anyone sees it
2. Action guard on every agent step (no password fields, no destructive commands)
3. Sandbox has no accounts, no saved passwords, no mail client
4. Network: sandbox can only reach the egress proxy; blocklist + 64 KB upload cap
5. Screen check after each round, auto reset on flag
6. Clean snapshot every 6 hours, plus an admin kill switch

## Cost shape

There is one agent for everyone, so model cost scales with **rounds**, not viewers
(about 60 rounds an hour, at most 25 model calls each). Viewers only cost video bandwidth.

## Build plan

- [ ] Sandbox image boots, screenshot + xdotool work
- [ ] Agent loop finishes a single instruction end to end
- [ ] Realtime server: suggest, vote, round timer
- [ ] Web page: video + vote UI + captions
- [ ] Moderation + action guard + proxy blocklist
- [ ] Clip recording and `/r/:id` permalinks
- [ ] Load test with 1k fake viewers, then launch
