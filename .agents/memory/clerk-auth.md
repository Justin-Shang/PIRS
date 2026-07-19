---
name: Clerk Auth Setup
description: How PIRS handles authentication — Clerk for browser users, API key Bearer tokens for Hermes server calls
---

## Auth model

PIRS uses **dual-mode auth** in the API server (`artifacts/api-server/src/app.ts`):

1. **Browser users** → Clerk session cookie (set by `clerkMiddleware()` from `@clerk/express`). No explicit token needed in fetch calls — use `credentials: 'include'` and Clerk handles it.
2. **Hermes / server callers** → `Authorization: Bearer <api_key>` header, validated against SHA-256 hash in `api_keys` table.

The `dualAuth` middleware checks Clerk first (`getAuth(req).userId`), then falls back to API key hash lookup.

## Key imports

- `publishableKeyFromHost` comes from `@clerk/react/internal` (NOT `@clerk/shared/keys` — that path doesn't resolve in Vite)
- `clerkProxyMiddleware` template copied from `.local/skills/clerk-auth/templates/api-server/src/middlewares/clerkProxyMiddleware.ts`
- `CLERK_PROXY_PATH = '/api/__clerk'` — proxy only active in production

## Frontend wiring

- `clerkPubKey = publishableKeyFromHost(window.location.hostname, import.meta.env.VITE_CLERK_PUBLISHABLE_KEY)` — required verbatim
- `clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL` — empty in dev, auto-set in prod
- Routes: `/sign-in/*?` and `/sign-up/*?` (the `/*?` optional wildcard is required for OAuth callbacks)
- Home route uses `<Show when="signed-in">` / `<Show when="signed-out">` from `@clerk/react`
- Shell.tsx uses `useClerk().signOut()` for logout button, `useUser()` to show email

## Appearance

Dark theme matching PIRS: amber primary (`#f59e0b`), JetBrains Mono font, 0px border-radius, `dark` base theme from `@clerk/themes`.

**Why:** The `dark` base theme from `@clerk/themes` is the correct import (not a string), applied as `baseTheme: dark`.

## tongtianxiao.tsx

Uses `apiFetch()` helper with `credentials: 'include'` and no explicit auth header — Clerk cookie handles it automatically. The streaming fetch also uses `credentials: 'include'`.
