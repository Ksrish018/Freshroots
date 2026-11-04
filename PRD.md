# PRD — Freshroots Demand Planner (v1)

Owner: Head of Operations · Logic owner: Demand Planner (role-based; any employee in the role can use the app)
Status: v1 build · Date: 23 Oct 2026

---

## 1. Why we are building this

Freshroots loses **₹28–34 lakhs every quarter** to demand-planning errors: ₹18–22L in lost sales from stockouts and ₹10–12L in overstock write-offs. Forecasting runs once a month, takes the demand planner two working days of manual SAP + Excel work, and reaches procurement on data that is 3–4 weeks old.

**Outcome we want (measured in the world, not the tool):** cut those losses by at least 25% within two quarters of go-live, without any rise in perishable write-offs.

**What the product does:** twice a week (Mon & Thu, 7 am) it applies the company's written planning rules to fresh data, explains every flag in plain words, and gives the demand planner a review queue. The demand planner approves; a draft PO is created in Zoho; procurement checks and issues it. People make every decision. The system stops at an approved reorder list.

## 2. Users

| User | Job in the app | Frequency |
|---|---|---|
| **Demand planner** | Review flags, approve / change / reject with a reason, handle "needs planner" SKUs, resume paused SKUs | Mon & Thu, ~1 hr |
| **Procurement** | Check each draft PO in Zoho (supplier, price) and issue it; decide held orders with the planner; cancel if needed | Mon & Thu |
| **Operations analyst** | Record monthly losses with their cause, set baselines | Monthly |
| **Head of operations** | Overall health, early warnings, agree rule changes with the planner; can act in any role | Monthly + ad hoc |

The app is built around **roles, not people**. A new employee picks a role and enters their name once ("You are" chip in the top bar). Every decision, loss record, order update and resume is stored with that name and role, so there is a clear audit trail when people change. Key actions are limited to the right roles (approve → demand planner or head of operations; order updates → procurement or head of operations; losses → operations analyst or head of operations). Roles are self-declared until proper logins are added, so this is for accountability, not security.

## 3. Scope

**In v1**
- Rules engine implementing the 5 planning rules + the enhanced logic set (section 5).
- Overview dashboard, review queue, SKU detail, orders, loss review & kill switch, data health.
- AI (Gemini) explanations per flag, with number validation and a template fallback.
- Monthly AI summary of the planner's change and reject reasons (Loop 2) — suggestions only.
- Zoho Inventory: read open purchase orders (Loop 1), and create a **draft** purchase order for every approved order. The app follows each PO's status in Zoho.
- Twice-weekly scheduled run (Vercel cron) + "Run now" button.
- Open access (no login) for the prototype, by decision on 23 Oct 2026. Anyone with the link can view and act; add login before real use.

**Out of scope (v1)**
- Issuing, editing, approving or deleting POs in Zoho (procurement does this; the app only creates drafts).
- Live SAP integration (CSV export is enough; this prototype seeds from the provided CSVs).
- ML forecasting; distributor-level planning; multi-warehouse.
- Individual user accounts / roles.

## 4. Data

| Source | Content | Use |
|---|---|---|
| `sku_master.csv` | 15 SKUs, category, perishability, standard reorder qty, distributor | Rules context |
| `weekly_sales.csv` | 16 weeks (2026-W27 → W42) units sold per SKU | Demand |
| `current_inventory.csv` | On-hand units per SKU at Pune Central Warehouse, as of 2026-10-19 | Stock |
| `calendar.csv` | Festival months (Mar, Oct, Nov) for 2025–26 | Festival uplift |
| `distributor_master.csv` | 4 distributors, region, status | Active check |
| Zoho Inventory | Open purchase orders; draft POs created by the app | Stock on the way; ordering |
| App database (Neon) | Runs, flags, decisions, pending orders, loss records, kill switch state | Memory + loops |

**Known gaps (shown honestly in the app):** no supplier lead times, no unit costs (₹5L pre-order threshold cannot be valued — v1 uses a quantity-based placeholder), no distributor-level sales (pre-order check uses SKU-level demand drop), only 16 weeks of history (no "same month last year" — loss review compares against the pre-go-live period).

## 5. Decision logic (the rules engine)

Run order for each SKU:

