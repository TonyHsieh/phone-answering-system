# Persistent Named Cloudflare Tunnel Setup (Section 10.3)

Replace ephemeral Quick Tunnels (`*.trycloudflare.com`) with a permanent, static Cloudflare Zero Trust Tunnel so your Twilio Voice webhook, SMS `StatusCallback`, and `PUBLIC_DOMAIN` never rotate on restart.

> **Prerequisite:** A domain whose DNS is managed by Cloudflare (free Cloudflare Zero Trust plan is sufficient). Until a custom domain is delegated, continue using `npm run live` for automated Quick Tunnel + Twilio sync.

---

## 1. Authenticate & Create the Named Tunnel
```bash
cloudflared tunnel login
cloudflared tunnel create voice-gateway-prod
```
Record the generated `<TUNNEL_UUID>` and credentials JSON path (typically `~/.cloudflared/<TUNNEL_UUID>.json`). **Never commit the credentials JSON to Git.**

## 2. Route Custom DNS Hostname
```bash
cloudflared tunnel route dns voice-gateway-prod voice.yourdomain.com
```

## 3. Install Declarative Tunnel Config
Copy [scripts/cloudflared-config.example.yml](../scripts/cloudflared-config.example.yml) to `~/.cloudflared/config.yml` and replace `<TUNNEL_UUID>`, `<USER>`, and `voice.yourdomain.com`.

## 4. Configure Static `.env` & Twilio Webhook (One-Time)
1. Set `PUBLIC_DOMAIN=voice.yourdomain.com` in `.env`.
2. In Twilio Console → Active Numbers → Voice Configuration, set **A CALL COMES IN** (`POST`) once to:
   ```text
   https://voice.yourdomain.com/voice/incoming
   ```
3. Outbound SMS delivery receipts automatically target `https://voice.yourdomain.com/webhooks/twilio/sms-status`.

## 5. Run Foreground or Install as System Service
```bash
# Foreground via scripts/tunnel.sh:
CLOUDFLARE_TUNNEL_NAME=voice-gateway-prod ./scripts/tunnel.sh

# Or install as a permanent OS daemon:
sudo cloudflared --config ~/.cloudflared/config.yml service install
```

## 6. Rollback to Quick Tunnel
Unset `CLOUDFLARE_TUNNEL_NAME` and run `npm run live` to automatically switch back to a Quick Tunnel and re-sync `.env` + Twilio.
