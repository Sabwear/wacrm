# Deploying to Cloudflare Workers

wacrm runs on Cloudflare Workers via the [OpenNext Cloudflare adapter](https://opennext.js.org/cloudflare) (`@opennextjs/cloudflare`), configured in `wrangler.jsonc`, `open-next.config.ts`, and `worker.ts`.

## Requirements

- **Cloudflare Workers Paid plan** — the bundled Next.js server (`worker.js` + assets/WASM) is ~4.0 MiB gzipped, which exceeds the 3 MiB Workers Free limit and fits within the 10 MiB Workers Paid limit.
- **Supabase project** — with all migrations under `supabase/` applied.
- **Meta WhatsApp Business API credentials** (can also be configured after deploy under Settings → WhatsApp).

## Environment variables vs secrets

Like Docker builds, Next.js inlines `NEXT_PUBLIC_*` variables into client bundles **at build time**, while server secrets are read **at runtime** from Worker secrets:

| Variable | When needed | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Build + runtime | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Build + runtime | Supabase anon/publishable key |
| `NEXT_PUBLIC_SITE_URL` | Build (optional) | Canonical HTTPS URL for sitemap/invite links |
| `NEXT_PUBLIC_APP_LOCALE` | Build (optional) | `en \| ko \| pt \| es` (defaults to `en`) |
| `SUPABASE_SERVICE_ROLE_KEY` | Runtime secret | Service-role key for webhooks, automations, public API |
| `ENCRYPTION_KEY` | Runtime secret | 64-char hex AES-256-GCM key (`openssl rand -hex 32`) |
| `META_APP_SECRET` | Runtime secret | Meta App Secret(s) for webhook HMAC verification |
| `AUTOMATION_CRON_SECRET` | Runtime secret (recommended) | Enables the built-in 5-minute Worker Cron Trigger |

## Import from GitHub (Cloudflare Workers Builds)

1. In the Cloudflare dashboard, go to **Workers & Pages → Create → Workers → Import a repository** and select your GitHub repo (`main` branch).
2. Under **Build configuration**, either keep Cloudflare's defaults or set explicitly:
   - **Build command**: `npm run build` *(automatically runs `opennextjs-cloudflare build` when `WORKERS_CI` is set)* or `npx opennextjs-cloudflare build`
   - **Deploy command**: `npx wrangler deploy` *(or leave Build command empty and set Deploy command to `npm run deploy`)*
3. Under **Build variables and secrets** (needed during `next build` so `NEXT_PUBLIC_*` values are inlined into client bundles):
   - `NEXT_PUBLIC_SUPABASE_URL` = `https://your-project.supabase.co`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` = `your-anon-key`
   - *(Optional)* `NEXT_PUBLIC_SITE_URL` = `https://your-domain.com`
   - *(Optional)* `NEXT_PUBLIC_APP_LOCALE` = `en` (`en | ko | pt | es`)
4. Under **Settings → Variables and Secrets** (runtime secrets for the deployed Worker):
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `ENCRYPTION_KEY` (64 hex chars, e.g. `openssl rand -hex 32`)
   - `META_APP_SECRET`
   - `AUTOMATION_CRON_SECRET` *(recommended — activates the 5-minute cron trigger)*
   - Also add `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` as runtime variables so server routes can always read them from `env`.

> **Tip:** Make sure your Cloudflare account is on the **Workers Paid** plan before deploying, as the bundled Worker (~4.0 MiB gzipped) exceeds the 3 MiB Free limit.

## Deploy from CLI

1. Authenticate Wrangler (or export `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`):

   ```bash
   npx wrangler login
   ```

2. Upload runtime secrets to the Worker:

   ```bash
   npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
   npx wrangler secret put ENCRYPTION_KEY
   npx wrangler secret put META_APP_SECRET
   npx wrangler secret put AUTOMATION_CRON_SECRET
   ```

   If `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are only in your build environment, either set them in `wrangler.jsonc` `vars` or upload them as secrets too so server routes have them at runtime.

3. Build and deploy with your public build-time env vars set:

   ```bash
   NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co \
   NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key \
   npm run deploy
   ```

## Local preview in `workerd`

Copy `.dev.vars.example` to `.dev.vars`, fill in your variables, and run:

```bash
npm run preview
```

## Cron Triggers

`wrangler.jsonc` configures a `*/5 * * * *` Cron Trigger handled by `worker.ts`. Whenever `AUTOMATION_CRON_SECRET` is configured on the Worker, Cloudflare automatically invokes `/api/automations/cron` and `/api/flows/cron` every 5 minutes — no external cron pinger is required.

## Post-deploy checklist

1. In **Supabase → Authentication → URL Configuration**, set **Site URL** to your Worker URL (or custom domain) and add `https://<your-worker-domain>/**` to **Redirect URLs** (see [auth-emails.md](./auth-emails.md)).
2. In **Meta for Developers → WhatsApp → Configuration**, set your Callback URL to `https://<your-worker-domain>/api/whatsapp/webhook`.
