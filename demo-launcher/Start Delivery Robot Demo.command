#!/bin/bash
set -e
cd -- "$(dirname "$0")"
unset NODE_OPTIONS
exec ./runtime/node ./demo-launcher/portable-demo.mjs
