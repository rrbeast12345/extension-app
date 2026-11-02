#!/bin/bash
# Double-click to run Claude Extension Uploader from source (needs Node.js 18+ from https://nodejs.org).
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Install it from https://nodejs.org, or download the ready-made app from this project's Releases page."
  read -r -p "Press Enter to close."
  exit 1
fi
node src/main.js