0. **Data check** — inventory as-of date and latest sales week must be present and aligned. SKU-level failure → that SKU goes to "needs planner". If more than 20% of SKUs fail → whole run stops (safety stop) and the demand planner plans by hand.
1. **Eligibility** — ≥ 12 weeks of history, not paused by a kill switch, distributor active. Else → **NEEDS PLANNER**.
2. **Base demand** — average of the last 12 weeks, excluding weeks flagged as possible stockouts (0 or < 30% of median) or spikes (> 3× median), with festival weeks de-seasonalised (÷ 1.25) so the uplift is never applied twice.
3. **Forward demand** — base demand per future week, × 1.25 when that week's month (month of its Thursday) is a festival month.
4. **Effective stock** — on hand + open POs (Zoho) + approved-not-received orders (app).
5. **Weeks of cover** — walk forward week by week through forward demand.
6. **High demand** — last 4 weeks' actual sales > 1.2 × expected (uplift-adjusted base) for those weeks.
7. **Limits** — perishable (High): min 3 / max 4 weeks; others: min 6 / max 14 weeks.
8. **Decide**
   - cover < min → **REORDER**: standard qty (× 1.5 if high demand); perishables capped so cover after order ≤ max. If cover after order is still < min → note "standard qty not enough — the planner sets the qty".
   - cover > max → **PAUSE** (perishable → also "write-off risk").
   - between, high demand → **REORDER 1.5×** only if cover after order ≤ max, else **WATCH**.
   - within 0.5 wk of a limit → **WATCH** note.
   - otherwise → **OK**.
   - Urgency: cover < 2 weeks → urgent.
9. **Pre-order check** — on large orders (placeholder: qty ≥ 2× standard qty until unit costs exist): if last week's sales < 85% of the 8-week average → **HOLD** for same-day review. A HOLD that clashes with high demand is shown as a conflict for the demand planner.
10. **AI explanation** — Gemini receives only computed facts; any number in its text must match the facts, else the template reason is used. Flags never depend on the AI.
11. **The demand planner decides** — approve / change qty / reject; change or reject requires a reason. Each approved order becomes a draft PO in Zoho and counts as "on the way" until it is received.

