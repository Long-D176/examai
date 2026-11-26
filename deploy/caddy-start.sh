#!/bin/sh
set -eu
if [ "$DOMAIN" = localhost ]; then
  exec caddy run --config /etc/caddy/Caddyfile.local --adapter caddyfile
fi
exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
