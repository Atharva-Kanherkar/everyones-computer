# services/agent

Runs the winning instruction on the shared computer.

Loop, per round:
1. Screenshot the sandbox (`scrot`)
2. Send screenshot + instruction + last steps to DeepSeek V4.1 Flash
3. Get back one action (click, type, key, scroll, wait, done)
4. Action guard checks it (see below), then run it with `xdotool`
5. Publish the step to `apps/realtime` as a live caption
6. Stop on `done`, 25 steps, or 90 seconds

Action guard refuses: typing into password fields, known destructive shell commands
(`rm -rf /`, fork bombs), and anything that targets a blocked domain.

Stack: Python, DeepSeek API first (swap to self-hosted open weights later).