Every flag stores a full decision trace (each step's inputs and result) so anyone can see *why*.

## 5b. Edge cases — built into the logic

Every case below has an ID. The engine and app implement each one; the ID appears in the flag's decision trace or the run's data check whenever it fires, so nobody has to guess why the system behaved as it did.

**Data quality**

| ID | Edge case | How the system handles it |
|---|---|---|
| EC-01 | Inventory as-of date missing, or latest sales week doesn't end the day before it | Run-level data check fails → **safety stop**, no flags, fallback to the demand planner |
| EC-02 | > 20% of SKUs fail their own data check | **Safety stop** for the whole run |
| EC-03 | One SKU has no inventory row | That SKU → NEEDS PLANNER ("no stock record") |
| EC-04 | Negative stock on hand | That SKU → NEEDS PLANNER ("check stock data") |
| EC-05 | Same SKU appears in more than one inventory row (locations) | Rows are summed; trace notes the count |
| EC-06 | Duplicate sales rows for the same SKU + week | Last row wins; data check reports duplicates |
| EC-07 | Missing weeks in the 12-week window | Average uses the weeks present; if < 8 usable weeks → NEEDS PLANNER |
| EC-08 | Sales week label can't be parsed | Row ignored; data check reports it |
| EC-09 | SKU in sales but not in the master | Ignored for planning; data check lists it |
| EC-10 | SKU in master with no sales at all | NEEDS PLANNER ("no sales history — new launch?") |
| EC-11 | Zero or very low week (< 30% of median) — likely a stockout, not low demand | Excluded from base demand; trace notes "possible stockout week" |
| EC-12 | Spike week (> 3× median) — possible data error | Excluded from base demand and from the high-demand test; trace notes "check data" |
| EC-13 | Base demand is zero (nothing sold) | No cover can be computed → NEEDS PLANNER ("no recent demand") |
| EC-14 | Standard reorder qty missing or ≤ 0 | NEEDS PLANNER ("no standard qty") |
| EC-15 | Perishability value not High/Low | Treated as **High** (the stricter window) and noted |
| EC-16 | Unit of measure not "Units" | NEEDS PLANNER ("unit mismatch") |
| EC-17 | Distributor missing or inactive | NEEDS PLANNER ("distributor inactive") |
| EC-18 | Festival calendar doesn't cover a future month | Use the same month of the previous year; trace notes the assumption |
| EC-19 | Data snapshot is older than the run date | Run continues on the snapshot date; banner shows data age (warning if > 4 days) |

**Rule conflicts**

| ID | Edge case | How the system handles it |
|---|---|---|
| EC-20 | High demand **and** overstock | PAUSE wins; note "demand rising, recheck next run" |
| EC-21 | High demand **and** stockout | One REORDER at 1.5× (never two orders) |
| EC-22 | High demand while cover is in range | REORDER 1.5× only if cover after ≤ max, else WATCH |
| EC-23 | Perishable reorder would exceed the 4-week max | Quantity capped at the max; trace shows "capped from X to Y" |
| EC-24 | Cap leaves nothing to order (already at max after demand) | WATCH instead of REORDER |
| EC-25 | Standard qty still leaves cover < min | REORDER with note "standard qty not enough — the planner sets the qty" |
| EC-26 | Perishable over max | PAUSE + "write-off risk" alert (pausing doesn't remove existing stock) |
| EC-27 | Within 0.5 week of a limit | WATCH note (or note on the existing decision) to avoid flip-flopping |
| EC-28 | Festival boost would be applied twice (festival weeks already in the base) | Festival weeks de-seasonalised in the base |
| EC-29 | Cover runs past 52 weeks | Shown as "52+ weeks" → PAUSE |
| EC-30 | Cover < 2 weeks | Marked **urgent**, sorted to the top |
| EC-31 | Fewer than 12 weeks of history | NEEDS PLANNER ("new SKU") |

**Orders and timing**

| ID | Edge case | How the system handles it |
|---|---|---|
| EC-32 | An approved order not yet received would be re-flagged on Thursday | Counted in effective stock until received (Loop 1) |
| EC-33 | Order marked received but the stock snapshot is older than the receipt | Still counted as on-the-way until a snapshot dated after receipt exists (no double count, no gap) |
| EC-34 | Approved order not placed within 2 days | Early warning on Overview and Orders |
| EC-35 | Large order and demand dropped > 15% last week | HOLD for same-day review |
| EC-36 | HOLD clashes with high demand | Shown as **conflict** — the demand planner decides |
| EC-37 | Zoho unreachable or token expired | Run continues with app-tracked orders only; warning shown |
| EC-38 | Zoho PO line for an item that doesn't match any SKU | Ignored; listed in the data check |
| EC-39 | Two runs started at the same time | Second run refused while one is running |
| EC-40 | Same flag approved twice (double click) | Decision saved once; later clicks ignored |
| EC-41 | Changed qty ≤ 0 or not a number | Rejected with a message |
| EC-42 | Change or reject with no reason | Rejected — a reason is required (feeds Loop 2) |
| EC-43 | Decision on a flag from an older run | Allowed but labelled "older run"; the newest run is the default view |

**AI**

| ID | Edge case | How the system handles it |
|---|---|---|
| EC-44 | Gemini error, timeout (> 8 s) or no key | Template reason used; flag unaffected |
| EC-45 | AI text contains a number not in the facts | Rejected; template reason used; trace notes "AI text failed number check" |
| EC-46 | Not enough change reasons for a monthly summary (< 3) | Summary not generated; says so |

**Kill switches and losses**

| ID | Edge case | How the system handles it |
|---|---|---|
| EC-47 | Loss caused by something other than a wrong flag | Logged but does **not** count toward the kill switch |
| EC-48 | No baseline set for a SKU | Baseline treated as ₹0 — any wrong-flag loss increase trips the switch (strict by default) |
| EC-49 | Kill switch trips for a SKU already paused | No duplicate; existing pause stays |
| EC-50 | Paused SKU is at stockout risk | Still shown on the manual list, marked **urgent** |
| EC-51 | Resuming a paused SKU | Requires a reason; logged |
| EC-52 | Loss amount ≤ 0 or month in the future | Rejected with a message |

**Zoho draft purchase orders and roles**

| ID | Edge case | How the system handles it |
|---|---|---|
| EC-53 | Zoho is unreachable when an order is approved | The approval is saved anyway; the order shows "draft PO not created" with a **Retry** button on the Orders page |
| EC-54 | The product isn't set up as an item in Zoho | No PO is created; the order shows which SKU is missing |
| EC-55 | The placeholder supplier doesn't exist in Zoho | No PO is created; the message says so |
| EC-56 | Retry or double click could create two POs | Each order has a unique reference (FR-ORDER-id); the app looks for it before creating, so there is only ever one PO per order |
| EC-57 | Procurement issues the draft PO in Zoho | Before each run, the app reads the PO status and marks the order "placed"; stock on the way is counted once |
| EC-58 | The PO is cancelled or deleted in Zoho | The app order is marked cancelled and no longer counts as stock on the way |
| EC-59 | Procurement changes the quantity in Zoho | The app uses Zoho's quantity for stock on the way |
| EC-60 | The planner rejects a suggestion, or the decision needs no order | No PO is created |
| EC-61 | Someone acts without giving their name and role | The action is refused with a message asking them to add their name and role |
| EC-62 | Someone acts outside their role (e.g. procurement approving a suggestion) | The action is refused and the message says which role can do it |


## 6. Feedback loops and kill switches

- **Loop 1 — orders → data:** approved and placed orders count as stock on the way in the next run; Zoho POs are read on every run.
- **Loop 2 — the planner's changes → rules:** every change/reject reason is stored; monthly, Gemini summarises patterns into suggested rule tweaks. Only the demand planner can accept a rule change (v1: shown as suggestions; rules are versioned constants).
- **Loop 3 — real losses → kill switch:** The operations analyst logs each month's stockouts (lost sales ₹) and write-offs (₹) by SKU and cause: *wrong flag / planner override / procurement late / supplier late / market event*. Only **wrong flag** losses count.
  - **Kill switch — lost sales:** wrong-flag lost sales up vs the baseline month → pause flags for those SKUs.
  - **Kill switch — write-offs:** wrong-flag write-offs up vs the baseline month → pause flags for those SKUs.
  - Paused SKUs go to the demand planner's manual list (shown as urgent if at stockout risk), never silently dropped.
- **Early warnings (not kill switches):** the planning team changes > 30% of flags in a run; approved orders not placed within 2 days.

## 7. Screens

Design language: inspired by lyzr.ai — warm off-white canvas, near-black type, warm dark hero band, a single vivid orange accent, large tight-tracked headings (Figtree), small 4px radii, generous whitespace. Status colours are used only for meaning (reorder, pause, watch, ok).

1. **Overview** — hero with run status (last run, data freshness, festival banner), KPI tiles (Reorder now, Pause, Watch, Needs planner, Urgent, units to order), **cover chart** (every SKU's weeks of cover against its min/max band), demand-trend sparklines, kill-switch and early-warning status, "Run now".
2. **Review queue** (demand planner) — flags sorted by urgency; each row shows decision, reason (AI), suggested qty, cover before → after; approve / change / reject with reason; filters by decision and perishability.
3. **SKU detail** — 16-week sales chart with 4-week and 12-week averages and festival weeks shaded; stock projection (weeks of cover burn-down) against min/max; full decision trace; history of decisions, with who made each one.
4. **Orders** (procurement) — approved orders with their Zoho draft PO number and status, retry if a PO couldn't be created, pre-order check result, manual "placed" / "received" as a fallback.
5. **Loss review** (operations analyst + head of operations) — log monthly losses by cause, kill-switch evaluation, paused SKUs (with resume), Loop 2 AI summary.
6. **Data health** — data check results, run history, rule settings (read-only), festival calendar, known data gaps.

## 8. Data model (Neon Postgres)

`skus`, `distributors`, `weekly_sales`, `inventory`, `festival_months` (seeded from CSVs) · `runs` (id, started_at, trigger, status, data_check, summary) · `flags` (run_id, sku_id, decision, urgency, qty, cover_before, cover_after, high_demand, reason, reason_source, trace JSON) · `decisions` (flag_id, action, final_qty, reason, decided_at) · `pending_orders` (sku_id, qty, status approved/placed/received, flag_id, dates) · `loss_records` (month, sku_id, type, amount_inr, cause, note) · `kill_switches` (sku_id, reason, active, created_at, resolved_at) · `ai_summaries` (month, text).

## 9. Non-functional

- Secrets only in environment variables (never in code or the browser).
- No login in the prototype (open link). The cron endpoint is protected by `CRON_SECRET`, so only Vercel's scheduler can trigger scheduled runs.
- The everyday Zoho token can create and read POs and read items, contacts and settings. It cannot edit, issue, approve or delete anything. A separate setup token (create items and contacts) was used once and then revoked.
- AI failure or timeout never blocks a run (template fallback within 8 s).
- Works on a laptop and a phone (review on the go).

## 10. Acceptance criteria

- A run on the provided data produces: REORDER for SKU001, SKU003, SKU004, SKU011, SKU013; PAUSE for SKU006 and SKU007 (write-off risk); WATCH for SKU002; OK for the rest.
- Every flag shows a reason and a full decision trace.
- Approving SKU004 creates a pending order; re-running does not re-flag it as reorder while it is pending (effective stock includes it).
- Logging a "wrong flag" lost-sales record above baseline triggers the kill switch for that SKU and moves it to the manual list.
- Breaking the data (missing inventory for > 20% of SKUs) stops the run and shows the safety stop.

## 11. Open decisions for the demand planner

1. Keep the 25% festival uplift for all SKUs, or only those that actually rise? (Data: only 4 of 15 rose in Oct.)
2. What quantity when standard reorder still leaves cover below the minimum?
3. Supplier lead times per SKU.
4. Unit costs, so the ₹5L pre-order check can be valued.
