# apps/web

The public page. No signup.

- Live video of the shared computer (LiveKit viewer, about 1s delay)
- "What should it do next?" box (140 chars) and the live vote list
- Countdown for the current phase
- Live captions of each agent step ("clicking Firefox...")
- `/r/:roundId` permalink per round: clip, instruction, summary, OG image. This is the share loop.

Stack: Next.js, LiveKit client, one WebSocket to `apps/realtime`. Messages: `@ec/protocol`.
