import { q, one } from "./db";
import type { TraceStep } from "./engine";

export interface RunRow {
  id: number;
  started_at: string;
  finished_at: string | null;
  trigger: string;
  status: string;
  snapshot_date: string | null;
  data_check: { ok: boolean; snapshotDate: string | null; lastSalesWeek: string | null; issues: { ec: string; message: string }[]; skuFailures: number } | null;
  summary: { reorder: number; pause: number; watch: number; ok: number; needs: number; urgent: number; units: number; ai: number; zoho_pos: number } | null;
  warnings: { ec: string; message: string }[] | null;
}

export interface FlagRow {
  id: number;
  run_id: number;
  sku_id: string;
  name: string;
  category: string;
  perishability: string;
  std_qty: number;
  decision: "REORDER" | "PAUSE" | "WATCH" | "OK" | "NEEDS_PLANNER";
  urgent: boolean;
  qty: number;
  cover_before: number | null;
  cover_after: number | null;
  high_demand: boolean;
  hold: boolean;
  conflict: boolean;
  notes: string[];
  reason: string;
  reason_source: string;
  facts: Record<string, string | number | boolean | null> & { edge_cases?: string[] };
  trace: TraceStep[];
  d_action: string | null;
  d_qty: number | null;
  d_reason: string | null;
  d_at: string | null;
  d_by: string | null;
}

const RUN_COLS = "id, started_at, finished_at, trigger, status, to_char(snapshot_date,'YYYY-MM-DD') as snapshot_date, data_check, summary, warnings";

export const latestRun = () => one<RunRow>(`select ${RUN_COLS} from runs where status in ('done','stopped') order by id desc limit 1`);
export const recentRuns = () => q<RunRow>(`select ${RUN_COLS} from runs order by id desc limit 12`);

const ORDER = `case f.decision when 'REORDER' then 1 when 'NEEDS_PLANNER' then 2 when 'PAUSE' then 3 when 'WATCH' then 4 else 5 end`;

export async function flagsForRun(runId: number): Promise<FlagRow[]> {
  const rows = await q<FlagRow>(
    `select f.*, s.name, s.category, s.perishability, s.std_qty,
            d.action as d_action, d.final_qty as d_qty, d.reason as d_reason, d.decided_at as d_at, d.decided_by as d_by
       from flags f join skus s on s.sku_id = f.sku_id left join decisions d on d.flag_id = f.id
      where f.run_id = $1 order by f.urgent desc, ${ORDER}, f.cover_before asc nulls first`, [runId]);
  return rows.map((r) => ({ ...r, cover_before: r.cover_before === null ? null : Number(r.cover_before), cover_after: r.cover_after === null ? null : Number(r.cover_after) }));
}

export async function salesBySku(): Promise<Record<string, { week: string; units: number }[]>> {
  const rows = await q<{ sku_id: string; week: string; units: number }>("select sku_id, week, units from weekly_sales order by sku_id, week");
  const out: Record<string, { week: string; units: number }[]> = {};
  for (const r of rows) (out[r.sku_id] ??= []).push({ week: r.week, units: Number(r.units) });
  return out;
}

export async function festivalMap(): Promise<Record<string, boolean>> {
  const rows = await q<{ year_month: string; is_festival: boolean }>("select year_month, is_festival from festival_months");
  return Object.fromEntries(rows.map((r) => [r.year_month, r.is_festival]));
}

export async function earlyWarnings(run: RunRow | null) {
  const out: { ec: string; message: string }[] = [];
  const late = await q<{ n: number }>("select count(*)::int as n from pending_orders where status = 'approved' and approved_at < now() - interval '2 days'");
  if (late[0]?.n) out.push({ ec: "EC-34", message: `${late[0].n} approved order(s) haven't been placed in Zoho within 2 days.` });
  if (run) {
    const r = await one<{ decided: number; changed: number }>(
      `select count(d.id)::int as decided, count(d.id) filter (where d.action in ('change','reject'))::int as changed
         from flags f join decisions d on d.flag_id = f.id where f.run_id = $1`, [run.id]);
    if (r && r.decided >= 3 && r.changed / r.decided > 0.3) out.push({ ec: "EW", message: `The planning team changed ${r.changed} of ${r.decided} suggestions in this run (more than 30%). It may be time to review the rules with the head of operations.` });
  }
  return out;
}

export const activeKillSwitches = () =>
  q<{ id: number; sku_id: string; name: string; type: string; reason: string; created_at: string }>(
    "select k.id, k.sku_id, s.name, k.type, k.reason, k.created_at from kill_switches k join skus s on s.sku_id = k.sku_id where k.active order by k.created_at desc");
