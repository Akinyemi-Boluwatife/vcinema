# Vcinema

A movie tracking app with Google and email/password sign-in, three personal lists (**Watched**, **Want to Watch**, **Dropped**), shareable collections, stats, and public profiles — running on Cloudflare Workers with Vinext, D1, R2, and Resend.

## Features

- Google Sign-In (GIS ID token verification) and email/password authentication with email verification and password reset
- Real-time movie search and details via OMDb and TMDB
- Three mutually exclusive lists per user: Watched, Want to Watch, Dropped
- Personal 1-10 ratings, custom reorderable collections, and shareable public links
- Watchlist stats and AI-generated taste blurbs (DeepSeek)
- Profile avatars stored in Cloudflare R2 and served from `https://media.vcinema.site`

## Tech Stack

- **Vinext** (Next.js App Router on Vite + `@cloudflare/vite-plugin`)
- **React 19** & **Tailwind CSS v4**
- **Cloudflare Workers** (`@vinext/cloudflare` response store cache)
- **Cloudflare D1** (SQLite database via `env.DB`)
- **Cloudflare R2** (`vcinema-avatars` bucket with custom domain `media.vcinema.site`)
- **Custom Auth** (`jose` HS256 JWT cookies, `node:crypto` `scrypt` passwords, D1 sessions)
- **Resend** for verification and password-reset emails

## Configuration & Secrets

Bindings are declared in [`cloudflare.config.ts`](cloudflare.config.ts):

- `DB`: Cloudflare D1 database (`vcinema-db`)
- `AVATARS`: Cloudflare R2 bucket (`vcinema-avatars`)
- `PUBLIC_MEDIA_URL`: `https://media.vcinema.site`

Required Worker secrets (set via `cf workers secrets update <NAME>` for production, or in `.dev.vars` for local development):

- `AUTH_SECRET` — secret key for signing HS256 session JWTs (e.g. `openssl rand -base64 32`)
- `RESEND_API_KEY` — Resend API key for sending verification and password-reset emails (optional in local dev; links log to console when omitted)
- `OMDB_API_KEY` — OMDb API key
- `TMDB_READ_TOKEN` — TMDB API read access token
- `DEEPSEEK_API_KEY` — DeepSeek API key for profile taste blurbs

Build-time / public environment variables:

- `NEXT_PUBLIC_SITE_URL` — canonical site URL (e.g. `https://vcinema.site`)
- `NEXT_PUBLIC_GOOGLE_CLIENT_ID` — Google OAuth / GIS client ID

## Local Development

1. Install dependencies:
   ```bash
   npm install
   ```
2. Apply D1 migrations to the local Miniflare database:
   ```bash
   cf d1 migrations apply eb48f0c4-3cb2-4981-9ee7-3cb1b8d48b5e --local
   ```
3. Add secrets to `.dev.vars` (not committed) and start the dev server:
   ```bash
   npm run dev
   ```

## Database Migrations

SQL migrations live in [`migrations/`](migrations/):

```bash
# Create a new migration file
cf d1 migrations create "<description>"

# Apply locally
cf d1 migrations apply eb48f0c4-3cb2-4981-9ee7-3cb1b8d48b5e --local

# Apply to production D1
cf d1 migrations apply eb48f0c4-3cb2-4981-9ee7-3cb1b8d48b5e
```

## Deployment

```bash
npm run deploy
```

## Migrating Data from Supabase

Export tables from Supabase Postgres and generate batched D1 SQL files plus `cf r2 super-slurper` commands:

```bash
node scripts/migrate-supabase-to-cf.mjs --help
node scripts/migrate-supabase-to-cf.mjs --input ./supabase-export
```
