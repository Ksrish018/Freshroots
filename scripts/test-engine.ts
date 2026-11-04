// Runs the engine on the case CSVs and on edge-case fixtures. Usage: npm run test:engine
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runEngine, weekLabelOf, weekThursday, type EngineInput } from "../lib/engine.ts";

function csv(name: string) {
  const [head, ...rows] = readFileSync(resolve("data", name), "utf8").trim().split(/\r?\n/);
  const cols = head.split(",");
  return rows.map((r) => Object.fromEntries(r.split(",").map((v, i) => [cols[i], v.trim()])));
}

const base: EngineInput = {
  skus: csv("sku_master.csv").map((r) => ({ sku_id: r.SKU_ID, name: r.SKU_Name, category: r.Category, perishability: r.Perishability, std_qty: Number(r.Standard_Reorder_Qty), uom: r.Unit_of_Measure, distributor_id: r.Distributor_ID })),
  distributorStatus: Object.fromEntries(csv("distributor_master.csv").map((r) => [r.Distributor_ID, r.Status])),
  sales: csv("weekly_sales.csv").map((r) => ({ sku_id: r.SKU_ID, week: r.Week, units: Number(r.Units_Sold) })),
  inventory: csv("current_inventory.csv").map((r) => ({ sku_id: r.SKU_ID, location: r.Location, units: Number(r.Units_On_Hand), as_of: r.As_Of_Date })),
  festival: Object.fromEntries(csv("calendar.csv").map((r) => [r.Year_Month, r.Is_Festival_Month === "TRUE"])),
  onTheWay: {},
  paused: {},
};

