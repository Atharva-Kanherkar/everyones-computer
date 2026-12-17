#!/usr/bin/env sh
# Copy the page into the Vercel static output folder
set -e
cd "$(dirname "$0")/.."
rm -rf public && mkdir -p public && cp -R ../web/public/. public/
