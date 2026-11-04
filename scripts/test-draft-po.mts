// End-to-end check of the Zoho draft PO flow using the app's own code. Usage: npx tsx scripts/test-draft-po.ts
import { readFileSync } from "node:fs";
for (const l of readFileSync(".env.local", "utf8").split(/\r?\n/)) {
  const i = l.indexOf("=");
  if (/^[A-Z_]+=/.test(l)) process.env[l.slice(0, i)] = l.slice(i + 1).trim();
}

const { q, one } = await import("../lib/db");
const { draftPoForOrder, syncZohoOrders } = await import("../lib/orders");
const { poStatus } = await import("../lib/zoho");

const by = "Setup test (Head of operations)";
const order = await one<{ id: number }>("insert into pending_orders (sku_id, qty, status, updated_by) values ('SKU004', 150, 'approved', $1) returning id", [by]);
console.log("test order", order!.id);

const first = await draftPoForOrder(order!.id, by);
console.log("create:", first);
await q("update pending_orders set zoho_po_id = null where id = $1", [order!.id]); // force a second attempt to prove no duplicate
const again = await draftPoForOrder(order!.id, by);
console.log("retry returns the same PO:", again.number === first.number, again.number);

if (first.ok) {
  const s = await poStatus((await one<{ zoho_po_id: string }>("select zoho_po_id from pending_orders where id = $1", [order!.id]))!.zoho_po_id);
  console.log("status in Zoho:", s);
  console.log("sync changed:", await syncZohoOrders());
}
await q("update pending_orders set status = 'cancelled', updated_by = $2 where id = $1", [order!.id, by]);
console.log("test order cancelled in the app");
