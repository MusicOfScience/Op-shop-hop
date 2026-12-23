#!/bin/sh
# Copy only the public app files into _site. The browser checks and the
# publish workflow both use this folder, so what is tested is what goes live.
set -eu
cd "$(dirname "$0")/.."
mkdir -p _site
cp index.html app-v2.js overpass-guard.js styles-v2.css seed-stores.js sw.js manifest.webmanifest icon.svg _site/
