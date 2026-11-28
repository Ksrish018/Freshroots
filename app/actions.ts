"use server";

import { revalidatePath } from "next/cache";
import { q, one } from "@/lib/db";
import { executeRun } from "@/lib/run";
import { summariseReasons } from "@/lib/ai";
import { draftPoForOrder } from "@/lib/orders";
import { CAN, label, requireRole } from "@/lib/user";
import { DEMO_MESSAGE, isDemo } from "@/lib/demo";

export type ActionState = { ok?: string; error?: string } | null;

const refreshAll = () => ["/", "/pipeline", "/review", "/orders", "/losses", "/data"].forEach((p) => revalidatePath(p));

export async function runNow(): Promise<ActionState> {
  if (await isDemo()) return { error: DEMO_MESSAGE };
  const r = await executeRun("manual");
  refreshAll();
  return r.error ? { error: r.error } : { ok: `Run #${r.runId} finished` };
}

// The planner's decision on a flag (EC-40, 41, 42, 43). Approved orders become draft POs in Zoho (EC-53 to 56, 60).
export async function decide(_: ActionState, form: FormData): Promise<ActionState> {
  if (await isDemo()) return { error: DEMO_MESSAGE };
  const user = await requireRole(CAN.decide, "approve, change or reject suggestions");
  if (typeof user === "string") return { error: user };
  const flagId = Number(form.get("flagId"));
  const action = String(form.get("action"));
  const reason = String(form.get("reason") ?? "").trim();
  if (!["approve", "change", "reject"].includes(action)) return { error: "Something went wrong. Please try again." };
  const flag = await one<{ id: number; sku_id: string; qty: number; decision: string }>("select id, sku_id, qty, decision from flags where id = $1", [flagId]);
  if (!flag) return { error: "This item could not be found. Please refresh the page." };
  let finalQty = flag.qty;
  if (action === "change") {
    finalQty = Number(form.get("qty"));
    if (!Number.isFinite(finalQty) || finalQty <= 0 || !Number.isInteger(finalQty)) return { error: "Quantity must be a whole number above 0." };
  }
  if (action === "reject") finalQty = 0;
  if (action !== "approve" && reason.length < 3) return { error: "Please add a short reason. It helps us improve the rules." };
  if (action === "approve" && flag.decision !== "REORDER" && flag.qty <= 0) finalQty = 0;

  const saved = await one<{ id: number }>(
    "insert into decisions (flag_id, action, final_qty, reason, decided_by) values ($1, $2, $3, $4, $5) on conflict (flag_id) do nothing returning id",
    [flagId, action, finalQty, reason || null, label(user)]
  );
  if (!saved) return { error: "A decision has already been recorded for this item." };
  refreshAll();
  if (finalQty <= 0) return { ok: action === "reject" ? "Rejected. Thank you for the reason." : "Noted. No order is needed." };

  const order = await one<{ id: number }>("insert into pending_orders (sku_id, qty, status, flag_id, updated_by) values ($1, $2, 'approved', $3, $4) returning id",
    [flag.sku_id, finalQty, flagId, label(user)]);
  const po = await draftPoForOrder(order!.id, label(user));
  refreshAll();
  return po.ok
    ? { ok: `Approved ${finalQty} units. Draft purchase order ${po.number} has been created in Zoho for procurement to confirm.` }
    : { ok: `Approved ${finalQty} units. The draft PO couldn't be created in Zoho (${po.error}). Procurement can retry from the Orders page.` };
}

export async function retryDraftPo(_: ActionState, form: FormData): Promise<ActionState> {
  if (await isDemo()) return { error: DEMO_MESSAGE };
  const user = await requireRole([...CAN.orders, ...CAN.decide], "create purchase orders");
  if (typeof user === "string") return { error: user };
  const r = await draftPoForOrder(Number(form.get("id")), label(user));
  refreshAll();
  return r.ok ? { ok: `Draft PO ${r.number} created in Zoho.` } : { error: `Still couldn't create the draft PO: ${r.error}` };
}

export async function setOrderStatus(_: ActionState, form: FormData): Promise<ActionState> {
  if (await isDemo()) return { error: DEMO_MESSAGE };
  const user = await requireRole(CAN.orders, "update orders");
  if (typeof user === "string") return { error: user };
  const id = Number(form.get("id"));
  const status = String(form.get("status"));
  if (status === "placed") await q("update pending_orders set status = 'placed', placed_at = now(), updated_by = $2 where id = $1 and status = 'approved'", [id, label(user)]);
  if (status === "received") await q("update pending_orders set status = 'received', received_at = now(), updated_by = $2 where id = $1 and status in ('approved','placed')", [id, label(user)]);
  if (status === "cancelled") await q("update pending_orders set status = 'cancelled', updated_by = $2 where id = $1 and status in ('approved','placed')", [id, label(user)]);
  refreshAll();
  return { ok: "Updated." };
}

