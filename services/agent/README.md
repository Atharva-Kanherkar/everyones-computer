# services/agent

Runs the winning instruction on the shared computer, with full autonomy.

Loop, per round:
1. Screenshot the computer (`scrot`)
2. Send screenshot + instruction + last steps to DeepSeek V4.1 Flash
3. Get back one action (click, type, key, scroll, wait, done)
4. Run it with `xdotool`
5. Publish the step to `apps/realtime` as a live caption
6. Stop on `done`, 40 steps, or 3 minutes

No action guard on what it does inside the machine: it can open any app, use the
terminal, sudo, install software, browse anywhere, sign up for things and post from
its own accounts. If it wrecks itself, that is content; the machine resets.

The only hard stops are outside the machine: web ports only, a rate limit, a short
illegal-content blocklist, and no payment cards.

Stack: Python, DeepSeek API first (swap to self-hosted open weights later).
