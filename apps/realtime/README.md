# apps/realtime

Owns the room. Single source of truth for rounds.

- WebSocket fan-out to every viewer (suggestions, votes, round state, agent steps, viewer count)
- Anonymous identity: signed cookie + IP hash. One vote per round, 3 suggestions per minute
- Sends every suggestion to `services/moderation` before anyone sees it
- Round scheduler: voting (60s) -> running (agent, max 90s) -> cooldown (5s) -> next
- Writes round history to Postgres, live state to Redis

Stack: Node, `ws`, Redis pub/sub so it can scale past one instance.
