// Rules engine: the five planning rules plus the edge-case handling in PRD section 5b.
// Pure functions only (no database or network) so it can be tested on its own.

export type Decision = "REORDER" | "PAUSE" | "WATCH" | "OK" | "NEEDS_PLANNER";

export interface SkuInput {
  sku_id: string;
  name: string;
  category: string;
  perishability: string;
  std_qty: number | null;
  uom: string;
  distributor_id: string;
}
export interface SalesRow { sku_id: string; week: string; units: number }
export interface InventoryRow { sku_id: string; location: string; units: number; as_of: string }

export interface EngineInput {
  skus: SkuInput[];
  distributorStatus: Record<string, string>;
  sales: SalesRow[];
  inventory: InventoryRow[];
  festival: Record<string, boolean>; // "2026-10" -> true
  onTheWay: Record<string, number>; // sku_id -> units already ordered, not yet in the snapshot
  paused: Record<string, string>; // sku_id -> kill switch reason
}

export interface TraceStep { step: string; detail: string; ec?: string }

export interface Flag {
  sku_id: string;
  name: string;
  perishable: boolean;
  decision: Decision;
  urgent: boolean;
  qty: number;
  coverBefore: number | null;
  coverAfter: number | null;
  highDemand: boolean;
  hold: boolean;
  conflict: boolean;
  notes: string[];
  edgeCases: string[];
  facts: Record<string, string | number | boolean | null>;
  trace: TraceStep[];
  templateReason: string;
}

export interface DataCheck {
  ok: boolean;
  snapshotDate: string | null;
  lastSalesWeek: string | null;
  issues: { ec: string; message: string }[];
  skuFailures: number;
}

export interface EngineResult { check: DataCheck; flags: Flag[]; stopped: boolean }

// Settings — the planning rules (versioned constants; changes need the demand planner's approval).
export const RULES = {
  version: "v1 (23 Oct 2026)",
  highDemandRatio: 1.2,
  highDemandMultiplier: 1.5,
  festivalUplift: 1.25,
  normal: { min: 6, max: 14 },
  perishable: { min: 3, max: 4 },
  historyWeeks: 12,
  minUsableWeeks: 8,
  lowWeekFactor: 0.3,
  spikeFactor: 3,
  nearLine: 0.5,
  urgentWeeks: 2,
  maxCoverWeeks: 52,
  largeOrderUnits: 500, // placeholder until unit costs exist (₹5L rule)
  demandDropHold: 0.85,
  safetyStopShare: 0.2,
};

