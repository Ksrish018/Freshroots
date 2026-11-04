import { q, one } from "./db";
import { createDraftPO, poStatus } from "./zoho";

// Creates (or re-links) the draft PO for an approved order and records the result on the order.
export async function draftPoForOrder(orderId: number, approvedBy: string): Promise<{ ok: boolean; number?: string; error?: string }> {
  const order = await one<{ id: number; sku_id: string; qty: number; name: string; zoho_po_id: string | null; zoho_po_number: string | null }>(
    "select o.id, o.sku_id, o.qty, s.name, o.zoho_po_id, o.zoho_po_number from pending_orders o join skus s on s.sku_id = o.sku_id where o.id = $1", [orderId]);
  if (!order) return { ok: false, error: "Order not found." };
  if (order.zoho_po_id) return { ok: true, number: order.zoho_po_number ?? undefined };
  const r = await createDraftPO(order.id, order.sku_id, order.qty,
    `Created by the Freshroots Demand Planner after ${approvedBy} approved ${order.qty} units of ${order.name}. Please check the supplier and price before issuing.`);
  if (r.ok) {
    await q("update pending_orders set zoho_po_id = $2, zoho_po_number = $3, zoho_status = 'draft', zoho_error = null where id = $1", [orderId, r.id, r.number]);
    return { ok: true, number: r.number };
  }
  await q("update pending_orders set zoho_error = $2 where id = $1", [orderId, r.error]);
  return { ok: false, error: r.error };
}

// Keeps app orders in step with their Zoho POs before each run, so stock on the way is counted once.
const ISSUED = new Set(["open", "issued", "pending_approval", "approved", "partially_received", "partially_billed"]);
const RECEIVED = new Set(["received", "billed", "closed"]);

export async function syncZohoOrders(): Promise<number> {
  const linked = await q<{ id: number; status: string; qty: number; zoho_po_id: string }>(
    "select id, status, qty, zoho_po_id from pending_orders where zoho_po_id is not null and status in ('approved','placed')");
  let changed = 0;
  for (const o of linked) {
    const s = await poStatus(o.zoho_po_id);
    if (!s) continue;
    let status = o.status;
    if (s.missing || s.status === "cancelled") status = "cancelled"; // EC-58
    else if (RECEIVED.has(s.status)) status = "received";
    else if (ISSUED.has(s.status)) status = "placed"; // EC-57
    const qty = s.qty && s.qty !== Number(o.qty) ? s.qty : Number(o.qty); // EC-59
    if (status !== o.status || qty !== Number(o.qty)) {
      await q(`update pending_orders set status = $2, qty = $3, zoho_status = $4,
                placed_at = case when $2 = 'placed' and placed_at is null then now() else placed_at end,
                received_at = case when $2 = 'received' and received_at is null then now() else received_at end
               where id = $1`, [o.id, status, qty, s.status]);
      changed++;
    } else if (s.status) {
      await q("update pending_orders set zoho_status = $2 where id = $1", [o.id, s.status]);
    }
  }
  return changed;
}