// Loop 3: log a loss and evaluate the kill switch (EC-47, 48, 49, 52).
export async function logLoss(_: ActionState, form: FormData): Promise<ActionState> {
  if (await isDemo()) return { error: DEMO_MESSAGE };
  const user = await requireRole(CAN.losses, "record losses");
  if (typeof user === "string") return { error: user };
  const month = String(form.get("month") ?? "");
  const sku = String(form.get("sku") ?? "");
  const type = String(form.get("type") ?? "");
  const cause = String(form.get("cause") ?? "");
  const amount = Number(form.get("amount"));
  const note = String(form.get("note") ?? "").trim();
  if (!/^\d{4}-\d{2}$/.test(month)) return { error: "Please choose a month." };
  if (month > new Date().toISOString().slice(0, 7)) return { error: "That month is in the future. Please choose the current or a past month." };
  if (!Number.isFinite(amount) || amount <= 0) return { error: "Please enter an amount above ₹0." };
  if (!["lost_sales", "write_off"].includes(type)) return { error: "Please choose a loss type." };
  if (!["wrong_flag", "planner_override", "procurement_late", "supplier_late", "market_event"].includes(cause)) return { error: "Please choose a cause." };
  await q("insert into loss_records (month, sku_id, type, amount_inr, cause, note, recorded_by) values ($1,$2,$3,$4,$5,$6,$7)",
    [month, sku, type, amount, cause, note || null, label(user)]);

  const totals = await one<{ total: string; wrong: string }>(
    `select coalesce(sum(amount_inr),0) as total, coalesce(sum(amount_inr) filter (where cause = 'wrong_flag'),0) as wrong
       from loss_records where month = $1 and sku_id = $2 and type = $3`, [month, sku, type]);
  const baseline = await one<{ monthly_inr: string }>("select monthly_inr from loss_baselines where sku_id = $1 and type = $2", [sku, type]);
  const base = Number(baseline?.monthly_inr ?? 0);
  const total = Number(totals?.total ?? 0);
  const wrong = Number(totals?.wrong ?? 0);
  let msg = "The loss has been recorded.";
  if (wrong > 0 && total > base) {
    const active = await one("select id from kill_switches where sku_id = $1 and active", [sku]);
    if (!active) {
      const kind = type === "lost_sales" ? "Lost sales" : "Write-offs";
      await q("insert into kill_switches (sku_id, type, reason) values ($1, $2, $3)",
        [sku, type, `${kind} of ₹${total.toLocaleString("en-IN")} in ${month} exceeded the baseline of ₹${base.toLocaleString("en-IN")}, and ₹${wrong.toLocaleString("en-IN")} of this came from wrong suggestions.`]);
      msg = `The kill switch has been triggered for ${sku}. Suggestions for this product are paused, and the demand planner will plan it by hand.`;
    } else msg = "The loss has been recorded. The kill switch is already active for this product.";
  } else if (cause !== "wrong_flag") msg = "The loss has been recorded. Because it wasn't caused by a wrong suggestion, it doesn't count toward the kill switch.";
  refreshAll();
  return { ok: msg };
}

export async function setBaseline(_: ActionState, form: FormData): Promise<ActionState> {
  if (await isDemo()) return { error: DEMO_MESSAGE };
  const user = await requireRole(CAN.losses, "set loss baselines");
  if (typeof user === "string") return { error: user };
  const sku = String(form.get("sku"));
  const type = String(form.get("type"));
  const amount = Number(form.get("amount"));
  if (!Number.isFinite(amount) || amount < 0) return { error: "The baseline must be ₹0 or more." };
  await q(`insert into loss_baselines (sku_id, type, monthly_inr) values ($1,$2,$3)
           on conflict (sku_id, type) do update set monthly_inr = excluded.monthly_inr`, [sku, type, amount]);
  refreshAll();
  return { ok: "The baseline has been saved." };
}

export async function resumeSku(_: ActionState, form: FormData): Promise<ActionState> {
  if (await isDemo()) return { error: DEMO_MESSAGE };
  const user = await requireRole(CAN.resume, "resume a paused product");
  if (typeof user === "string") return { error: user };
  const id = Number(form.get("id"));
  const reason = String(form.get("reason") ?? "").trim();
  if (reason.length < 3) return { error: "Please give a reason for resuming." };
  await q("update kill_switches set active = false, resolved_at = now(), resolve_reason = $2, resolved_by = $3 where id = $1", [id, reason, label(user)]);
  refreshAll();
  return { ok: "Resumed. The rules will plan this product again from the next run." };
}

export async function generateSummary(): Promise<ActionState> {
  if (await isDemo()) return { error: DEMO_MESSAGE };
  const rows = await q<{ sku: string; action: string; suggested: number; final: number | null; reason: string }>(
    `select s.name as sku, d.action, f.qty as suggested, d.final_qty as final, d.reason
       from decisions d join flags f on f.id = d.flag_id join skus s on s.sku_id = f.sku_id
      where d.action in ('change','reject') and d.decided_at > now() - interval '31 days' and d.reason is not null`);
  if (rows.length < 3) return { error: `Only ${rows.length} change or rejection reason(s) were recorded this month. At least 3 are needed for a useful summary.` };
  const body = await summariseReasons(rows);
  if (!body) return { error: "The AI service is unavailable right now. Please try again later." };
  await q("insert into ai_summaries (month, body, n_reasons) values (to_char(now(), 'YYYY-MM'), $1, $2)", [body, rows.length]);
  refreshAll();
  return { ok: "The summary is ready." };
}
