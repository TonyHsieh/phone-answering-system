#!/usr/bin/env bash
# ==============================================================================
# Cloudflare Quick Tunnel Launcher for Local Phone Telephony Testing
# Spawns a zero-signup, secure HTTPS/WSS public edge tunnel to port 3000.
# ==============================================================================

set -euo pipefail

PORT="${PORT:-3000}"

echo "=========================================================="
echo "  AI Voice Telephony Gateway - Cloudflare Edge Ingress   "
echo "=========================================================="
echo "Starting Cloudflare Quick Tunnel forwarding to http://localhost:${PORT}..."
echo ""

# Ensure cloudflared is available
if ! command -v cloudflared &>/dev/null; then
  echo "Error: 'cloudflared' command not found."
  echo "If inside devenv or Nix shell, cloudflared is provided automatically."
  echo "Otherwise, install it via your package manager or download from https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/"
  exit 1
fi

if [[ -n "${CLOUDFLARE_TUNNEL_NAME:-}" ]]; then
  echo "Starting Named Cloudflare Tunnel '${CLOUDFLARE_TUNNEL_NAME}' (see docs/named-cloudflare-tunnel.md)..."
  exec cloudflared tunnel run "${CLOUDFLARE_TUNNEL_NAME}"
fi

echo "Copy the public URL below (ends with .trycloudflare.com) and configure in Twilio:"
echo "  1. Twilio Console -> Phone Numbers -> Active Numbers -> Click your number"
echo "  2. Under 'Voice Configuration':"
echo "     A CALL COMES IN -> Webhook -> HTTP POST -> https://[YOUR-TUNNEL-DOMAIN]/voice/incoming"
echo "=========================================================="
echo ""

exec cloudflared tunnel --url "http://localhost:${PORT}"
