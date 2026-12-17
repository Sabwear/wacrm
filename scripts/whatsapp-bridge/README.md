# wacrm WhatsApp Web Bridge (No Meta API Required)

Connect any regular **WhatsApp** or **WhatsApp Business** phone to your deployed `wacrm` (Cloudflare Workers + Supabase) by scanning a QR code — **no Meta Developer App or business verification required**, and **no public domain / ngrok needed** on your machine.

## How It Works

1. `wacrm` runs on Cloudflare Workers and stores queued outbound replies/broadcasts in `whatsapp_bridge_outbox`.
2. This lightweight Node.js script stays logged into WhatsApp Web (`./wa-auth/`) and polls your `wacrm` deployment over HTTPS:
   - **Outbound**: Inbox replies, Visual Flows, Automations, AI Auto-Reply, Broadcasts, Reactions, and Typing Indicators are delivered through your linked phone.
   - **Inbound**: Incoming messages, voice notes, images, documents, reactions, and read receipts (`✓✓`) are pushed straight into `wacrm`.
   - **Interactive Menus**: Flow buttons/lists are formatted cleanly as numbered menus (`1. Option A`, `2. Option B`), and customer replies like `1` automatically advance your Visual Flows!

## Quick Start

1. Open your deployed `wacrm` app → **Settings → WhatsApp**.
2. Switch **Connection Mode** to **Bot / Script Bridge (No Meta API)** and click **Save Bridge Config**.
3. Copy your `WACRM_URL` and `BRIDGE_SECRET` from the Settings page.
4. On your computer or VPS (Node.js 22+):

```bash
cd scripts/whatsapp-bridge
npm install
cp .env.example .env
# Edit .env with your WACRM_URL and BRIDGE_SECRET
npm start
```

5. Scan the QR code shown in your terminal with **WhatsApp → Linked Devices → Link a Device**.

## Environment Variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `WACRM_URL` | Yes | — | Base URL of your `wacrm` deployment (`https://...workers.dev`) |
| `BRIDGE_SECRET` | Yes | — | Secret generated in `Settings -> WhatsApp -> Bot / Script Bridge` |
| `BRIDGE_POLL_MS` | No | `1500` | Outbox polling interval in milliseconds |
| `BRIDGE_SEND_DELAY_MS` | No | `1200` | Anti-ban pause between consecutive outbound messages |
| `BRIDGE_AUTH_DIR` | No | `./wa-auth` | Directory storing WhatsApp Web session credentials |

> **Important Notice:** Unofficial WhatsApp Web clients automate a personal/business app session and are against WhatsApp's Terms of Service. Keep `BRIDGE_SEND_DELAY_MS` conservative and avoid high-volume cold blasts to prevent account bans.
