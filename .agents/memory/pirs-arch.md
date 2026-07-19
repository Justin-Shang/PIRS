---
name: PIRS Architecture
description: Key decisions and conventions for the Personal Investment Research System (PIRS) codebase
---

## Overview
Full-stack A-share stock research tool. Express/TypeScript backend, React/Vite frontend, PostgreSQL with Drizzle ORM.

## Schema conventions
- All Drizzle table inserts use camelCase field names (e.g. `stockName`, `triggeredBy`) — NOT snake_case, even though columns are snake_case in DB
- All IDs are UUID strings; use `gen_random_uuid()::text` in raw SQL or `uuid` npm package in server code
- `historyTable` columns: `stockName`, `triggeredBy`, `researchId` (camelCase in code)

## DB tables (all in lib/db/src/schema/)
stocks, stock_metrics, watchlist, groups, group_stocks, candidates, research_reports, frameworks, alerts, history, user_profile, settings, api_keys

## Built-in frameworks
fw-value, fw-growth, fw-garp, fw-quality — seeded with is_builtin=true, cannot be edited/deleted

## LLM integration
Settings table stores llm_models as JSONB array. Each model has provider, model_name, api_key, task_bindings[]. Research pipeline calls LLM for: mda, industry, competition, default tasks. Falls back gracefully when no LLM configured.

## Stock data
30 top A-share stocks seeded with realistic metrics. Real Tushare data can be enabled by adding tushare_token in settings.

## Research pipeline
POST /api/research → creates report with status=queued → async pipeline runs (queued→running→done/error). Frontend polls every 3s. Never await the pipeline in the route handler.

## Frontend
Dark terminal aesthetic, amber primary (#d97706), JetBrains Mono for data. Routes: /, /watchlist, /screen, /research, /frameworks, /profile, /settings. All hooks from @workspace/api-client-react.

**Why:** Drizzle ORM uses camelCase in TypeScript even when columns are snake_case — mixing is the most common source of TypeScript errors in this codebase.