// ---------- week helpers (ISO weeks; a week belongs to the month of its Thursday) ----------
export function parseWeek(label: string): { year: number; week: number } | null {
  const m = /^(\d{4})-W(\d{1,2})$/.exec(label.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const week = Number(m[2]);
  return week >= 1 && week <= 53 ? { year, week } : null;
}
export function weekThursday(year: number, week: number): Date {
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const dow = jan4.getUTCDay() || 7;
  const monday = new Date(jan4.getTime() - (dow - 1) * 86400000);
  return new Date(monday.getTime() + ((week - 1) * 7 + 3) * 86400000);
}
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86400000);
const monthKey = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
export function weekLabelOf(thursday: Date): string {
  const t = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 4));
  const dow = t.getUTCDay() || 7;
  const week1Thu = addDays(t, 4 - dow);
  const week = Math.round((thursday.getTime() - week1Thu.getTime()) / (7 * 86400000)) + 1;
  return `${thursday.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}
const round1 = (n: number) => Math.round(n * 10) / 10;
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export function festivalLookup(festival: Record<string, boolean>) {
  const assumed = new Set<string>();
  const isFestival = (ym: string): boolean => {
    if (ym in festival) return festival[ym];
    const [y, m] = ym.split("-");
    const prev = `${Number(y) - 1}-${m}`;
    assumed.add(ym); // EC-18
    return prev in festival ? festival[prev] : false;
  };
  return { isFestival, assumed };
}

// ---------- run-level data check (EC-01, 02, 06, 08, 09, 19) ----------
export function checkData(input: EngineInput): DataCheck & { salesBySku: Map<string, Map<string, number>>; lastThursday: Date | null } {
  const issues: DataCheck["issues"] = [];
  const known = new Set(input.skus.map((s) => s.sku_id));
  const salesBySku = new Map<string, Map<string, number>>();
  let lastThursday: Date | null = null;
  let lastSalesWeek: string | null = null;
  let dupes = 0;
  const unknown = new Set<string>();
  let badLabels = 0;
  for (const r of input.sales) {
    const p = parseWeek(r.week);
    if (!p) { badLabels++; continue; } // EC-08
    if (!known.has(r.sku_id)) { unknown.add(r.sku_id); continue; } // EC-09
    const m = salesBySku.get(r.sku_id) ?? new Map<string, number>();
    if (m.has(r.week)) dupes++; // EC-06: last row wins
    m.set(r.week, Number(r.units));
    salesBySku.set(r.sku_id, m);
    const th = weekThursday(p.year, p.week);
    if (!lastThursday || th > lastThursday) { lastThursday = th; lastSalesWeek = r.week; }
  }
  if (badLabels) issues.push({ ec: "EC-08", message: `${badLabels} sales row(s) had an unreadable week label and were skipped.` });
  if (unknown.size) issues.push({ ec: "EC-09", message: `Sales for products that are not in the product list were skipped: ${[...unknown].join(", ")}.` });
  if (dupes) issues.push({ ec: "EC-06", message: `${dupes} duplicate sales row(s) were found. The latest figure was used.` });

  const asOfs = input.inventory.map((r) => r.as_of).filter(Boolean).sort();
  const snapshotDate = asOfs.length ? asOfs[asOfs.length - 1] : null;
  let ok = true;
  if (!snapshotDate || !lastThursday) {
    ok = false;
    issues.push({ ec: "EC-01", message: "The stock date or the sales history is missing." });
  } else {
    const weekEnd = addDays(lastThursday, 3); // Sunday
    const gap = Math.round((new Date(snapshotDate + "T00:00:00Z").getTime() - weekEnd.getTime()) / 86400000);
    if (gap < 1 || gap > 2) {
      ok = false;
      issues.push({ ec: "EC-01", message: `The stock snapshot (${snapshotDate}) doesn't match the last sales week (${lastSalesWeek}, which ends on ${weekEnd.toISOString().slice(0, 10)}).` });
    }
  }
  return { ok, snapshotDate, lastSalesWeek, issues, skuFailures: 0, salesBySku, lastThursday };
}

