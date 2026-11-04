// Creates draft POs for approved orders that don't have one yet. Usage: npx tsx scripts/backfill-po.mts 1 2
import { readFileSync } from "node:fs";
for (const l of readFileSync(".env.local", "utf8").split(/\r?\n/)) { const i = l.indexOf("="); if (/^[A-Z_]+=/.test(l)) process.env[l.slice(0, i)] = l.slice(i + 1).trim(); }
const { q } = await import("../lib/db");
const { draftPoForOrder } = await import("../lib/orders");
const { poStatus } = await import("../lib/zoho");
for (const id of process.argv.slice(2).map(Number)) {
  const r = await draftPoForOrder(id, "the demand planner (approved before names were recorded)");
  console.log(`order ${id}:`, r);
}
for (const o of await q<{ id: number; sku_id: string; qty: number; status: string; zoho_po_id: string; zoho_po_number: string }>(
  "select id, sku_id, qty, status, zoho_po_id, zoho_po_number from pending_orders where id = any($1)", [process.argv.slice(2).map(Number)])) {
  console.log(o.id, o.sku_id, o.qty, o.status, o.zoho_po_number, await poStatus(o.zoho_po_id));
}
