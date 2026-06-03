# Deploy ShopIQ Demo on Vercel

This project is configured for Vercel: static UI from `public/`, one Express serverless function at `api/server.js`, and optional Supabase for durable data.

## Architecture on Vercel

| Layer | What runs |
|--------|-----------|
| **Static** | `public/` — HTML, JS, CSS, `models/`, `asset/` (copied at build from `asset/`) |
| **API** | `api/server.js` → full `server.js` Express app |
| **Routing** | `vercel.json` rewrites `/api/*`, `/save`, `/register_new`, `/users.json` → `/api/server` |

Face detection runs in the browser. The server stores users, zone events, ad impressions, and serves stats APIs.

## Prerequisites

1. [Vercel account](https://vercel.com/signup)
2. Repo on GitHub, GitLab, or Bitbucket
3. **Supabase project** (strongly recommended for production on Vercel)

Without Supabase, writes go to `/tmp` and are **lost on cold starts**. Bundled `data/*.json` is copied into `/tmp` on each new instance for a basic demo only.

## Environment variables

In Vercel → Project → **Settings** → **Environment Variables**, set:

| Variable | Required on Vercel | Description |
|----------|-------------------|-------------|
| `SUPABASE_URL` | Yes (for persistence) | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes (for persistence) | Service role key (server only; never expose in client code) |

Copy from `.env.example`. Do **not** commit `.env` to Git.

After adding variables, redeploy so functions pick them up.

### Supabase setup

1. Run migrations in `migrations/` against your Supabase database (SQL editor or CLI).
2. Optional: run `migrations/20260603_seed_dashboard_dummy_data.sql` for dashboard demo stats.
3. Set env vars on Vercel and redeploy.

Writes debounce-sync to Supabase every ~8s after API mutations on Vercel (no background `setInterval` in serverless).

## Deploy

### Dashboard (recommended)

1. Push the repo to Git.
2. [vercel.com/new](https://vercel.com/new) → Import repository.
3. **Framework Preset**: Other  
4. **Build Command**: `npm run vercel-build` (from `vercel.json`)  
5. **Install Command**: `npm install`  
6. Add `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.
7. Deploy.

### CLI

```bash
npm install -g vercel
vercel login
cd shopiq-demo
vercel
# add env vars in dashboard or: vercel env add SUPABASE_URL
vercel --prod
```

### Verify build locally

```bash
npm install
npm run vercel-build
npx vercel build
```

## URLs after deploy

| Path | Page / API |
|------|------------|
| `/` | Main detection UI |
| `/category.html` | Age category monitor |
| `/stats.html` | Analytics dashboard |
| `/api/stats/overview` | Stats API (and other `/api/*` routes) |

## Project layout (Vercel-relevant)

```
shopiq-demo/
├── api/
│   └── server.js          # Only serverless handler
├── public/                # Static site root
├── asset/                 # Source ads; copied → public/asset at build
├── data/                  # Seed JSON; copied to /tmp on Vercel cold start
├── scripts/
│   └── prepare-vercel-static.js
├── server.js              # Express app (local + Vercel)
├── vercel.json
└── .env.example
```

## Troubleshooting

**API 404**  
Confirm `vercel.json` rewrites exist and only `api/server.js` remains under `api/` (no duplicate `api/users.js`, etc.).

**Stats empty**  
Set Supabase env vars, run migrations + seed SQL, trigger some zone/ad activity, wait for sync (~8s after writes).

**Models or ads missing**  
Ensure `public/models/` is in the repo. Build log should show `[vercel-build] Face-api model manifests present.` and `Copied asset/ → public/asset/`.

**CORS errors**  
CORS headers are set in `vercel.json` for `/api/*`, `/save`, `/register_new`, `/users.json`.

## Updating production

Push to the connected branch (auto deploy) or run `vercel --prod`.