// ---------- the engine ----------
export function runEngine(input: EngineInput): EngineResult {
  const base = checkData(input);
  const { salesBySku, lastThursday } = base;
  const check: DataCheck = { ok: base.ok, snapshotDate: base.snapshotDate, lastSalesWeek: base.lastSalesWeek, issues: base.issues, skuFailures: 0 };
  if (!check.ok || !lastThursday) return { check, flags: [], stopped: true };

  const fest = festivalLookup(input.festival);
  const windowThursdays = Array.from({ length: RULES.historyWeeks }, (_, i) => addDays(lastThursday, -7 * (RULES.historyWeeks - 1 - i)));
  const forwardThursdays = Array.from({ length: RULES.maxCoverWeeks + 1 }, (_, i) => addDays(lastThursday, 7 * (i + 1)));
  const forwardFest = forwardThursdays.map((t) => fest.isFestival(monthKey(t)));

  const invBySku = new Map<string, InventoryRow[]>();
  for (const r of input.inventory) invBySku.set(r.sku_id, [...(invBySku.get(r.sku_id) ?? []), r]);

  const flags: Flag[] = [];
  let failures = 0;

  for (const sku of input.skus) {
    const trace: TraceStep[] = [];
    const notes: string[] = [];
    const ecs: string[] = [];
    const ec = (id: string, step: string, detail: string) => { ecs.push(id); trace.push({ step, detail, ec: id }); };
    const needs: string[] = [];
    let dataFailure = false;

    // Step 1 — master data
    let perishable = sku.perishability === "High";
    if (sku.perishability !== "High" && sku.perishability !== "Low") {
      perishable = true;
      ec("EC-15", "Product details", `Perishability "${sku.perishability}" isn't recognised, so the stricter perishable limits are used.`);
    }
    if (sku.uom !== "Units") { needs.push("the unit of measure doesn't match"); ec("EC-16", "Product details", `The unit of measure is "${sku.uom}" instead of Units.`); }
    if (!sku.std_qty || sku.std_qty <= 0) { needs.push("no standard reorder quantity is set"); ec("EC-14", "Product details", "No standard reorder quantity is set."); }
    const dStatus = input.distributorStatus[sku.distributor_id];
    if (dStatus !== "Active") { needs.push("the distributor is inactive or missing"); ec("EC-17", "Product details", `Distributor ${sku.distributor_id} is ${dStatus ? dStatus.toLowerCase() : "missing from the distributor list"}.`); }

    // Step 0b — stock record
    const inv = invBySku.get(sku.sku_id) ?? [];
    let onHand = 0;
    if (!inv.length) { needs.push("there is no stock record"); dataFailure = true; ec("EC-03", "Stock", "No stock record was found for this product."); }
    else {
      onHand = inv.reduce((a, r) => a + Number(r.units), 0);
      if (inv.length > 1) ec("EC-05", "Stock", `Stock from ${inv.length} locations was added together: ${onHand} units.`);
      if (onHand < 0) { needs.push("the stock figure is negative"); dataFailure = true; ec("EC-04", "Stock", `Stock on hand is negative (${onHand}), which points to a data error.`); }
    }
    const onTheWay = input.onTheWay[sku.sku_id] ?? 0;
    const effective = Math.max(0, onHand) + onTheWay;
    trace.push({ step: "Stock", detail: `${onHand} units on hand + ${onTheWay} on the way = ${effective} units available.` });

    // Step 2 — base demand
    const sales = salesBySku.get(sku.sku_id) ?? new Map<string, number>();
    let baseDemand = 0;
    let usable: { t: Date; units: number; fest: boolean }[] = [];
    const excluded = new Set<string>();
    if (!sales.size) { needs.push("there is no sales history yet (possibly a new launch)"); ec("EC-10", "Sales history", "This product has no sales history yet."); }
    else {
      if (sales.size < RULES.historyWeeks) { needs.push("there are fewer than 12 weeks of sales history"); ec("EC-31", "Sales history", `Only ${sales.size} weeks of sales history are available. The rules need 12.`); }
      const window = windowThursdays.map((t) => ({ t, label: weekLabelOf(t), units: sales.get(weekLabelOf(t)) }));
      const present = window.filter((w) => w.units !== undefined) as { t: Date; label: string; units: number }[];
      if (present.length < RULES.historyWeeks) ec("EC-07", "Sales history", `${RULES.historyWeeks - present.length} week(s) are missing from the last 12 weeks.`);
      const med = present.length ? median(present.map((w) => w.units)) : 0;
      for (const w of present) {
        if (med > 0 && w.units < RULES.lowWeekFactor * med) { excluded.add(w.label); ec("EC-11", "Sales history", `${w.label}: only ${w.units} units were sold. This looks like a stockout week, so it was left out of the average.`); }
        else if (med > 0 && w.units > RULES.spikeFactor * med) { excluded.add(w.label); ec("EC-12", "Sales history", `${w.label}: ${w.units} units is unusually high, so it was left out. Please check this figure.`); }
      }
      usable = present.filter((w) => !excluded.has(w.label)).map((w) => ({ t: w.t, units: w.units, fest: fest.isFestival(monthKey(w.t)) }));
      if (usable.length < RULES.minUsableWeeks) { needs.push("there aren't enough usable weeks of sales"); ec("EC-07", "Sales history", `Only ${usable.length} usable weeks remain. At least ${RULES.minUsableWeeks} are needed.`); }
      else {
        const festWeeks = usable.filter((w) => w.fest).length;
        baseDemand = usable.reduce((a, w) => a + w.units / (w.fest ? RULES.festivalUplift : 1), 0) / usable.length;
        trace.push({ step: "Normal demand", detail: `About ${Math.round(baseDemand)} units a week, based on ${usable.length} weeks of sales` + (festWeeks ? `. ${festWeeks} festival week(s) were scaled back so the festival uplift isn't counted twice.` : ".") });
        if (festWeeks) ecs.push("EC-28");
        if (baseDemand <= 0) { needs.push("there is no recent demand"); ec("EC-13", "Sales history", "There is no recent demand, so weeks of stock can't be calculated."); }
      }
    }
    if (dataFailure) failures++;

    const limits = perishable ? RULES.perishable : RULES.normal;
    const fwd = forwardFest.map((f) => baseDemand * (f ? RULES.festivalUplift : 1));
    const coverOf = (stock: number): number => {
      if (baseDemand <= 0) return RULES.maxCoverWeeks + 1;
      let left = stock;
      for (let i = 0; i < RULES.maxCoverWeeks; i++) {
        if (left < fwd[i]) return i + left / fwd[i];
        left -= fwd[i];
      }
      return RULES.maxCoverWeeks + 1; // EC-29
    };
    const stockForWeeks = (weeks: number) => fwd.slice(0, weeks).reduce((a, x) => a + x, 0);

    const cover = baseDemand > 0 ? coverOf(effective) : null;
    if (cover !== null) {
      const f = forwardFest.slice(0, Math.ceil(Math.min(cover, 12))).some(Boolean);
      trace.push({ step: "Weeks of stock", detail: `Stock will last about ${cover > RULES.maxCoverWeeks ? "52+" : round1(cover)} weeks` + (f ? ", including the 25% festival uplift" : "") + `. The safe range is ${limits.min}–${limits.max} weeks${perishable ? " for perishables" : ""}.` });
      if (cover > RULES.maxCoverWeeks) ecs.push("EC-29");
    }

    // Step 6 — high demand vs expected
    let highDemand = false;
    let hdRatio: number | null = null;
    if (baseDemand > 0 && usable.length) {
      const last4 = windowThursdays.slice(-4).map((t) => ({ label: weekLabelOf(t), t, units: sales.get(weekLabelOf(t)) }))
        .filter((w) => w.units !== undefined && !excluded.has(w.label)) as { label: string; t: Date; units: number }[];
      if (last4.length >= 3) {
        const actual = last4.reduce((a, w) => a + w.units, 0);
        const expected = last4.reduce((a, w) => a + baseDemand * (fest.isFestival(monthKey(w.t)) ? RULES.festivalUplift : 1), 0);
        hdRatio = actual / expected;
        highDemand = hdRatio > RULES.highDemandRatio;
        const diff = Math.round((hdRatio - 1) * 100);
        trace.push({ step: "Demand check", detail: `Sales in the last ${last4.length} weeks were ${Math.abs(diff)}% ${diff >= 0 ? "above" : "below"} the expected level. ` + (highDemand ? "That counts as high demand (more than 20% above)." : "That isn't high demand (the trigger is more than 20% above).") });
      }
    }

    // Kill switch pause (EC-50)
    const pausedReason = input.paused[sku.sku_id];
    if (pausedReason) { needs.push("it is paused by the kill switch"); ec("EC-50", "Kill switch", `Planning for this product is paused by the kill switch: ${pausedReason}`); }

    // Step 8 — decide
    let decision: Decision = "OK";
    let qty = 0;
    let coverAfter: number | null = null;
    let hold = false;
    let conflict = false;
    const std = sku.std_qty ?? 0;
    const coverText = (c: number | null) => (c === null ? "–" : c > RULES.maxCoverWeeks ? "52+" : String(round1(c)));

    if (needs.length) {
      decision = "NEEDS_PLANNER";
      notes.push(`The demand planner needs to plan this product by hand because ${needs.join(", and ")}.`);
      if (cover !== null && cover < RULES.urgentWeeks) notes.push("Stock is very low, so this needs attention today.");
    } else if (cover !== null) {
      if (cover < limits.min) {
        decision = "REORDER";
        qty = Math.round(std * (highDemand ? RULES.highDemandMultiplier : 1));
        if (highDemand) ec("EC-21", "Decision", "Demand is high and stock is low, so a single order at 1.5 times the standard quantity is suggested.");
        if (perishable) {
          const cap = Math.floor(stockForWeeks(limits.max) - effective);
          if (qty > cap) {
            if (cap <= 0) { decision = "WATCH"; ec("EC-24", "Decision", "Any order would take this perishable above its 4-week limit, so no order is suggested for now."); qty = 0; }
            else { ec("EC-23", "Decision", `The order was reduced from ${qty} to ${cap} units so this perishable stays within ${limits.max} weeks.`); qty = cap; }
          }
        }
        if (decision === "REORDER") {
          coverAfter = coverOf(effective + qty);
          trace.push({ step: "Decision", detail: `Stock (${coverText(cover)} weeks) is below the ${limits.min}-week minimum. Ordering ${qty} units brings it to ${coverText(coverAfter)} weeks.` });
          if (coverAfter < limits.min) { notes.push("Even after this order, stock stays below the minimum. The demand planner should set the final quantity."); ec("EC-25", "Decision", `After the order, stock would last only ${coverText(coverAfter)} weeks, which is still below the ${limits.min}-week minimum.`); }
        }
      } else if (cover > limits.max) {
        decision = "PAUSE";
        trace.push({ step: "Decision", detail: `Stock (${coverText(cover)} weeks) is above the ${limits.max}-week limit, so the next order should be paused.` });
        if (highDemand) { notes.push("Demand is rising, so this will be checked again at the next run."); ec("EC-20", "Decision", "Demand is high, but stock is already above the limit, so pausing takes priority."); }
        if (perishable) { notes.push("Stock is above the perishable limit, so there is a risk of write-offs."); ec("EC-26", "Decision", "This perishable has more stock than its limit allows, which creates a write-off risk."); }
      } else if (highDemand) {
        const q = Math.round(std * RULES.highDemandMultiplier);
        const after = coverOf(effective + q);
        if (after <= limits.max) { decision = "REORDER"; qty = q; coverAfter = after; ec("EC-22", "Decision", `Demand is high and stock is within range. An order of ${q} units (1.5 times the standard) brings stock to ${coverText(after)} weeks.`); }
        else { decision = "WATCH"; ec("EC-22", "Decision", `Demand is high, but a 1.5× order would take stock to ${coverText(after)} weeks, above the ${limits.max}-week limit. The product is on watch instead.`); }
      } else {
        trace.push({ step: "Decision", detail: `Stock (${coverText(cover)} weeks) is within the ${limits.min}–${limits.max}-week range, so no action is needed.` });
      }
      const near = Math.min(Math.abs(cover - limits.min), Math.abs(cover - limits.max)) < RULES.nearLine;
      if (near) {
        if (decision === "OK") decision = "WATCH";
        notes.push("Stock is close to a limit, so this may change at the next run.");
        ec("EC-27", "Decision", `Stock (${coverText(cover)} weeks) is within half a week of a limit.`);
      }
      // Step 9 — pre-order check
      if (decision === "REORDER" && qty >= RULES.largeOrderUnits) {
        const recent = windowThursdays.slice(-8).map((t) => sales.get(weekLabelOf(t))).filter((x): x is number => x !== undefined);
        const last = recent[recent.length - 1];
        const avg8 = recent.reduce((a, x) => a + x, 0) / recent.length;
        if (recent.length >= 4 && last < RULES.demandDropHold * avg8) {
          hold = true;
          ec("EC-35", "Pre-order check", `This is a large order (${qty} units), and last week's sales (${last}) were ${Math.round((1 - last / avg8) * 100)}% below the 8-week average. The order is on hold for a same-day review.`);
          if (highDemand) { conflict = true; ec("EC-36", "Pre-order check", "Demand looks high overall but dropped last week. The signals conflict, so the demand planner should decide."); }
        } else {
          trace.push({ step: "Pre-order check", detail: `Large order (${qty} units): last week's sales (${last}) are in line with the 8-week average (${Math.round(avg8)}), so the order can go ahead.` });
        }
      }
    }
    const urgent = cover !== null && cover < RULES.urgentWeeks;
    if (urgent) ec("EC-30", "Urgency", `Only ${coverText(cover)} weeks of stock remain, so this is urgent.`);

    const festAhead = forwardFest.slice(0, 8).some(Boolean);
    const facts = {
      sku: sku.name,
      decision,
      perishable,
      stock_on_hand: onHand,
      on_the_way: onTheWay,
      base_weekly_demand: Math.round(baseDemand),
      next_week_demand: Math.round(fwd[0] ?? 0),
      weeks_of_cover: cover === null ? null : cover > RULES.maxCoverWeeks ? 52 : round1(cover),
      min_weeks: limits.min,
      max_weeks: limits.max,
      high_demand: highDemand,
      demand_vs_expected_pct: hdRatio === null ? null : Math.round((hdRatio - 1) * 100),
      order_qty: qty,
      cover_after_order: coverAfter === null ? null : round1(coverAfter),
      festival_ahead: festAhead,
      hold,
    };
    flags.push({
      sku_id: sku.sku_id, name: sku.name, perishable, decision, urgent, qty,
      coverBefore: cover === null ? null : Math.min(cover, RULES.maxCoverWeeks + 1),
      coverAfter, highDemand, hold, conflict, notes, edgeCases: [...new Set(ecs)], facts, trace,
      templateReason: templateReason(facts, notes),
    });
  }

  check.skuFailures = failures;
  if (input.skus.length && failures / input.skus.length > RULES.safetyStopShare) {
    check.ok = false;
    check.issues.push({ ec: "EC-02", message: `${failures} of ${input.skus.length} products failed the data check (more than 20%), so the run was stopped as a precaution.` });
    return { check, flags: [], stopped: true };
  }
  if (fest.assumed.size) check.issues.push({ ec: "EC-18", message: `The festival calendar doesn't cover ${[...fest.assumed].sort().join(", ")}, so the same months from the previous year were used.` });
  return { check, flags, stopped: false };
}