let failed = 0;
const expect = (label: string, cond: boolean, extra = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${extra ? "  — " + extra : ""}`);
  if (!cond) failed++;
};
const clone = (): EngineInput => JSON.parse(JSON.stringify(base));

// Week helpers
expect("W40 2026 Thursday is 1 Oct", weekThursday(2026, 40).toISOString().slice(0, 10) === "2026-10-01");
expect("label round-trip", weekLabelOf(weekThursday(2026, 43)) === "2026-W43" && weekLabelOf(weekThursday(2027, 1)) === "2027-W01");

// Acceptance on real data
const r = runEngine(base);
console.log("\nSKU     decision      cover  qty  after  urgent  edge cases");
for (const f of r.flags) console.log(`${f.sku_id}  ${f.decision.padEnd(12)}  ${String(f.coverBefore?.toFixed(1)).padStart(5)}  ${String(f.qty).padStart(3)}  ${String(f.coverAfter?.toFixed(1) ?? "-").padStart(5)}  ${f.urgent ? "yes" : "   "}     ${f.edgeCases.join(" ")}`);
const d = Object.fromEntries(r.flags.map((f) => [f.sku_id, f.decision]));
expect("data check ok", r.check.ok && !r.stopped, JSON.stringify(r.check.issues));
expect("REORDER: 001 003 004 011 013", ["SKU001", "SKU003", "SKU004", "SKU011", "SKU013"].every((s) => d[s] === "REORDER"));
expect("PAUSE: 006 007", d.SKU006 === "PAUSE" && d.SKU007 === "PAUSE");
expect("WATCH: 002", d.SKU002 === "WATCH");
expect("OK: the other 7", ["SKU005", "SKU008", "SKU009", "SKU010", "SKU012", "SKU014", "SKU015"].every((s) => d[s] === "OK"));
expect("SKU007 has write-off risk", r.flags.find((f) => f.sku_id === "SKU007")!.edgeCases.includes("EC-26"));

// EC-32: pending order removes the reorder
{ const i = clone(); i.onTheWay = { SKU004: 150 }; const f = runEngine(i).flags.find((x) => x.sku_id === "SKU004")!; expect("EC-32 pending order counted", f.decision !== "REORDER" || (f.coverBefore ?? 0) > 3, `${f.decision} ${f.coverBefore?.toFixed(1)}`); }
// EC-01: misaligned snapshot
{ const i = clone(); i.inventory.forEach((x) => (x.as_of = "2026-10-30")); const o = runEngine(i); expect("EC-01 safety stop on date mismatch", o.stopped && o.check.issues.some((x) => x.ec === "EC-01")); }
// EC-02: > 20% SKUs missing stock
{ const i = clone(); i.inventory = i.inventory.slice(4); const o = runEngine(i); expect("EC-02 safety stop when >20% fail", o.stopped && o.check.issues.some((x) => x.ec === "EC-02")); }
// EC-03 + EC-04 single SKU
{ const i = clone(); i.inventory = i.inventory.filter((x) => x.sku_id !== "SKU005"); const f = runEngine(i).flags.find((x) => x.sku_id === "SKU005")!; expect("EC-03 missing stock → NEEDS_PLANNER", f.decision === "NEEDS_PLANNER" && f.edgeCases.includes("EC-03")); }
{ const i = clone(); i.inventory.find((x) => x.sku_id === "SKU005")!.units = -5; const f = runEngine(i).flags.find((x) => x.sku_id === "SKU005")!; expect("EC-04 negative stock", f.decision === "NEEDS_PLANNER" && f.edgeCases.includes("EC-04")); }
// EC-05 two locations
{ const i = clone(); i.inventory.push({ sku_id: "SKU006", location: "Goa", units: 10, as_of: "2026-10-19" }); const f = runEngine(i).flags.find((x) => x.sku_id === "SKU006")!; expect("EC-05 locations summed", f.edgeCases.includes("EC-05") && f.facts.stock_on_hand === 1110); }
// EC-11 stockout week and EC-12 spike
{ const i = clone(); i.sales.find((x) => x.sku_id === "SKU005" && x.week === "2026-W35")!.units = 0; i.sales.find((x) => x.sku_id === "SKU005" && x.week === "2026-W36")!.units = 900; const f = runEngine(i).flags.find((x) => x.sku_id === "SKU005")!; expect("EC-11 + EC-12 weeks excluded", f.edgeCases.includes("EC-11") && f.edgeCases.includes("EC-12")); }
// EC-10/31 new SKU
{ const i = clone(); i.skus.push({ sku_id: "SKU099", name: "New launch", category: "Snack", perishability: "Low", std_qty: 100, uom: "Units", distributor_id: "DIST001" }); i.inventory.push({ sku_id: "SKU099", location: "Pune", units: 50, as_of: "2026-10-19" }); const f = runEngine(i).flags.find((x) => x.sku_id === "SKU099")!; expect("EC-10 new SKU → NEEDS_PLANNER", f.decision === "NEEDS_PLANNER" && f.edgeCases.includes("EC-10")); }
// EC-15/16/17/14
{ const i = clone(); const s = i.skus.find((x) => x.sku_id === "SKU009")!; s.perishability = "Medium"; const f = runEngine(i).flags.find((x) => x.sku_id === "SKU009")!; expect("EC-15 unknown perishability → strict", f.perishable && f.edgeCases.includes("EC-15")); }
{ const i = clone(); i.skus.find((x) => x.sku_id === "SKU009")!.uom = "Cases"; expect("EC-16 unit mismatch", runEngine(i).flags.find((x) => x.sku_id === "SKU009")!.decision === "NEEDS_PLANNER"); }
{ const i = clone(); i.distributorStatus.DIST004 = "Inactive"; expect("EC-17 inactive distributor", runEngine(i).flags.find((x) => x.sku_id === "SKU010")!.edgeCases.includes("EC-17")); }
{ const i = clone(); i.skus.find((x) => x.sku_id === "SKU009")!.std_qty = 0; expect("EC-14 no std qty", runEngine(i).flags.find((x) => x.sku_id === "SKU009")!.edgeCases.includes("EC-14")); }
// EC-50 paused SKU at stockout risk stays visible and urgent
{ const i = clone(); i.paused = { SKU011: "Write-offs up" }; const f = runEngine(i).flags.find((x) => x.sku_id === "SKU011")!; expect("EC-50 paused SKU on manual list, urgent", f.decision === "NEEDS_PLANNER" && f.urgent); }
// EC-35 hold on demand drop
{ const i = clone(); i.sales.find((x) => x.sku_id === "SKU001" && x.week === "2026-W42")!.units = 150; const f = runEngine(i).flags.find((x) => x.sku_id === "SKU001")!; expect("EC-35 large order held on demand drop", f.hold, f.trace.map((t) => t.detail).join(" | ")); }
// EC-18 future month missing from calendar
expect("EC-18 calendar gap reported", r.check.issues.some((x) => x.ec === "EC-18"));

console.log(failed ? `\n${failed} test(s) failed` : "\nAll tests passed");
process.exit(failed ? 1 : 0);
