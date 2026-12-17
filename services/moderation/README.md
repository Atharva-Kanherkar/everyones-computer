# services/moderation

Checks every suggestion before it enters the vote list.

1. Fast blocklist and regex pass (slurs, doxxing patterns, URLs to blocked domains)
2. Small model classifier: harmful, illegal, sexual, harassment, real-person targeting
3. Returns `allow` or `reject` with a short reason

Also runs a cheap screen check after each round: OCR the final screenshot and
auto-reset the sandbox if something unacceptable is on screen.