export function templateReason(f: Record<string, string | number | boolean | null>, notes: string[]): string {
  const lead = f.festival_ahead ? `Including the festival uplift, stock will last about ${f.weeks_of_cover} weeks` : `Stock will last about ${f.weeks_of_cover} weeks`;
  switch (f.decision) {
    case "REORDER":
      if (Number(f.weeks_of_cover) >= Number(f.min_weeks))
        return `${lead}, but sales are ${f.demand_vs_expected_pct}% above expectations. Ordering ${f.order_qty} units brings stock to ${f.cover_after_order} weeks.`;
      return `${lead}, which is below the ${f.min_weeks}-week minimum. Ordering ${f.order_qty} units` +
        (f.high_demand ? ` (1.5 times the usual amount, as sales are ${f.demand_vs_expected_pct}% above expectations)` : "") +
        ` brings it to ${f.cover_after_order} weeks.` + (f.hold ? " The order is on hold because demand dropped last week." : "");
    case "PAUSE":
      return `${lead}, which is above the ${f.max_weeks}-week limit, so the next order can be skipped.` + (f.perishable ? " As this product is perishable, keep an eye on write-offs." : "");
    case "WATCH":
      return `${lead}, which is close to the ${f.min_weeks}–${f.max_weeks}-week limits. No order is needed now. It will be checked again at the next run.`;
    case "NEEDS_PLANNER":
      return notes[0] ?? "The rules can't decide this one, so the demand planner should plan it by hand.";
    default:
      return `${lead}, which is within the ${f.min_weeks}–${f.max_weeks}-week range. No action is needed.`;
  }
}
