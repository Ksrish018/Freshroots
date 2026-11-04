import { q, one } from "./db";
import { runEngine, type EngineInput, type InventoryRow, type SalesRow, type SkuInput } from "./engine";
import { explainFlag } from "./ai";
import { openPurchaseOrders } from "./zoho";
import { syncZohoOrders } from "./orders";

export async function loadEngineInput() {
  const [skus, dists, sales, inventory, fest] = await Promise.all([
    q<SkuInput>("select sku_id, name, category, perishability, std_qty, uom, distributor_id from skus order by sku_id"),
    q<{ distributor_id: string; status: string }>("select distributor_id, status from distributors"),
    q<SalesRow>("select sku_id, week, units from weekly_sales"),
    q<InventoryRow>("select sku_id, location, units, to_char(as_of, 'YYYY-MM-DD') as as_of from inventory"),
    q<{ year_month: string; is_festival: boolean }>("select year_month, is_festival from festival_months"),
  ]);
  return {
    skus,
    distributorStatus: Object.fromEntries(dists.map((d) => [d.distributor_id, d.status])),
    sales,
    inventory,
    festival: Object.fromEntries(fest.map((f) => [f.year_month, f.is_festival])),
  };
}

// Stock on the way (Loop 1, EC-32, EC-33): approved-not-placed orders are always counted; placed orders
// and Zoho open POs describe the same stock, so the larger of the two is used to avoid double counting.
async function onTheWay(snapshotDate: string, zohoBySku: Record<string, number>) {
  const rows = await q<{ sku_id: string; status: string; qty: number; received_after_snapshot: boolean }>(
    `select sku_id, status, qty, (received_at is not null and received_at::date >= $1::date) as received_after_snapshot
       from pending_orders where status in ('approved','placed') or (status = 'received' and received_at::date >= $1::date)`,
    [snapshotDate]
  );
  const approved: Record<string, number> = {};
  const placed: Record<string, number> = {};
  for (const r of rows) {
    if (r.status === "approved") approved[r.sku_id] = (approved[r.sku_id] ?? 0) + Number(r.qty);
    else placed[r.sku_id] = (placed[r.sku_id] ?? 0) + Number(r.qty);
  }
  const skus = new Set([...Object.keys(approved), ...Object.keys(placed), ...Object.keys(zohoBySku)]);
  return Object.fromEntries([...skus].map((s) => [s, (approved[s] ?? 0) + Math.max(placed[s] ?? 0, zohoBySku[s] ?? 0)]));
}

export async function executeRun(trigger: "manual" | "schedule"): Promise<{ runId?: number; error?: string }> {
  // EC-39: a unique index allows only one running run; clear runs stuck for > 10 minutes first.
  await q("update runs set status = 'failed', finished_at = now() where status = 'running' and started_at < now() - interval '10 minutes'");
  let runId: number;
  try {
    const row = await one<{ id: number }>("insert into runs (trigger, status) values ($1, 'running') returning id", [trigger]);
    runId = row!.id;
  } catch {
    return { error: "A run is already in progress. Please try again in a minute." };
  }

  try {
    const data = await loadEngineInput();
    await syncZohoOrders().catch(() => 0); // EC-57/58/59: follow each draft PO's status in Zoho before counting stock on the way
    const zoho = await openPurchaseOrders(data.skus.map((s) => s.sku_id));
    const snapshot = data.inventory.map((r) => r.as_of).sort().at(-1) ?? null;
    const paused = Object.fromEntries(
      (await q<{ sku_id: string; reason: string }>("select sku_id, reason from kill_switches where active")).map((k) => [k.sku_id, k.reason])
    );
    const input: EngineInput = { ...data, onTheWay: snapshot ? await onTheWay(snapshot, zoho.bySku) : {}, paused };
    const result = runEngine(input);

    const warnings: { ec: string; message: string }[] = [];
    if (!zoho.ok) warnings.push({ ec: "EC-37", message: `Zoho couldn't be reached (${zoho.error}), so only orders tracked in this app were counted.` });
    if (zoho.unmatched.length) warnings.push({ ec: "EC-38", message: `Some Zoho order lines didn't match any product and were skipped: ${zoho.unmatched.join(", ")}.` });
    if (snapshot) {
      const age = Math.floor((Date.now() - new Date(snapshot + "T00:00:00Z").getTime()) / 86400000);
      if (age > 4) warnings.push({ ec: "EC-19", message: `The data snapshot is ${age} days old (${snapshot}). The run used that date.` });
    }

    if (result.stopped) {
      await q("update runs set status = 'stopped', finished_at = now(), snapshot_date = $2, data_check = $3, warnings = $4 where id = $1",
        [runId, snapshot, JSON.stringify(result.check), JSON.stringify(warnings)]);
      return { runId };
    }

    const explained = await Promise.all(
      result.flags.map(async (f) => (f.decision === "OK" ? { text: f.templateReason, source: "template" as const } : explainFlag({ ...f.facts, notes: f.notes.join("; ") }, f.templateReason)))
    );
    const params: unknown[] = [];
    const values = result.flags.map((f, i) => {
      const e = explained[i];
      const trace = "note" in e && e.note ? [...f.trace, { step: "Explanation", detail: e.note.slice(7), ec: e.note.slice(0, 5) }] : f.trace;
      const row = [runId, f.sku_id, f.decision, f.urgent, f.qty, f.coverBefore, f.coverAfter, f.highDemand, f.hold, f.conflict,
        JSON.stringify(f.notes), e.text, e.source, JSON.stringify({ ...f.facts, edge_cases: f.edgeCases }), JSON.stringify(trace)];
      return `(${row.map((v) => { params.push(v); return `$${params.length}`; }).join(",")})`;
    });
    await q(`insert into flags (run_id, sku_id, decision, urgent, qty, cover_before, cover_after, high_demand, hold, conflict,
      notes, reason, reason_source, facts, trace) values ${values.join(",")}`, params);

    const count = (d: string) => result.flags.filter((f) => f.decision === d).length;
    const summary = {
      reorder: count("REORDER"), pause: count("PAUSE"), watch: count("WATCH"), ok: count("OK"), needs: count("NEEDS_PLANNER"),
      urgent: result.flags.filter((f) => f.urgent).length,
      units: result.flags.reduce((a, f) => a + (f.decision === "REORDER" ? f.qty : 0), 0),
      ai: explained.filter((e) => e.source === "ai").length,
      zoho_pos: zoho.poCount,
    };
    await q("update runs set status = 'done', finished_at = now(), snapshot_date = $2, data_check = $3, summary = $4, warnings = $5 where id = $1",
      [runId, snapshot, JSON.stringify(result.check), JSON.stringify(summary), JSON.stringify(warnings)]);
    return { runId };
  } catch (e) {
    await q("update runs set status = 'failed', finished_at = now(), warnings = $2 where id = $1",
      [runId, JSON.stringify([{ ec: "-", message: e instanceof Error ? e.message : "Run failed" }])]);
    return { error: "The run failed. Please check the Data health page." };
  }
}
