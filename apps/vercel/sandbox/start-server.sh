#!/usr/bin/env bash
# Runs the Everyone's Computer server in the foreground. Only one copy runs.
exec 9>/tmp/ec-server.lock
flock -n 9 || exit 0
mkdir -p /vercel/sandbox/data
cd /vercel/sandbox/app/apps/server
exec node src/main.ts >>/vercel/sandbox/server.log 2>&1
