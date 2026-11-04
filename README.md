# Freshroots Demand Planner

Twice-weekly reorder suggestions for Freshroots, based on the company's written planning rules. Every suggestion is explained in plain words, reviewed by a person, and tracked against real losses.

**Live:** https://freshroots-demand-planner-gold.vercel.app · **Spec:** [PRD.md](PRD.md)

Pushes to `main` deploy to production automatically through Vercel's GitHub integration.

## How it works

1. Every Monday and Thursday at 7 am IST (Vercel Cron), or on demand, the app reads sales, stock and the festival calendar from Neon Postgres, plus open purchase orders from Zoho Inventory.
2. A data check runs first. If the data is bad, the run stops and the demand planner plans by hand.
3. The rules engine (`lib/engine.ts`) applies the five planning rules and 62 documented edge cases, giving each product one outcome: Reorder, Pause, Watch, OK or Needs planner.
4. Google Gemini writes a one- or two-line reason for each flag. Every figure is checked against the calculation; otherwise a standard reason is used.
5. The demand planner approves, changes or rejects each suggestion. An approved order becomes a **draft** purchase order in Zoho, which procurement checks and issues.
6. Three feedback loops: orders count as stock on the way, change reasons feed a monthly rule review, and real losses from wrong suggestions trigger a kill switch.

## Stack

Next.js 15 · React 19 · Tailwind CSS 4 · Recharts · Neon Postgres · Google Gemini API · Zoho Inventory API · Vercel (hosting + Cron)

## Run locally

```bash
npm install
cp .env.example .env.local   # then fill in the values
npm run db:setup             # creates tables and loads the case CSVs from data/
npm run test:engine          # rules engine and edge-case tests
npm run dev
```

## Environment variables

See `.env.example`. Secrets are never committed.
